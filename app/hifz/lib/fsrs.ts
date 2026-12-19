// app/hifz/lib/fsrs.ts — v1.34 private learning profile + FSRS
// scheduling (mic frozen: nothing here touches mic/tilawa/grading;
// ratings are the user's own Again/Hard/Good/Easy self-ratings in
// the revision surface, plus migration from the existing weak book).
//
// FSRS-5 implemented directly (ts-fsrs-compatible semantics, MIT
// algorithm; no dependency added). Parameters are PINNED below —
// no per-user parameter optimisation, no interval fuzz: the same
// history always gives the same due date, and everything stays on
// this device (localStorage only, included in the ili-vault-v1
// backup allowlist). Day-scale adaptation: Again re-queues in
// 10 minutes (relearning), other ratings schedule whole days,
// intervals cap at 365 days.
//
// BINDING RULES encoded here:
//  - Assisted (helped/peeked) or disputed reviews are NEVER counted
//    as unaided and NEVER penalised: applyReview is a no-op for them.
//  - Personalisation off, or scheduler = legacy, uses the classic
//    1/3/7/14/30/60-day intervals and leaves the FSRS book untouched,
//    so switching back resumes FSRS exactly where it left off
//    (reversible fallback).
//  - Migration from the weak book is idempotent: existing FSRS
//    cards are never overwritten, running it twice changes nothing.

export const FSRS_STORAGE_KEY = 'ili_fsrs_v1';
export const LEARNING_PROFILE_KEY = 'ili_learning_profile_v1';
export const FSRS_VERSION = 1;

/** FSRS-5 default weights w[0..18], pinned. Do not tune silently. */
export const FSRS_PARAMS = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
] as const;
/** Desired retention the interval solver targets. */
export const FSRS_REQUEST_RETENTION = 0.9;
const DECAY = -0.5;
const FACTOR = 19 / 81; // R(S) = 0.9 by construction
const DAY = 86400000;
const AGAIN_DELAY_MS = 10 * 60000;
const MAX_INTERVAL_DAYS = 365;
const MIN_STABILITY = 0.01;

export type Rating = 1 | 2 | 3 | 4; // Again, Hard, Good, Easy
export const RATINGS: Rating[] = [1, 2, 3, 4];
export type CardState = 'new' | 'learning' | 'review' | 'relearning';
export type SchedulerKind = 'fsrs' | 'legacy';

export interface FsrsCard {
  key: string; // "surah:ayah"
  stability: number; // days; 0 = new
  difficulty: number; // 1..10; 0 = new
  due: number; // epoch ms
  lastReview: number | null;
  reps: number;
  lapses: number;
  state: CardState;
  scheduledDays: number;
  elapsedDays: number;
}

export interface FsrsUndo {
  key: string;
  prev: FsrsCard | null; // null = card did not exist before
  at: number;
}

export interface FsrsBook {
  version: typeof FSRS_VERSION;
  cards: Record<string, FsrsCard>;
  migratedFromWeakAt?: number;
  lastUndo?: FsrsUndo | null;
}

export const emptyFsrsBook = (): FsrsBook => ({ version: FSRS_VERSION, cards: {} });

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isKey = (k: unknown): k is string => typeof k === 'string' && /^\d+:\d+$/.test(k);

/* ---------------- FSRS-5 core formulas ---------------- */

export function retrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stability, DECAY);
}

/** Days until retrievability falls to the requested retention. */
export function intervalDaysFor(stability: number, retention = FSRS_REQUEST_RETENTION): number {
  const r = clamp(retention, 0.7, 0.99);
  return (stability / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
}

const initialStability = (g: Rating) => FSRS_PARAMS[g - 1];
const initialDifficulty = (g: Rating) =>
  clamp(FSRS_PARAMS[4] - Math.exp(FSRS_PARAMS[5] * (g - 1)) + 1, 1, 10);

function nextDifficulty(d: number, g: Rating): number {
  const delta = -FSRS_PARAMS[6] * (g - 3);
  const damped = d + (delta * (10 - d)) / 9; // linear damping
  const reverted = FSRS_PARAMS[7] * initialDifficulty(4) + (1 - FSRS_PARAMS[7]) * damped;
  return clamp(reverted, 1, 10);
}

function recallStability(d: number, s: number, r: number, g: Rating): number {
  const hardPenalty = g === 2 ? FSRS_PARAMS[15] : 1;
  const easyBonus = g === 4 ? FSRS_PARAMS[16] : 1;
  const growth =
    Math.exp(FSRS_PARAMS[8]) * (11 - d) * Math.pow(s, -FSRS_PARAMS[9]) *
    (Math.exp(FSRS_PARAMS[10] * (1 - r)) - 1) * hardPenalty * easyBonus;
  return s * (growth + 1);
}

function forgetStability(d: number, s: number, r: number): number {
  const sNew =
    FSRS_PARAMS[11] * Math.pow(d, -FSRS_PARAMS[12]) *
    (Math.pow(s + 1, FSRS_PARAMS[13]) - 1) * Math.exp(FSRS_PARAMS[14] * (1 - r));
  // FSRS-5 lapse cap: post-lapse stability stays well below pre-lapse.
  return Math.min(sNew, s / Math.exp(FSRS_PARAMS[17] * FSRS_PARAMS[18]));
}

const shortTermStability = (s: number, g: Rating) =>
  s * Math.exp(FSRS_PARAMS[17] * (g - 3 + FSRS_PARAMS[18]));

export function newCard(key: string, now: number): FsrsCard {
  return {
    key, stability: 0, difficulty: 0, due: now, lastReview: null,
    reps: 0, lapses: 0, state: 'new', scheduledDays: 0, elapsedDays: 0,
  };
}

/** Pure FSRS transition for one unaided rating. */
export function reviewCard(card: FsrsCard, rating: Rating, now: number): FsrsCard {
  const elapsedDays = card.lastReview === null
    ? 0
    : Math.max(0, (now - card.lastReview) / DAY);
  let stability: number;
  let difficulty: number;
  let lapses = card.lapses;
  if (card.state === 'new' || card.stability <= 0 || card.lastReview === null) {
    stability = initialStability(rating);
    difficulty = initialDifficulty(rating);
  } else {
    difficulty = nextDifficulty(card.difficulty, rating);
    if (elapsedDays < 1) {
      stability = shortTermStability(card.stability, rating);
      if (rating >= 3) stability = Math.max(stability, card.stability);
    } else if (rating === 1) {
      stability = forgetStability(difficulty, card.stability,
        retrievability(elapsedDays, card.stability));
      lapses += 1;
    } else {
      stability = recallStability(difficulty, card.stability,
        retrievability(elapsedDays, card.stability), rating);
    }
  }
  stability = clamp(stability, MIN_STABILITY, 36500);
  const scheduledDays = rating === 1
    ? AGAIN_DELAY_MS / DAY
    : clamp(Math.round(intervalDaysFor(stability)), 1, MAX_INTERVAL_DAYS);
  return {
    key: card.key,
    stability,
    difficulty,
    due: now + scheduledDays * DAY,
    lastReview: now,
    reps: card.reps + 1,
    lapses,
    state: rating === 1 ? (card.state === 'review' ? 'relearning' : 'learning') : 'review',
    scheduledDays,
    elapsedDays,
  };
}

/** What each rating would schedule, for button labels. */
export function previewReviews(
  card: FsrsCard, now: number,
): Record<Rating, { due: number; scheduledDays: number; stability: number; difficulty: number }> {
  const out = {} as Record<Rating, { due: number; scheduledDays: number; stability: number; difficulty: number }>;
  for (const g of RATINGS) {
    const c = reviewCard(card, g, now);
    out[g] = { due: c.due, scheduledDays: c.scheduledDays, stability: c.stability, difficulty: c.difficulty };
  }
  return out;
}

/* ---------------- book operations (assisted/disputed safe) ---------------- */

export interface ReviewOpts {
  assisted?: boolean;
  disputed?: boolean;
}

export interface ApplyResult<B> {
  book: B;
  applied: boolean;
  reason?: 'assisted' | 'disputed' | 'invalid-key';
  card?: FsrsCard;
}

/**
 * Apply a self-rating to the FSRS book. Assisted or disputed
 * reviews return the book UNCHANGED (never counted unaided, never
 * penalised). Records a one-step undo snapshot.
 */
export function applyReview(
  book: FsrsBook, key: string, rating: Rating, now: number, opts: ReviewOpts = {},
): ApplyResult<FsrsBook> {
  if (!isKey(key)) return { book, applied: false, reason: 'invalid-key' };
  if (opts.disputed) return { book, applied: false, reason: 'disputed' };
  if (opts.assisted) return { book, applied: false, reason: 'assisted' };
  const prev = book.cards[key] ?? null;
  const card = reviewCard(prev ?? newCard(key, now), rating, now);
  return {
    book: { ...book, cards: { ...book.cards, [key]: card }, lastUndo: { key, prev, at: now } },
    applied: true,
    card,
  };
}

/** Undo the most recent applied review, restoring the exact prior card. */
export function undoLastReview(book: FsrsBook): FsrsBook {
  const undo = book.lastUndo;
  if (!undo) return book;
  const cards = { ...book.cards };
  if (undo.prev) cards[undo.key] = undo.prev;
  else delete cards[undo.key];
  return { ...book, cards, lastUndo: null };
}

/** Due-first queue: most overdue first, then lapses, difficulty, key. */
export function dueQueue(
  book: FsrsBook, now: number, opts: { disputedKeys?: ReadonlySet<string> } = {},
): FsrsCard[] {
  return Object.values(book.cards)
    .filter((c) => isKey(c.key) && !opts.disputedKeys?.has(c.key))
    .sort((a, b) =>
      Number(b.due <= now) - Number(a.due <= now) ||
      a.due - b.due ||
      b.lapses - a.lapses ||
      b.difficulty - a.difficulty ||
      a.key.localeCompare(b.key));
}

export function dueCount(book: FsrsBook, now: number): number {
  return Object.values(book.cards).filter((c) => c.due <= now).length;
}

/* ---------------- migration from the weak book ---------------- */

/** Structural shape of a recitation-studio WeakEntry (no import: this
 *  module stays standalone and mic-adjacent code stays untouched). */
export interface WeakEntryLike {
  streak?: number; attempts?: number; repairs?: number; assists?: number;
  errors?: Record<string, { count?: number }>;
  failed?: boolean; due?: number; at?: number;
}

export const LEGACY_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60] as const;

/**
 * Seed FSRS cards from the existing weak book. Idempotent: a key
 * that already has a card is never overwritten (FSRS progress and
 * manual ratings survive re-migration), and the migration stamp is
 * written once, so running this twice with any clock is a no-op.
 * Assists never raise difficulty (assisted is never penalised);
 * only recorded errors and a failed last take do.
 */
export function migrateWeakBook(
  book: FsrsBook, weak: Record<string, WeakEntryLike>, now: number,
): FsrsBook {
  const cards = { ...book.cards };
  let added = false;
  for (const [key, e] of Object.entries(weak ?? {})) {
    if (!isKey(key) || !e || cards[key]) continue;
    const streak = Math.max(0, Math.floor(e.streak ?? 0));
    const errorCount = Object.values(e.errors ?? {})
      .reduce((n, x) => n + (x?.count ?? 0), 0);
    const stability = streak >= 1
      ? LEGACY_INTERVALS_DAYS[Math.min(5, streak - 1)]
      : e.failed ? initialStability(1) : initialStability(2);
    const due = typeof e.due === 'number' && e.due > 0 ? e.due : now;
    const at = typeof e.at === 'number' && e.at > 0 ? e.at : null;
    cards[key] = {
      key,
      stability,
      difficulty: clamp(5 + Math.min(3, errorCount * 0.5) + (e.failed ? 1 : 0), 1, 10),
      due,
      lastReview: at,
      reps: Math.max(0, Math.floor(e.attempts ?? 0)),
      lapses: e.failed ? 1 : 0,
      state: streak >= 1 ? 'review' : e.failed ? 'relearning' : 'learning',
      scheduledDays: at ? Math.max(0, (due - at) / DAY) : 0,
      elapsedDays: 0,
    };
    added = true;
    if (Object.keys(cards).length >= 6236) break; // whole Quran bound
  }
  if (!added && book.migratedFromWeakAt) return book;
  return {
    ...book,
    cards,
    migratedFromWeakAt: book.migratedFromWeakAt ?? now,
  };
}

/* ---------------- legacy fallback (reversible) ---------------- */

export interface LegacyEntry {
  streak: number; attempts: number; repairs: number; assists: number;
  errors: Record<string, { count: number; type: string; at: number }>;
  failed: boolean; due: number; at: number; pass?: number;
}

/**
 * Classic-interval rating, used when personalisation is off or the
 * scheduler is set to legacy. Again resets and is due now; Hard
 * holds the streak and returns tomorrow; Good advances one step;
 * Easy advances two. The FSRS book is not touched, so switching
 * back to FSRS resumes it unchanged. Assisted/disputed: no-op.
 */
export function applyLegacyRating(
  weak: Record<string, LegacyEntry>, key: string, rating: Rating, now: number,
  opts: ReviewOpts = {},
): { book: Record<string, LegacyEntry>; applied: boolean; reason?: string; entry?: LegacyEntry } {
  if (!isKey(key)) return { book: weak, applied: false, reason: 'invalid-key' };
  if (opts.disputed) return { book: weak, applied: false, reason: 'disputed' };
  if (opts.assisted) return { book: weak, applied: false, reason: 'assisted' };
  const prev: LegacyEntry = weak[key] ?? {
    streak: 0, attempts: 0, repairs: 0, assists: 0, errors: {}, failed: false, due: 0, at: 0,
  };
  const streak = rating === 1 ? 0
    : rating === 2 ? prev.streak
    : prev.streak + (rating === 4 ? 2 : 1);
  const entry: LegacyEntry = {
    ...prev,
    streak,
    attempts: prev.attempts + 1,
    failed: rating === 1,
    at: now,
    pass: rating >= 3 ? now : prev.pass,
    due: rating === 1 ? now
      : now + (rating === 2 ? 1
        : LEGACY_INTERVALS_DAYS[Math.min(5, Math.max(0, streak - 1))]) * DAY,
  };
  return { book: { ...weak, [key]: entry }, applied: true, entry };
}

/* ---------------- private learning profile (prefs) ---------------- */

export interface LearningPrefs {
  version: 1;
  /** Adapt revision timing to this device's history. Off = legacy. */
  personalisation: boolean;
  scheduler: SchedulerKind;
  reminders: boolean;
  reminderTime: string; // HH:MM
  quietStart: string; // HH:MM
  quietEnd: string; // HH:MM
}

export const LEARNING_DEFAULTS: LearningPrefs = {
  version: 1,
  personalisation: true,
  scheduler: 'fsrs',
  reminders: false,
  reminderTime: '19:00',
  quietStart: '22:00',
  quietEnd: '07:00',
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isValidTime = (v: unknown): v is string =>
  typeof v === 'string' && TIME_RE.test(v);

export function resolveLearningPrefs(stored: unknown): LearningPrefs {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<LearningPrefs>;
  return {
    version: 1,
    personalisation: s.personalisation !== false,
    scheduler: s.scheduler === 'legacy' ? 'legacy' : 'fsrs',
    reminders: s.reminders === true,
    reminderTime: isValidTime(s.reminderTime) ? s.reminderTime : LEARNING_DEFAULTS.reminderTime,
    quietStart: isValidTime(s.quietStart) ? s.quietStart : LEARNING_DEFAULTS.quietStart,
    quietEnd: isValidTime(s.quietEnd) ? s.quietEnd : LEARNING_DEFAULTS.quietEnd,
  };
}

/** Personalisation off always means the classic intervals. */
export function effectiveScheduler(prefs: LearningPrefs): SchedulerKind {
  return prefs.personalisation && prefs.scheduler === 'fsrs' ? 'fsrs' : 'legacy';
}

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Quiet hours may wrap midnight (22:00–07:00). Equal start/end = off. */
export function isQuietTime(prefs: LearningPrefs, date: Date): boolean {
  const start = minutesOf(prefs.quietStart);
  const end = minutesOf(prefs.quietEnd);
  if (start === end) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/**
 * Should a revision reminder fire now? Opt-in only, something due,
 * at/after the chosen time, outside quiet hours, once per day
 * (caller tracks firedToday). Delivery reuses the existing local
 * reminder path (app open; no push, no server).
 */
export function shouldRemindRevision(
  prefs: LearningPrefs, due: number, date: Date, firedToday: boolean,
): boolean {
  if (!prefs.reminders || due <= 0 || firedToday) return false;
  if (date.getHours() * 60 + date.getMinutes() < minutesOf(prefs.reminderTime)) return false;
  return !isQuietTime(prefs, date);
}

/** On-device profile summary for Settings/dashboard (derived, private). */
export function profileSummary(book: FsrsBook, now: number) {
  const cards = Object.values(book.cards);
  return {
    cards: cards.length,
    due: cards.filter((c) => c.due <= now).length,
    learning: cards.filter((c) => c.state === 'learning' || c.state === 'relearning').length,
    mature: cards.filter((c) => c.stability >= 21).length,
    nextDue: cards.length ? Math.min(...cards.map((c) => c.due)) : null,
  };
}

/* ---------------- revision counters + empty states (v1.35) ---------------- */

/**
 * Truthful counters for one FSRS card. `reps` is TOTAL reviews
 * (Again/Hard/Good/Easy all count) — it must never be labelled
 * "Correct". `lapses` is post-review Again count.
 */
export function cardCounters(card: FsrsCard): { reviewed: number; lapses: number } {
  return {
    reviewed: Math.max(0, Math.floor(card.reps ?? 0)),
    lapses: Math.max(0, Math.floor(card.lapses ?? 0)),
  };
}

/**
 * Truthful counters for one classic/weak entry: `streak` is the
 * clean-in-a-row streak, `attempts` total reviews, `repairs`
 * self-corrections, `assists` helped takes.
 */
export function legacyCounters(e: {
  streak?: number; attempts?: number; repairs?: number; assists?: number;
}): { cleanStreak: number; reviewed: number; repairs: number; assists: number } {
  const n = (v: number | undefined) => Math.max(0, Math.floor(v ?? 0));
  return {
    cleanStreak: n(e.streak), reviewed: n(e.attempts),
    repairs: n(e.repairs), assists: n(e.assists),
  };
}

export type RevisionEmptyKind = 'none-tracked' | 'all-reported' | 'none-due' | 'has-due';

export interface RevisionSummary {
  /** Ayahs tracked before report exclusion. */
  tracked: number;
  /** Ayahs visible in revision (tracked minus whole-ayah reports). */
  visible: number;
  /** Visible ayahs due now. */
  due: number;
  /** Next future due time among visible ayahs, or null. */
  nextDue: number | null;
  emptyKind: RevisionEmptyKind;
}

/**
 * Header/empty-state summary for the revision list. Pure: the caller
 * passes tracked/visible/due counts (either scheduler) plus the
 * visible due times, so FSRS and classic share one truth table:
 * nothing tracked, everything reported away, nothing due yet
 * (with the next date), or something due.
 */
export function revisionSummary(input: {
  tracked: number; visible: number; due: number;
  visibleDueTimes?: readonly number[]; now: number;
}): RevisionSummary {
  const tracked = Math.max(0, Math.floor(input.tracked));
  const visible = Math.max(0, Math.min(tracked, Math.floor(input.visible)));
  const due = Math.max(0, Math.min(visible, Math.floor(input.due)));
  const future = (input.visibleDueTimes ?? []).filter((d) => Number.isFinite(d) && d > input.now);
  const nextDue = future.length ? Math.min(...future) : null;
  const emptyKind: RevisionEmptyKind = tracked === 0 ? 'none-tracked'
    : visible === 0 ? 'all-reported'
    : due === 0 ? 'none-due'
    : 'has-due';
  return { tracked, visible, due, nextDue, emptyKind };
}

/** FSRS-book revision summary (whole-ayah reports excluded). */
export function fsrsRevisionSummary(
  book: FsrsBook, now: number, disputedKeys: ReadonlySet<string> = new Set(),
): RevisionSummary {
  const cards = Object.values(book.cards).filter((c) => isKey(c.key));
  const visible = cards.filter((c) => !disputedKeys.has(c.key));
  return revisionSummary({
    tracked: cards.length,
    visible: visible.length,
    due: visible.filter((c) => c.due <= now).length,
    visibleDueTimes: visible.map((c) => c.due),
    now,
  });
}

/* ---------------- storage parsing ---------------- */

export function parseFsrsBook(raw: unknown): FsrsBook {
  if (!raw || typeof raw !== 'object') return emptyFsrsBook();
  const o = raw as Partial<FsrsBook>;
  const cards: Record<string, FsrsCard> = {};
  if (o.cards && typeof o.cards === 'object') {
    for (const [key, c] of Object.entries(o.cards)) {
      if (!isKey(key) || !c || typeof c !== 'object') continue;
      const card = c as FsrsCard;
      if (!Number.isFinite(card.stability) || !Number.isFinite(card.due)) continue;
      cards[key] = {
        key,
        stability: clamp(card.stability, 0, 36500),
        difficulty: clamp(Number(card.difficulty) || 5, 0, 10),
        due: card.due,
        lastReview: Number.isFinite(card.lastReview) ? card.lastReview : null,
        reps: Math.max(0, Math.floor(card.reps ?? 0)),
        lapses: Math.max(0, Math.floor(card.lapses ?? 0)),
        state: (['new', 'learning', 'review', 'relearning'] as const).includes(card.state)
          ? card.state : 'review',
        scheduledDays: Number(card.scheduledDays) || 0,
        elapsedDays: Number(card.elapsedDays) || 0,
      };
    }
  }
  const undo = o.lastUndo;
  return {
    version: FSRS_VERSION,
    cards,
    migratedFromWeakAt: Number.isFinite(o.migratedFromWeakAt) ? o.migratedFromWeakAt : undefined,
    lastUndo: undo && isKey(undo.key)
      ? { key: undo.key, prev: undo.prev ?? null, at: Number(undo.at) || 0 }
      : null,
  };
}
