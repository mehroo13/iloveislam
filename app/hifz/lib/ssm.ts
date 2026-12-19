/**
 * app/hifz/lib/ssm.ts — Sabaq / Sabqi / Manzil daily hifz queue
 * (v1.12, Mehran's decision; plan: sabaq-sabqi-manzil-plan.md).
 * Pure logic + one small localStorage store. No DOM rendering, no
 * network, no mic code: the session runner (components/practice/
 * DailyTool.tsx) feeds portion ayahs into the existing
 * RecitationCoach queue and this module only decides WHICH ayahs,
 * tracks completion, and credits the existing goals/streak.
 *
 * Definitions (defaults: 5-ayah sabaq, 7-day sabqi, 7-day manzil):
 *  - Sabaq: today's new lesson. An active plan's chunk for today
 *    wins (a plan review day = no sabaq); otherwise the next
 *    contiguous not-yet-memorised ayahs from the user's frontier in
 *    their current surah. Unfinished learning ayahs at the frontier
 *    stay in sabaq. "Pause new lessons" = revision-only mode.
 *  - Sabqi: ayahs FIRST LEARNED (AyahProgress.learnedAt) 1..N days
 *    ago — recent lessons, oldest first. Learned today is today's
 *    sabaq, never sabqi. Cap 60/day; overflow stays eligible
 *    tomorrow (never silently dropped).
 *  - Manzil: memorised ayahs older than the sabqi window — plus
 *    pre-existing memorised ayahs with no learnedAt (honest
 *    backfill: no fabricated dates, sabqi fills from new lessons).
 *    Quran order, rotating by a persistent cursor so the whole
 *    corpus cycles in the chosen number of days (min 5/day, soft
 *    cap 100/day with an honest longer-cycle estimate).
 *
 * Today's three portions are SNAPSHOTTED into the day log on first
 * build, so completing ayahs never shifts today's queue under the
 * user and reopening the app shows the same portions. Missed days
 * create no debt: the queue is always today's, the manzil cursor
 * only advances on completion, and the sabqi window just slides.
 *
 * Completion: every ayah in the portion recited clean today with
 * the coach (derived from progress: practised today, correct
 * streak ≥ 1, no outstanding peek — a peek/miss after a clean take
 * un-ticks the ayah until it is recited clean again), OR the user
 * taps "I recited this offline" (counts for the portion log, type
 * goals and streak; NEVER marks an ayah memorised or touches
 * per-ayah status). Portion completion credits the existing
 * per-type goals (sabaq → memorisation, sabqi/manzil → revision)
 * and re-runs the existing streak check — no parallel streak.
 */

import {
  localDateString,
  recordMinutes,
  recordTypeActivity,
  type AyahProgress,
  type GoalType,
  type HifzProgress,
} from '../progress';
import { planDayAyahKeys, resolveActivePlan } from '../plans';
import { ALL_SURAHS } from '../surahs';

export const SSM_KEY = 'ili_ssm_v1';
export const SABQI_DAILY_CAP = 60;
export const MANZIL_DAILY_CAP = 100;
export const MANZIL_DAILY_MIN = 5;
const LOG_KEEP_DAYS = 90;

export type PortionKind = 'sabaq' | 'sabqi' | 'manzil';
export const PORTION_KINDS: PortionKind[] = ['sabaq', 'sabqi', 'manzil'];

export type SabaqSize = 3 | 5 | 10 | 'half-page' | 'page';
export type SabqiDays = 3 | 7 | 14;
export type ManzilCycleDays = 7 | 14 | 30;

export interface SsmSettings {
  sabaqSize: SabaqSize;
  sabqiDays: SabqiDays;
  manzilCycleDays: ManzilCycleDays;
  pauseNewLessons: boolean;
}

export const DEFAULT_SSM_SETTINGS: SsmSettings = {
  sabaqSize: 5,
  sabqiDays: 7,
  manzilCycleDays: 7,
  pauseNewLessons: false,
};

export type SabaqEmptyReason = 'paused' | 'review-day' | 'complete';

export interface SsmPortionLog {
  /** Snapshot of today's portion ayah keys ("surah:ayah"), recitation order. */
  keys: string[];
  /** ISO time the portion was completed (clean recitation or offline tap). */
  doneAt?: string;
  /** True when completed via "I recited this offline". */
  offline?: boolean;
  /** Sabaq only: user explicitly skipped today's lesson (no goal credit). */
  skippedAt?: string;
  /** Type-goal/streak credit already applied — completion credits once. */
  goalCounted?: boolean;
  /** Manzil only: cursor to move to when this portion completes. */
  nextCursor?: string | null;
  /** Sabqi only: eligible ayahs beyond today's cap (they carry to tomorrow). */
  overflow?: number;
  /** Why the portion is empty, when it is (sabaq reasons; others just empty). */
  emptyReason?: SabaqEmptyReason;
  /** Manzil only: eligible corpus size + honest cycle estimate at snapshot. */
  manzilEligible?: number;
  manzilCycleEstimateDays?: number;
}

export interface SsmDayLog {
  date: string; // YYYY-MM-DD local
  portions: Record<PortionKind, SsmPortionLog>;
}

export interface SsmState {
  version: 1;
  settings: SsmSettings;
  /** Next manzil ayah key to start from, or null for the corpus start. */
  manzilCursor: string | null;
  log: Record<string, SsmDayLog>;
}

export interface SsmOptions {
  /** "surah:ayah" keys with uncorrected mistakes (manzil ordering + weak count). */
  mistakeKeys?: Iterable<string>;
  /**
   * Last ayah key of the Madani page containing `key` (inclusive), for
   * page/half-page sabaq sizes. Injected by the UI from
   * lib/mushaf-page-ranges so this module stays free of the 40 KB
   * page-range data (and unit-testable without it).
   */
  pageEndForKey?: (key: string) => string | null;
}

export type PortionState =
  | 'empty'
  | 'paused'
  | 'review-day'
  | 'complete'
  | 'skipped'
  | 'not-started'
  | 'in-progress'
  | 'done';

export interface SabqiGroup {
  /** Local date the lesson was learned, YYYY-MM-DD. */
  date: string;
  ageDays: number;
  keys: string[];
}

export interface PortionView {
  kind: PortionKind;
  keys: string[];
  cleanKeys: string[];
  state: PortionState;
  overflow: number;
  offline: boolean;
  /** Ayahs in this portion with uncorrected mistakes. */
  weakCount: number;
  groups: SabqiGroup[]; // sabqi only, oldest lesson first
  manzilEligible: number; // manzil only
  manzilCycleEstimateDays: number; // manzil only
}

export interface DailyQueue {
  date: string;
  portions: Record<PortionKind, PortionView>;
  /** Portions with ayahs today (empty/paused/review portions excluded). */
  activePortions: number;
  donePortions: number;
  totalAyahs: number;
  cleanAyahs: number;
  /** Pre-existing memorised ayahs with no learnedAt (honest-backfill line). */
  backfillMemorised: number;
  memorisedTotal: number;
}

/* ------------------------------------------------------------------ */
/*  Keys + dates                                                       */
/* ------------------------------------------------------------------ */

export function parseKey(key: string): { surah: number; ayah: number } | null {
  const m = /^(\d{1,3}):(\d{1,3})$/.exec(key);
  if (!m) return null;
  const surah = Number(m[1]);
  const ayah = Number(m[2]);
  const meta = ALL_SURAHS[surah - 1];
  if (!meta || ayah < 1 || ayah > meta.ayahCount) return null;
  return { surah, ayah };
}

export function compareKeys(a: string, b: string): number {
  const pa = parseKey(a);
  const pb = parseKey(b);
  if (!pa || !pb) return a.localeCompare(b);
  return pa.surah - pb.surah || pa.ayah - pb.ayah;
}

/** Next ayah key in Quran order, wrapping 114:6 → 1:1. Null on a bad key. */
export function nextKey(key: string): string | null {
  const p = parseKey(key);
  if (!p) return null;
  const meta = ALL_SURAHS[p.surah - 1];
  if (p.ayah < meta.ayahCount) return `${p.surah}:${p.ayah + 1}`;
  const nextSurah = p.surah >= 114 ? 1 : p.surah + 1;
  return `${nextSurah}:1`;
}

/**
 * Local calendar date (YYYY-MM-DD) an ISO timestamp belongs to.
 * markManualPractice stamps noon UTC precisely so the date part IS
 * the session day — honour that instead of converting (UTC+13 would
 * otherwise push it to the next local day).
 */
export function localDayOfIso(iso: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}T12:00:00\.000Z$/.test(iso)) return iso.slice(0, 10);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return localDateString(d);
}

/** Whole days from `dateStr` to `todayStr` (both YYYY-MM-DD); negative if future. */
export function dayAge(dateStr: string, todayStr: string): number {
  const a = Date.parse(`${dateStr}T00:00:00Z`);
  const b = Date.parse(`${todayStr}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/** Age in whole local days of a learnedAt stamp, or null when absent/invalid. */
export function learnedAgeDays(rec: AyahProgress, todayStr: string): number | null {
  if (!rec.learnedAt) return null;
  const day = localDayOfIso(rec.learnedAt);
  if (!day) return null;
  return dayAge(day, todayStr);
}

/**
 * Recited clean today, derived from the record the coach already
 * writes: practised today + correct streak ≥ 1 + no outstanding
 * peek. markAttempt('correct') is the only path that leaves the
 * streak ≥ 1 with the peek flag cleared; a later miss/peek resets
 * the streak (and a peek sets the flag), un-ticking the ayah until
 * it is recited clean again — the existing peek rule. Partial /
 * uncertain takes never call markAttempt, so they never tick.
 */
export function isCleanToday(rec: AyahProgress | undefined, todayStr: string): boolean {
  if (!rec || !rec.lastPractised) return false;
  if (localDayOfIso(rec.lastPractised) !== todayStr) return false;
  return rec.correctStreak >= 1 && !rec.lastPeekAt;
}

export function memorisedCount(progress: HifzProgress): number {
  let n = 0;
  for (const rec of Object.values(progress.ayahs)) {
    if (rec.status === 'memorised') n++;
  }
  return n;
}

/** Memorised ayahs saved before learnedAt existed (manzil-eligible backfill). */
export function backfillMemorisedCount(progress: HifzProgress): number {
  let n = 0;
  for (const rec of Object.values(progress.ayahs)) {
    if (rec.status === 'memorised' && !rec.learnedAt) n++;
  }
  return n;
}

/**
 * Suggested manzil cycle: the shortest offered cycle whose daily
 * portion fits the soft cap. A suggestion only — the user's chosen
 * cycle is never changed silently as they grow.
 */
export function suggestedManzilCycle(memorisedTotal: number): ManzilCycleDays {
  if (Math.ceil(memorisedTotal / 7) <= MANZIL_DAILY_CAP) return 7;
  if (Math.ceil(memorisedTotal / 14) <= MANZIL_DAILY_CAP) return 14;
  return 30;
}

/* ------------------------------------------------------------------ */
/*  Portion resolution (pure)                                          */
/* ------------------------------------------------------------------ */

function statusOf(progress: HifzProgress, key: string): AyahProgress['status'] {
  return progress.ayahs[key]?.status ?? 'new';
}

/**
 * Sabaq keys for today. Plan chunk wins; pause and plan review days
 * mean no new lesson; otherwise the frontier lesson (see header).
 */
export function resolveSabaq(
  progress: HifzProgress,
  settings: SsmSettings,
  now: Date,
  opts: SsmOptions = {},
): { keys: string[]; emptyReason?: SabaqEmptyReason } {
  if (settings.pauseNewLessons) return { keys: [], emptyReason: 'paused' };

  const plan = resolveActivePlan(progress.activePlan, now);
  if (plan) {
    const day = plan.plan.days.find((d) => d.day === plan.today);
    if (day && 'isReview' in day && day.isReview) {
      return { keys: [], emptyReason: 'review-day' };
    }
    const keys = planDayAyahKeys(plan.plan, plan.today).filter((k) => parseKey(k));
    if (keys.length > 0) return { keys };
    return { keys: [], emptyReason: 'review-day' };
  }

  // Current surah = surah of the most recently practised
  // learning/memorised ayah (ties: furthest in Quran order).
  let anchorSurah = 1;
  let bestAt = '';
  let bestKey = '';
  for (const [key, rec] of Object.entries(progress.ayahs)) {
    if (rec.status === 'new' || !parseKey(key)) continue;
    const at = rec.lastPractised ?? '';
    if (at > bestAt || (at === bestAt && compareKeys(key, bestKey) > 0)) {
      bestAt = at;
      bestKey = key;
      anchorSurah = parseKey(key)!.surah;
    }
  }

  // Frontier start: first ayah after the last memorised ayah in the
  // anchor surah (unfinished learning ayahs there stay in sabaq);
  // a finished surah moves to the next surah with work left,
  // wrapping around the Quran once.
  let startKey: string | null = null;
  for (let step = 0; step < 114 && !startKey; step++) {
    const surah = ((anchorSurah - 1 + step) % 114) + 1;
    const meta = ALL_SURAHS[surah - 1];
    let lastMemorised = 0;
    let hasWork = false;
    for (let a = 1; a <= meta.ayahCount; a++) {
      const st = statusOf(progress, `${surah}:${a}`);
      if (st === 'memorised') lastMemorised = a;
      else hasWork = true;
    }
    if (!hasWork) continue;
    const startAyah = step === 0 ? Math.min(lastMemorised + 1, meta.ayahCount + 1) : 1;
    // Anchor surah fully memorised past its end: fall to next surah.
    if (startAyah > meta.ayahCount) continue;
    // Skip memorised ayahs at the start (scattered memorisation in a
    // later surah): the lesson begins at the first ayah still to learn.
    for (let a = startAyah; a <= meta.ayahCount; a++) {
      if (statusOf(progress, `${surah}:${a}`) !== 'memorised') {
        startKey = `${surah}:${a}`;
        break;
      }
    }
  }
  if (!startKey) return { keys: [], emptyReason: 'complete' };

  // Page sizes: from the frontier to the end of its Madani page
  // (half-page = first half of that remainder), skipping memorised.
  if (settings.sabaqSize === 'page' || settings.sabaqSize === 'half-page') {
    const endKey = opts.pageEndForKey?.(startKey) ?? null;
    if (endKey && parseKey(endKey) && compareKeys(endKey, startKey) >= 0) {
      const pageKeys: string[] = [];
      let k: string | null = startKey;
      // A Madani page holds well under 60 ayahs; the bound only
      // guards against a broken page-end resolver looping forever.
      for (let guard = 0; k && guard < 80; guard++) {
        if (statusOf(progress, k) !== 'memorised') pageKeys.push(k);
        if (k === endKey) break;
        k = nextKey(k);
      }
      if (pageKeys.length > 0) {
        return {
          keys:
            settings.sabaqSize === 'page'
              ? pageKeys
              : pageKeys.slice(0, Math.max(1, Math.ceil(pageKeys.length / 2))),
        };
      }
    }
    // No page data (should not happen — UI always injects it):
    // fall through to the default numeric size rather than no lesson.
  }

  const size =
    settings.sabaqSize === 'page' || settings.sabaqSize === 'half-page'
      ? 5
      : settings.sabaqSize;
  const keys: string[] = [];
  let k: string | null = startKey;
  for (let guard = 0; k && keys.length < size && guard < 6236; guard++) {
    if (statusOf(progress, k) !== 'memorised') keys.push(k);
    k = nextKey(k);
    if (k === startKey) break; // whole Quran scanned
  }
  return keys.length > 0 ? { keys } : { keys: [], emptyReason: 'complete' };
}

/** Sabqi keys (capped) + overflow, oldest lesson first. */
export function resolveSabqi(
  progress: HifzProgress,
  settings: SsmSettings,
  todayStr: string,
  exclude: ReadonlySet<string>,
): { keys: string[]; overflow: number } {
  const eligible: { key: string; learnedAt: string }[] = [];
  for (const [key, rec] of Object.entries(progress.ayahs)) {
    if (rec.status === 'new' || exclude.has(key) || !parseKey(key)) continue;
    const age = learnedAgeDays(rec, todayStr);
    // Age 0 = learned today = today's sabaq, never sabqi. Exactly
    // `sabqiDays` old is still sabqi; one day older is manzil.
    if (age === null || age < 1 || age > settings.sabqiDays) continue;
    eligible.push({ key, learnedAt: rec.learnedAt! });
  }
  eligible.sort(
    (a, b) => a.learnedAt.localeCompare(b.learnedAt) || compareKeys(a.key, b.key),
  );
  return {
    keys: eligible.slice(0, SABQI_DAILY_CAP).map((e) => e.key),
    overflow: Math.max(0, eligible.length - SABQI_DAILY_CAP),
  };
}

/** Manzil slice from the cursor (wraps), peeked/mistake ayahs first. */
export function resolveManzil(
  progress: HifzProgress,
  settings: SsmSettings,
  todayStr: string,
  exclude: ReadonlySet<string>,
  cursor: string | null,
  opts: SsmOptions = {},
): {
  keys: string[];
  nextCursor: string | null;
  eligible: number;
  dailySize: number;
  cycleEstimateDays: number;
} {
  const eligible: string[] = [];
  for (const [key, rec] of Object.entries(progress.ayahs)) {
    if (rec.status !== 'memorised' || exclude.has(key) || !parseKey(key)) continue;
    const age = learnedAgeDays(rec, todayStr);
    // No learnedAt = pre-existing memorised = manzil-eligible
    // (honest backfill). Learned within the sabqi window (including
    // today) is not manzil yet.
    if (age !== null && age <= settings.sabqiDays) continue;
    eligible.push(key);
  }
  eligible.sort(compareKeys);
  if (eligible.length === 0) {
    return { keys: [], nextCursor: cursor, eligible: 0, dailySize: 0, cycleEstimateDays: 0 };
  }
  const dailySize = Math.min(
    eligible.length,
    MANZIL_DAILY_CAP,
    Math.max(MANZIL_DAILY_MIN, Math.ceil(eligible.length / settings.manzilCycleDays)),
  );
  let start = 0;
  if (cursor && parseKey(cursor)) {
    const exact = eligible.indexOf(cursor);
    if (exact >= 0) start = exact;
    else {
      // Cursor ayah left the corpus (demoted, or aged into sabqi
      // range on another device): resume at the next eligible ayah
      // after it in Quran order, wrapping to the start.
      const after = eligible.findIndex((k) => compareKeys(k, cursor) > 0);
      start = after >= 0 ? after : 0;
    }
  }
  const slice: string[] = [];
  for (let i = 0; i < dailySize; i++) {
    slice.push(eligible[(start + i) % eligible.length]);
  }
  const nextCursor = eligible[(start + dailySize) % eligible.length];
  // Peeked / open-mistake ayahs inside today's portion sort first;
  // they never teleport in from outside the rotation.
  const mistakes = new Set(opts.mistakeKeys ?? []);
  const urgent = (k: string) => (progress.ayahs[k]?.lastPeekAt || mistakes.has(k) ? 0 : 1);
  const keys = [...slice].sort((a, b) => urgent(a) - urgent(b));
  return {
    keys,
    nextCursor,
    eligible: eligible.length,
    dailySize,
    cycleEstimateDays: Math.ceil(eligible.length / dailySize),
  };
}

/** Fresh snapshot of today's three portions (de-dup sabaq > sabqi > manzil). */
export function buildPortionLogs(
  progress: HifzProgress,
  state: SsmState,
  now: Date,
  opts: SsmOptions = {},
): Record<PortionKind, SsmPortionLog> {
  const todayStr = localDateString(now);
  const sabaq = resolveSabaq(progress, state.settings, now, opts);
  const sabqi = resolveSabqi(progress, state.settings, todayStr, new Set(sabaq.keys));
  const manzil = resolveManzil(
    progress,
    state.settings,
    todayStr,
    new Set([...sabaq.keys, ...sabqi.keys]),
    state.manzilCursor,
    opts,
  );
  return {
    sabaq: {
      keys: sabaq.keys,
      ...(sabaq.emptyReason ? { emptyReason: sabaq.emptyReason } : {}),
    },
    sabqi: { keys: sabqi.keys, ...(sabqi.overflow > 0 ? { overflow: sabqi.overflow } : {}) },
    manzil: {
      keys: manzil.keys,
      nextCursor: manzil.nextCursor,
      manzilEligible: manzil.eligible,
      manzilCycleEstimateDays: manzil.cycleEstimateDays,
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Queue view + completion                                            */
/* ------------------------------------------------------------------ */

function portionView(
  kind: PortionKind,
  log: SsmPortionLog,
  progress: HifzProgress,
  todayStr: string,
  mistakeKeys: ReadonlySet<string>,
): PortionView {
  const cleanKeys = log.keys.filter((k) => isCleanToday(progress.ayahs[k], todayStr));
  let state: PortionState;
  if (log.skippedAt) state = 'skipped';
  else if (log.keys.length === 0) state = log.emptyReason ?? 'empty';
  else if (log.doneAt || cleanKeys.length === log.keys.length) state = 'done';
  else if (cleanKeys.length > 0) state = 'in-progress';
  else state = 'not-started';

  const groups: SabqiGroup[] = [];
  if (kind === 'sabqi') {
    const byDate = new Map<string, string[]>();
    for (const k of log.keys) {
      const rec = progress.ayahs[k];
      const day = rec?.learnedAt ? localDayOfIso(rec.learnedAt) : null;
      if (!day) continue;
      const arr = byDate.get(day) ?? [];
      arr.push(k);
      byDate.set(day, arr);
    }
    for (const [date, keys] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      groups.push({ date, ageDays: dayAge(date, todayStr), keys });
    }
  }

  return {
    kind,
    keys: log.keys,
    cleanKeys,
    state,
    overflow: log.overflow ?? 0,
    offline: Boolean(log.offline),
    weakCount: log.keys.filter((k) => mistakeKeys.has(k)).length,
    groups,
    manzilEligible: log.manzilEligible ?? 0,
    manzilCycleEstimateDays: log.manzilCycleEstimateDays ?? 0,
  };
}

/** Today's queue from the day log (snapshot must exist — see refreshSsm). */
export function queueFromState(
  progress: HifzProgress,
  state: SsmState,
  now: Date,
  opts: SsmOptions = {},
): DailyQueue {
  const todayStr = localDateString(now);
  const day = state.log[todayStr];
  const portions = {} as Record<PortionKind, PortionView>;
  const mistakeKeys = new Set(opts.mistakeKeys ?? []);
  for (const kind of PORTION_KINDS) {
    portions[kind] = portionView(
      kind,
      day?.portions[kind] ?? { keys: [] },
      progress,
      todayStr,
      mistakeKeys,
    );
  }
  const active = PORTION_KINDS.filter((k) => portions[k].keys.length > 0);
  return {
    date: todayStr,
    portions,
    activePortions: active.length,
    donePortions: active.filter((k) => portions[k].state === 'done').length,
    totalAyahs: active.reduce((n, k) => n + portions[k].keys.length, 0),
    cleanAyahs: active.reduce((n, k) => n + portions[k].cleanKeys.length, 0),
    backfillMemorised: backfillMemorisedCount(progress),
    memorisedTotal: memorisedCount(progress),
  };
}

const PORTION_GOAL_TYPE: Record<PortionKind, GoalType> = {
  sabaq: 'memorisation',
  sabqi: 'revision',
  manzil: 'revision',
};

/**
 * Complete one portion (clean recitation derived by refreshSsm, or
 * the explicit offline tap). Credits the existing type goal + streak
 * exactly once, advances the manzil cursor, and — for the offline
 * tap — hand-logs only the ayahs not already recited clean today.
 * Per-ayah status is NEVER touched here: an offline tap cannot mark
 * anything memorised, and clean completion already wrote its own
 * markAttempt records through the coach.
 */
export function completePortion(
  progress: HifzProgress,
  state: SsmState,
  kind: PortionKind,
  now: Date,
  via: 'coach' | 'offline',
  opts: SsmOptions = {},
): { progress: HifzProgress; state: SsmState; changed: boolean } {
  const ensured = ensureToday(progress, state, now, opts);
  progress = ensured.progress;
  state = ensured.state;
  const todayStr = localDateString(now);
  const day = state.log[todayStr];
  const log = day.portions[kind];
  if (log.keys.length === 0 || log.doneAt || log.skippedAt) {
    return { progress, state, changed: ensured.changed };
  }
  if (via === 'coach') {
    const allClean = log.keys.every((k) => isCleanToday(progress.ayahs[k], todayStr));
    if (!allClean) return { progress, state, changed: ensured.changed };
  }

  let nextProgress = progress;
  if (!log.goalCounted) {
    nextProgress = recordTypeActivity(
      nextProgress,
      PORTION_GOAL_TYPE[kind],
      log.keys.length,
      now,
    );
    if (via === 'offline') {
      const remaining = log.keys.filter(
        (k) => !isCleanToday(progress.ayahs[k], todayStr),
      ).length;
      if (remaining > 0) {
        const handLogged = { ...(nextProgress.handLoggedAyahs ?? {}) };
        handLogged[todayStr] = (handLogged[todayStr] ?? 0) + remaining;
        nextProgress = { ...nextProgress, handLoggedAyahs: handLogged };
      }
    }
    // Re-run the existing daily-goal/streak check with no minutes
    // invented (same pattern as the +1/+5 hand-log buttons).
    nextProgress = recordMinutes(nextProgress, 0, now);
  }

  const nextLog: SsmPortionLog = {
    ...log,
    doneAt: now.toISOString(),
    ...(via === 'offline' ? { offline: true } : {}),
    goalCounted: true,
  };
  const nextState: SsmState = {
    ...state,
    manzilCursor:
      kind === 'manzil' && log.nextCursor !== undefined ? log.nextCursor : state.manzilCursor,
    log: {
      ...state.log,
      [todayStr]: { ...day, portions: { ...day.portions, [kind]: nextLog } },
    },
  };
  return { progress: nextProgress, state: nextState, changed: true };
}

/** Explicitly skip today's sabaq (lesson stays for tomorrow; no credit). */
export function skipSabaq(
  progress: HifzProgress,
  state: SsmState,
  now: Date,
  opts: SsmOptions = {},
): { progress: HifzProgress; state: SsmState; changed: boolean } {
  const ensured = ensureToday(progress, state, now, opts);
  const todayStr = localDateString(now);
  const day = ensured.state.log[todayStr];
  const log = day.portions.sabaq;
  if (log.keys.length === 0 || log.doneAt || log.skippedAt) {
    return { ...ensured };
  }
  return {
    progress: ensured.progress,
    changed: true,
    state: {
      ...ensured.state,
      log: {
        ...ensured.state.log,
        [todayStr]: {
          ...day,
          portions: {
            ...day.portions,
            sabaq: { ...log, skippedAt: now.toISOString() },
          },
        },
      },
    },
  };
}

function pruneLog(state: SsmState, todayStr: string): { state: SsmState; changed: boolean } {
  const keepFrom = new Date(`${todayStr}T00:00:00`);
  keepFrom.setDate(keepFrom.getDate() - (LOG_KEEP_DAYS - 1));
  const cutoff = localDateString(keepFrom);
  const entries = Object.entries(state.log).filter(([date]) => date >= cutoff);
  if (entries.length === Object.keys(state.log).length) return { state, changed: false };
  return { state: { ...state, log: Object.fromEntries(entries) }, changed: true };
}

/** Snapshot today's portions into the log if today has none yet. */
export function ensureToday(
  progress: HifzProgress,
  state: SsmState,
  now: Date,
  opts: SsmOptions = {},
): { progress: HifzProgress; state: SsmState; changed: boolean } {
  const todayStr = localDateString(now);
  const pruned = pruneLog(state, todayStr);
  state = pruned.state;
  if (state.log[todayStr]) return { progress, state, changed: pruned.changed };
  const portions = buildPortionLogs(progress, state, now, opts);
  return {
    progress,
    changed: true,
    state: { ...state, log: { ...state.log, [todayStr]: { date: todayStr, portions } } },
  };
}

/**
 * The one entry point UI surfaces call on open/return: snapshot
 * today if needed, then complete any portion whose ayahs were all
 * recited clean today (wherever they were recited — coach runner,
 * reader, recite screen). Idempotent: a completed portion credits
 * goals and advances the cursor exactly once. Caller saves both
 * documents when `changed` is true.
 */
export function refreshSsm(
  progress: HifzProgress,
  state: SsmState,
  now: Date,
  opts: SsmOptions = {},
): { progress: HifzProgress; state: SsmState; queue: DailyQueue; changed: boolean } {
  const ensured = ensureToday(progress, state, now, opts);
  progress = ensured.progress;
  state = ensured.state;
  let changed = ensured.changed;
  for (const kind of PORTION_KINDS) {
    const done = completePortion(progress, state, kind, now, 'coach', opts);
    progress = done.progress;
    state = done.state;
    changed = changed || done.changed;
  }
  return { progress, state, queue: queueFromState(progress, state, now, opts), changed };
}

/**
 * Apply new settings. Portions already touched today (done, skipped,
 * or with clean ayahs) keep their snapshot — a settings change must
 * never move work already done; untouched portions rebuild under
 * the new settings immediately, de-duplicated against kept portions.
 */
export function applySsmSettings(
  progress: HifzProgress,
  state: SsmState,
  settings: SsmSettings,
  now: Date,
  opts: SsmOptions = {},
): { progress: HifzProgress; state: SsmState; queue: DailyQueue; changed: boolean } {
  const todayStr = localDateString(now);
  const withSettings: SsmState = { ...state, settings };
  if (!state.log[todayStr]) {
    const refreshed = refreshSsm(progress, withSettings, now, opts);
    return { ...refreshed, changed: true };
  }
  const day = state.log[todayStr];
  const untouched = (kind: PortionKind) => {
    const log = day.portions[kind];
    return (
      !log.doneAt &&
      !log.skippedAt &&
      !log.keys.some((k) => isCleanToday(progress.ayahs[k], todayStr))
    );
  };
  const fresh = buildPortionLogs(progress, withSettings, now, opts);
  const keptKeys = new Set<string>();
  for (const kind of PORTION_KINDS) {
    if (!untouched(kind)) day.portions[kind].keys.forEach((k) => keptKeys.add(k));
  }
  const portions = {} as Record<PortionKind, SsmPortionLog>;
  for (const kind of PORTION_KINDS) {
    if (untouched(kind)) {
      portions[kind] = {
        ...fresh[kind],
        keys: fresh[kind].keys.filter((k) => !keptKeys.has(k)),
      };
      portions[kind].keys.forEach((k) => keptKeys.add(k));
    } else {
      portions[kind] = day.portions[kind];
    }
  }
  const nextState: SsmState = {
    ...withSettings,
    log: { ...state.log, [todayStr]: { ...day, portions } },
  };
  const refreshed = refreshSsm(progress, nextState, now, opts);
  return { ...refreshed, changed: true };
}

/** Reset the manzil rotation to the corpus start (rebuilds today's
 *  manzil portion too, unless it was already touched today). */
export function resetManzilCursor(
  progress: HifzProgress,
  state: SsmState,
  now: Date,
  opts: SsmOptions = {},
): { progress: HifzProgress; state: SsmState; queue: DailyQueue; changed: boolean } {
  const applied = applySsmSettings(
    progress,
    { ...state, manzilCursor: null },
    state.settings,
    now,
    opts,
  );
  // If today's manzil was already touched, its snapshot (and its
  // nextCursor) rightly stays — but the reset must still win for
  // tomorrow instead of being overwritten when that portion
  // completes. Clearing the snapshot's nextCursor makes completion
  // leave the reset cursor (null = corpus start) in place.
  const todayStr = localDateString(now);
  const day = applied.state.log[todayStr];
  if (day && (day.portions.manzil.doneAt || day.portions.manzil.skippedAt)) {
    return applied;
  }
  if (day && day.portions.manzil.keys.some((k) => isCleanToday(progress.ayahs[k], todayStr))) {
    const portions = {
      ...day.portions,
      manzil: { ...day.portions.manzil, nextCursor: null },
    };
    return {
      ...applied,
      state: {
        ...applied.state,
        manzilCursor: null,
        log: { ...applied.state.log, [todayStr]: { ...day, portions } },
      },
    };
  }
  return applied;
}

/** Days this Mon–Sun week with at least one portion completed. */
export function ssmDaysThisWeek(state: SsmState, now: Date): number {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const start = localDateString(monday);
  const todayStr = localDateString(now);
  let n = 0;
  for (const [date, day] of Object.entries(state.log)) {
    if (date < start || date > todayStr) continue;
    if (PORTION_KINDS.some((k) => day.portions[k]?.doneAt)) n++;
  }
  return n;
}

/* ------------------------------------------------------------------ */
/*  Store — ili_ssm_v1, guest-first localStorage, never crashes        */
/* ------------------------------------------------------------------ */

export function defaultSsmState(): SsmState {
  return { version: 1, settings: { ...DEFAULT_SSM_SETTINGS }, manzilCursor: null, log: {} };
}

function normaliseSettings(value: unknown): SsmSettings {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    sabaqSize: ([3, 5, 10, 'half-page', 'page'] as unknown[]).includes(v.sabaqSize)
      ? (v.sabaqSize as SabaqSize)
      : DEFAULT_SSM_SETTINGS.sabaqSize,
    sabqiDays: ([3, 7, 14] as unknown[]).includes(v.sabqiDays)
      ? (v.sabqiDays as SabqiDays)
      : DEFAULT_SSM_SETTINGS.sabqiDays,
    manzilCycleDays: ([7, 14, 30] as unknown[]).includes(v.manzilCycleDays)
      ? (v.manzilCycleDays as ManzilCycleDays)
      : DEFAULT_SSM_SETTINGS.manzilCycleDays,
    pauseNewLessons: v.pauseNewLessons === true,
  };
}

function normalisePortionLog(value: unknown): SsmPortionLog {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const keys = Array.isArray(v.keys)
    ? [...new Set(v.keys.filter((k): k is string => typeof k === 'string' && !!parseKey(k)))]
    : [];
  return {
    keys,
    ...(typeof v.doneAt === 'string' ? { doneAt: v.doneAt } : {}),
    ...(v.offline === true ? { offline: true } : {}),
    ...(typeof v.skippedAt === 'string' ? { skippedAt: v.skippedAt } : {}),
    ...(v.goalCounted === true ? { goalCounted: true } : {}),
    ...(typeof v.nextCursor === 'string' && parseKey(v.nextCursor)
      ? { nextCursor: v.nextCursor }
      : v.nextCursor === null
        ? { nextCursor: null }
        : {}),
    ...(typeof v.overflow === 'number' && v.overflow > 0 ? { overflow: v.overflow } : {}),
    ...(v.emptyReason === 'paused' || v.emptyReason === 'review-day' || v.emptyReason === 'complete'
      ? { emptyReason: v.emptyReason }
      : {}),
    ...(typeof v.manzilEligible === 'number' ? { manzilEligible: v.manzilEligible } : {}),
    ...(typeof v.manzilCycleEstimateDays === 'number'
      ? { manzilCycleEstimateDays: v.manzilCycleEstimateDays }
      : {}),
  };
}

/** Validate/normalise a stored SSM document; junk degrades to defaults. */
export function normaliseSsmState(value: unknown): SsmState {
  if (typeof value !== 'object' || value === null) return defaultSsmState();
  const v = value as Record<string, unknown>;
  const log: Record<string, SsmDayLog> = {};
  if (typeof v.log === 'object' && v.log !== null) {
    for (const [date, rawDay] of Object.entries(v.log as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const day = (typeof rawDay === 'object' && rawDay !== null ? rawDay : {}) as Record<string, unknown>;
      const rawPortions = (typeof day.portions === 'object' && day.portions !== null
        ? day.portions
        : {}) as Record<string, unknown>;
      log[date] = {
        date,
        portions: {
          sabaq: normalisePortionLog(rawPortions.sabaq),
          sabqi: normalisePortionLog(rawPortions.sabqi),
          manzil: normalisePortionLog(rawPortions.manzil),
        },
      };
    }
  }
  return {
    version: 1,
    settings: normaliseSettings(v.settings),
    manzilCursor:
      typeof v.manzilCursor === 'string' && parseKey(v.manzilCursor) ? v.manzilCursor : null,
    log,
  };
}

export function loadSsmState(): SsmState {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaultSsmState();
    const raw = window.localStorage.getItem(SSM_KEY);
    if (!raw) return defaultSsmState();
    return normaliseSsmState(JSON.parse(raw));
  } catch {
    return defaultSsmState();
  }
}

export function saveSsmState(state: SsmState): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(SSM_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
