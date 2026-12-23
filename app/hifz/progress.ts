// app/hifz/progress.ts — localStorage schema + helpers for the Hifz hub
// (spec §5.1, implemented exactly). No account, no backend: all progress
// lives in the browser. Pure functions where possible so they are unit-testable.
//
// Keys:
//   ili_hifz_v1           whole progress document (single key = single export/import)
//   ili_hifz_mistakes_v1  mistake log (separate key so it can be trimmed independently)
//   ili_hifz_settings_v1  reciter, translation, daily goal, preferences
//
// Rules (normative, spec §5.1):
//   - An ayah becomes 'memorised' after 3 CONSECUTIVE correct recitations
//     (correct = all words correct, no peeks). One miss resets correctStreak
//     to 0. A peek counts as a miss.
//   - A streak day counts when the daily goal is met: the daily-goal minutes
//     (default 10, settable 5/10/15/30) OR 5 ayahs practised OR any per-type
//     daily goal (Memorization / Revision / Reading) met for that day —
//     whichever the user hits first. Local calendar date. A missed day
//     resets the count to 0; continuity is never faked.
//   - Mistake log: kept in full — every mistake stays until the user clears it.
//     "Heard" is only stored if the engine returns it — never invent a heard word.
//   - Storage failure (unavailable / full / blocked): the site still works for
//     reading, listening and reciting; progress just isn't saved, and a
//     one-line notice is exposed via getStorageNotice(). Never crash the page.

export const HIFZ_PROGRESS_KEY = 'ili_hifz_v1';
export const HIFZ_MISTAKES_KEY = 'ili_hifz_mistakes_v1';
export const HIFZ_SETTINGS_KEY = 'ili_hifz_settings_v1';

import { JUZ_PAGES } from './juz';
import { KHATTAB_TRANSLATION_ID, TAFSIR_ID } from '../quran/lib';

/** Consecutive correct recitations that mark an ayah memorised. */
export const CORRECT_STREAK_FOR_MEMORISED = 3;
/** Ayahs practised in a day that also meets the daily goal (with minutes). */
export const AYAHS_FOR_DAILY_GOAL = 5;
/** Allowed daily-goal values, in minutes. */
export const DAILY_GOAL_OPTIONS = [5, 10, 15, 30] as const;
export type DailyGoalMinutes = (typeof DAILY_GOAL_OPTIONS)[number];
export const DEFAULT_DAILY_GOAL_MINUTES: DailyGoalMinutes = 10;
/** Reciter / translation defaults match app/quran/lib.ts (Alafasy 7).
 *  The translation default is Khattab (131): the reader's Translation
 *  mode has always shown Dr. Mustafa Khattab, so the Translations
 *  screen and the mode agree for a fresh user. The surah / ayah pages
 *  keep their own Saheeh International default — fetchSurahVerses /
 *  fetchVerseByKey default to 20 and AyahClient initialises to 20 —
 *  so this change does not touch them. */
export const DEFAULT_RECITER_ID = 7;
export const DEFAULT_TRANSLATION_ID = KHATTAB_TRANSLATION_ID;

export type AyahStatus = 'new' | 'learning' | 'memorised';
export type AttemptResult = 'correct' | 'miss' | 'peek';
export type PlanDays = 7 | 30 | 90;

/** Key for one ayah's progress record: "surah:ayah", e.g. "67:1". */
export type AyahKey = `${number}:${number}`;

export function ayahKey(surah: number, ayah: number): AyahKey {
  return `${surah}:${ayah}`;
}

export interface AyahProgress {
  status: AyahStatus;
  /** Consecutive correct recitations. */
  correctStreak: number;
  /** ISO date-time of the last practice, or null if never practised. */
  lastPractised: string | null;
  attempts: number;
  /**
   * Stage 5 (§9): ISO date-time of the last peek (revealing a hidden word
   * or ayah) on this ayah, or null/undefined when the user has not peeked
   * — or has since recited it clean once, which clears the flag. Peeking
   * is help-needed: a peeked ayah jumps the revision queue (peekedDue)
   * until one clean recitation clears it. A peek still resets the
   * correct streak (markAttempt, below) — the flag is only the queue signal.
   */
  lastPeekAt?: string | null;
  /** Total peeks on this ayah, across all sessions. */
  peekCount?: number;
  /**
   * Sabaq/Sabqi/Manzil (v1.12): ISO date-time this ayah FIRST left
   * 'new' (first learned — markAttempt / markManualPractice set it
   * once, never overwrite it). This is what makes Sabqi honest:
   * "recently learned", not "recently touched" (lastPractised moves
   * on every revision, so it can never define Sabqi).
   *
   * Optional, same pattern as lastPeekAt: records saved before this
   * field existed load unchanged and simply have no learnedAt. Such
   * pre-existing learning/memorised ayahs are NEVER given a fabricated
   * date later — a later practice does not set it (only the
   * new → learning/memorised transition does). The SSM queue treats
   * pre-existing memorised ayahs as Manzil-eligible and Sabqi fills
   * from lessons learned after this field shipped.
   */
  learnedAt?: string;
}

export interface HifzProgress {
  version: 1;
  /** ISO date-time the document was created. */
  createdAt: string;
  dailyGoalMinutes: number;
  streak: {
    count: number;
    /** YYYY-MM-DD local date of the last streak day, or null if none yet. */
    lastActiveDate: string | null;
  };
  activePlan: {
    /** Surah slug, 'juz-amma', or 'khatm' (whole-Quran plan). */
    surahSlug: string;
    /** 7 | 30 | 90 for a surah / Juz Amma plan; months * 30 for Khatm
     *  (30 / 90 / 180 / 270 / 360) — see plans.ts resolveActivePlan. */
    planDays: number;
    startedAt: string;
    /** Kept for compatibility; the day a plan is on is computed from
     *  startedAt (plans.ts planDayToday) — this field never moves. */
    currentDay: number;
  } | null;
  ayahs: Record<string, AyahProgress>;
  minutesToday: { date: string; minutes: number };
  /**
   * Hand-logged ayahs per local day (YYYY-MM-DD -> count), from the
   * My Progress +1/+5 goal buttons. A tap means "I practised N ayahs
   * just now" but names NO ayah — so it cannot touch per-ayah records
   * (it must never invent a memorised ayah). It lives IN this document
   * (same store as the coach/Add Session feed, never a parallel
   * counter) and the shared derivations below count it: the daily-goal
   * ayah rule, the activity map (week dots / heatmap / week+month
   * totals). Undo removes it again. Optional so older saves load.
   */
  handLoggedAyahs?: Record<string, number>;
  /** Per-type daily goals (§15.8). Optional: older saved documents lack it. */
  typeGoals?: TypeGoals;
  /**
   * Stage 6 (§18): longest streak ever reached, in days. Optional so
   * older saves load — they read as the current streak until a new
   * streak day beats it. Maintained by recordMinutes / the Add Session
   * restore path; never faked from anything else.
   */
  longestStreak?: number;
}

export type MistakeType =
  | 'missed' // expected word never heard (omitted_word)
  | 'incorrect' // word said differently (wrong_word)
  | 'extra' // an added word the checker confirmed (added_word)
  | 'repeated' // a word repeated (duplicate collapse in alignment.ts)
  | 'sequence' // words out of order / passage skipped (skipped_passage)
  | 'skipped'; // passage skipped without a word-level location

export interface MistakeEntry {
  surah: number;
  ayah: number;
  word: string;
  expected: string;
  /** What the engine heard — ONLY if the engine returned it. Never invented. */
  heard?: string;
  /** ISO date-time. */
  date: string;
  attempts: number;
  /**
   * Where the mistake came from: 'engine' (the on-device checker confirmed
   * or observed it) or 'self-mark' (the user marked it themselves in
   * no-mic practice mode). Optional so older stored entries stay valid.
   * NOTE: RecitationCoach does not set this yet (its submitSelfMark /
   * persistAttempt paths predate the field) — wiring it there is a
   * follow-up; the field exists so the value can persist once set.
   */
  source?: 'engine' | 'self-mark';
  /**
   * Stage 5 (§11): 0-based word position inside the ayah, when known.
   * Lets the review screen say "word 3 of this ayah" instead of only the
   * word itself. Older entries lack it.
   *
   * CANONICAL NUMBERING (2026-11-30 word-numbering fix): the 0-based
   * Uthmani SPOKEN rank (REF - 1, pause marks excluded), and `word`
   * is the Uthmani word. Legacy entries may carry a TOKEN number
   * (reader, pre-fix) or an Indo-Pak spoken rank (coach, pre-fix);
   * readers heal those at use time (see lib/word-numbering.ts) and
   * never rewrite stored history.
   */
  wordIndex?: number;
  /** Stage 5 (§11): what kind of issue this was (checker class, or 'missed'
   *  for a self-marked word). Older entries lack it and read as 'missed'. */
  type?: MistakeType;
  /**
   * Stage 5 (§11): true once the user recited this ayah clean (all words
   * correct, no peek) after the mistake was logged. A corrected mistake
   * stays in the log — it is history, not deleted — but the review screen
   * shows it as fixed and stops counting it as a weak spot.
   */
  corrected?: boolean;
  /** ISO date-time the mistake was corrected, when corrected. */
  correctedAt?: string;
  /**
   * BB: id of the coach session this mistake came from, when the coach
   * recorded one. Lets the mistake row offer "hear my recitation" via
   * loadSessionAudio(sessionId) (lib/store.ts). Older entries lack it —
   * those rows honestly say no recording is available, never a fake
   * player.
   */
  sessionId?: string;
}

export interface HifzSettings {
  reciterId: number;
  translationId: number;
  dailyGoalMinutes: number;
  hideTranslation: boolean;
  /** Screenshot/spec rebuild 2026-11-21 (§22) — all optional for old saves. */
  /** Mistake detection on/off (coach). */
  detectMistakes?: boolean;
  /** Harakat (tashkeel) strictness — RETIRED 2026-11-23: the Tilawa engine
      tracks word positions only and never transcribes, so a vowel-only
      difference cannot be detected (see RecitationCoach/tilawa notes).
      Field kept so old saves still parse; no UI or code reads it. */
  harakatStrict?: boolean;
  /** "Don't progress until mistake is fixed" — hold on a mistaken ayah. */
  dontProgress?: boolean;
  /** Mistake-history pastel washes on the page. */
  highlightMistakes?: boolean;
  /** Show the washes even over still-hidden words. */
  showForHidden?: boolean;
  /** Tajweed colours (display only — never detection). */
  tajweedColors?: boolean;
  /** Hide ayah-end markers (rosettes) for a true memory test. */
  hideAyahMarkers?: boolean;
  /** Hide verses (blur each ayah until tapped) — the Hidden Verses
   *  toggle (Settings subtree, commit F: persisted so the choice
   *  survives a reload, like the other toggles). */
  hideVerses?: boolean;
  /** Save session audio data (on-device only) so recordings can play back. */
  saveAudio?: boolean;
  /**
   * Legacy selected-microphone deviceId (the v1.7 mic picker). The
   * picker was removed in v1.8 (item 3): capture always uses the OS
   * routing (phone mic, or handsfree/headset when connected), so this
   * is ignored and cleared on load. Kept in the shape only so old
   * saves/imports still parse.
   */
  micDeviceId?: string | null;
  /** Sound + vibration on test-question completion. */
  testSound?: boolean;
  /** Mushaf text size: 15 = large type, 16 = compact type. Stored as 15|16
   *  for compatibility; both show the same page — the value never
   *  changes the line breaks, only the type size. (Lines per page
   *  itself is the print choice, `mushafEdition` below: Madani 15,
   *  Indo-Pak 13/15/16/9.) */
  mushafLines?: 15 | 16;
  /** Mushaf Type picker (fourth refinement, 2026-11-25; made real,
   *  2026-11-25; lines-per-page prints added v1.12): the print
   *  edition the reader shows — each edition renders its own real
   *  page/line map (see lib/mushaf-edition.ts and
   *  lib/mushaf-layouts.ts). */
  mushafEdition?: import('./lib/mushaf-edition').MushafEditionId;
  /** Lines per page (Settings only, v1.14): 13/15/16. Absent = no
   *  stored choice = 15 lines for every script (the default). 13/16
   *  are the real Indo-Pak prints; Madani is real 15 only. Distinct
   *  from `mushafLines` above, which is text size only. */
  mushafLinesPerPage?: 13 | 15 | 16;
  /** Selected tafsir (Settings → Tafsir); default Ibn Kathir (Abridged). */
  tafsirId?: number;
  /** Colour-code the mushaf by ayah topic (study aid, §23). */
  topicColors?: boolean;
  /** Listen playback speed (0.5–1.75), persisted. */
  playSpeed?: number;
  /** Mistake feedback (Settings → Mistake Feedback): sound + effect + vibration. */
  mistakeSound?: boolean;
  mistakeSoundEffect?: import('./lib/sounds').SoundEffectId;
  mistakeVibrate?: boolean;
  /** Session start/stop feedback (Settings → Session Start & Stop). */
  sessionSound?: boolean;
  sessionVibrate?: boolean;
  /** Dropped-connection feedback (Settings → Dropped Connection). */
  droppedSound?: boolean;
  droppedVibrate?: boolean;
  /** Testing Mode feedback: sound effect + vibration (testSound bool already exists). */
  testSoundEffect?: import('./lib/sounds').SoundEffectId;
  testVibrate?: boolean;
  /** Streak reminder (Settings → Reminders): daily reminder at streakReminderTime. */
  streakReminder?: boolean;
  /** HH:MM local time for the streak reminder. */
  streakReminderTime?: string;
  /** Colour words shared with similar verses (Mutashabihat data). */
  colorSimilarPhrases?: boolean;
  /** Theme: light / dark / sepia. 'auto' follows the system (prefers-color-scheme). */
  theme?: 'light' | 'dark' | 'sepia' | 'auto';
  /** UI language — 13 locales (EN/AR/UR/FR/ID/MS/RU/HI/TR/ES/DE/HA/PT). AR + UR render full RTL. */
  language?: string;
  /**
   * BB: optional guest display name (local only, never synced, never
   * required) so the progress dashboard can greet the user by name.
   * Empty / absent = guest, and the greeting stays a plain "Salam!".
   */
  displayName?: string;
  /**
   * Recognition model tier (v1.12, Mehran 2026-12-14): 'lite' is the
   * default everywhere — bundled in the app, works offline at once.
   * 'full' is an explicit Settings choice only (68 MB one-time
   * download). ABSENT = never chosen = lite; the field is written
   * only by the Settings picker (lib/engine-tier.ts), never by
   * createDefaultSettings, so existing users — who had full forced
   * on them before v1.12 and may have it cached — default to lite
   * while their cached full model stays usable if they switch.
   */
  engineTier?: 'lite' | 'full';
  /** v1.29 Recitation Studio prefs (mode/engine/hide/hints). Absent = defaults (memory, lite). */
  mic31?: import('./lib/recitation-studio').StudioPrefs;
}

/* ------------------------------------------------------------------ */
/*  Dates — always LOCAL calendar dates (spec §5.1).                   */
/* ------------------------------------------------------------------ */

/** Local date as YYYY-MM-DD. */
export function localDateString(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Local calendar day (YYYY-MM-DD) an ISO timestamp belongs to (v1.24
 * Phase 2). Slicing the ISO string gives the UTC day, which put a
 * late-night Sydney practice (UTC+11) on yesterday and an early-morning
 * practice west of UTC on tomorrow — activity, streaks, revision due
 * dates and mistake trends all disagreed with the session-date streak.
 * The one exception is the hand-logged noon-UTC stamp
 * (`YYYY-MM-DDT12:00:00.000Z`, markManualPractice): that stamp ENCODES
 * the session's local date, so it reads back as written in every
 * timezone (same rule lib/ssm.ts already used). A bare YYYY-MM-DD is
 * already a local date. Invalid input returns '' (never matches a day).
 */
export function localDayOfIso(iso: string): string {
  if (typeof iso !== 'string' || !iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  if (/^\d{4}-\d{2}-\d{2}T12:00:00\.000Z$/.test(iso)) return iso.slice(0, 10);
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : localDateString(d);
}

/** BCP-47 tag for chart date labels, from the saved UI language
 *  (v1.24). progress.ts cannot import i18n (i18n imports progress),
 *  so it reads the same settings field directly. English uses
 *  en-GB to match lib/i18n localeTag(). */
export function chartLocaleTag(): string {
  try {
    const lang = loadSettings().language;
    if (typeof lang === 'string' && lang) return lang === 'en' ? 'en-GB' : lang;
  } catch { /* defaults below */ }
  return 'en-GB';
}

/** YYYY-MM-DD of the local day before `dateStr` (YYYY-MM-DD). */
export function previousLocalDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const prev = new Date(y, m - 1, d);
  prev.setDate(prev.getDate() - 1);
  return localDateString(prev);
}

/* ------------------------------------------------------------------ */
/*  Storage failure — never crash, one-line notice (spec §5.1).        */
/* ------------------------------------------------------------------ */

let storageNotice: string | null = null; // v1.24: an i18n KEY, translated by callers

/** One-line notice KEY when progress could not be saved/loaded, else null.
 *  Callers render t(key) — progress.ts cannot import i18n (cycle). */
export function getStorageNotice(): string | null {
  return storageNotice;
}

function storageAvailable(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const probe = '__ili_hifz_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function readKey(key: string): string | null {
  try {
    if (!storageAvailable()) return null;
    return window.localStorage.getItem(key);
  } catch {
    storageNotice = 'storage.loadFail';
    return null;
  }
}

function writeKey(key: string, value: string): boolean {
  try {
    if (!storageAvailable()) {
      storageNotice = 'storage.notSaved';
      return false;
    }
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    storageNotice = 'storage.saveFail';
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  Defaults + validation                                              */
/* ------------------------------------------------------------------ */

export function createDefaultProgress(now: Date = new Date()): HifzProgress {
  return {
    version: 1,
    createdAt: now.toISOString(),
    dailyGoalMinutes: DEFAULT_DAILY_GOAL_MINUTES,
    streak: { count: 0, lastActiveDate: null },
    activePlan: null,
    ayahs: {},
    minutesToday: { date: localDateString(now), minutes: 0 },
    longestStreak: 0,
  };
}

export function createDefaultSettings(now: Date = new Date()): HifzSettings {
  return {
    reciterId: DEFAULT_RECITER_ID,
    translationId: DEFAULT_TRANSLATION_ID,
    dailyGoalMinutes: DEFAULT_DAILY_GOAL_MINUTES,
    hideTranslation: false,
    detectMistakes: true,
    harakatStrict: false,
    dontProgress: false,
    highlightMistakes: true,
    showForHidden: false,
    tajweedColors: true,
    hideAyahMarkers: false,
    hideVerses: false,
    saveAudio: true,
    micDeviceId: null,
    testSound: true,
    tafsirId: TAFSIR_ID,
    playSpeed: 1,
    mistakeSound: true,
    mistakeSoundEffect: 'chime',
    mistakeVibrate: true,
    sessionSound: true,
    sessionVibrate: true,
    droppedSound: true,
    droppedVibrate: true,
    testSoundEffect: 'chime',
    testVibrate: true,
    streakReminder: false,
    streakReminderTime: '19:00',
    colorSimilarPhrases: false,
    mushafLines: 15,
    mushafEdition: 'madani-1405',
    topicColors: true,
    theme: 'light',
    language: 'en',
  };
}

/** Structural check used by load + import. Rejects anything that is not a v1 document. */
export function isValidProgress(value: unknown): value is HifzProgress {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.version !== 1) return false;
  if (typeof v.createdAt !== 'string') return false;
  if (typeof v.dailyGoalMinutes !== 'number') return false;
  if (typeof v.streak !== 'object' || v.streak === null) return false;
  const streak = v.streak as Record<string, unknown>;
  if (typeof streak.count !== 'number') return false;
  if (streak.lastActiveDate !== null && typeof streak.lastActiveDate !== 'string') return false;
  if (v.activePlan !== null && typeof v.activePlan !== 'object') return false;
  if (typeof v.ayahs !== 'object' || v.ayahs === null) return false;
  if (typeof v.minutesToday !== 'object' || v.minutesToday === null) return false;
  const mt = v.minutesToday as Record<string, unknown>;
  return typeof mt.date === 'string' && typeof mt.minutes === 'number';
}

/* ------------------------------------------------------------------ */
/*  Load / save                                                        */
/* ------------------------------------------------------------------ */

/** Load the progress document; returns a fresh default (unsaved) when none exists. */
export function loadProgress(): HifzProgress {
  const raw = readKey(HIFZ_PROGRESS_KEY);
  if (!raw) return createDefaultProgress();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isValidProgress(parsed)) return parsed;
  } catch {
    // Corrupt stored JSON: fall through to a fresh default.
  }
  storageNotice = 'storage.freshRecord';
  return createDefaultProgress();
}

let lastSavedProgress: string | null = null;
export function discardPendingProgress() { lastSavedProgress=null; }
let progressFlushInstalled = false;

/** Flush the last saved progress on pagehide / background (v1.25):
 *  re-write only when storage no longer holds exactly the last
 *  saved document, so backgrounding/closing can never lose the
 *  final state, duplicate a write, or resurrect stale data over a
 *  newer write from another tab. */
export function flushProgressOnHide(): boolean {
  try {
    if (typeof window === 'undefined' || lastSavedProgress === null) return false;
    if (window.localStorage.getItem(HIFZ_PROGRESS_KEY) !== null) return false;
    return writeKey(HIFZ_PROGRESS_KEY, lastSavedProgress);
  } catch {
    return false;
  }
}

function installProgressFlush(): void {
  if (progressFlushInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  progressFlushInstalled = true;
  window.addEventListener('pagehide', flushProgressOnHide);
  window.addEventListener('storage', e=>{if(!e.key || e.key===HIFZ_PROGRESS_KEY)discardPendingProgress()});
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushProgressOnHide();
  });
}

export function saveProgress(progress: HifzProgress): boolean {
  const serialized = JSON.stringify(progress);
  const ok = writeKey(HIFZ_PROGRESS_KEY, serialized);
  if (ok) {
    lastSavedProgress = serialized;
    installProgressFlush();
  }
  return ok;
}

/**
 * A stored mistake row is valid only when it has the fields every
 * reader of the log depends on. Rows missing them (hand-edited or
 * corrupt localStorage, a bad import) are DROPPED at load — never
 * repaired with invented values — so a single malformed entry can
 * never crash the overview, the trend chart, or the sort. Same
 * "drop junk rows" precedent as normaliseBookmarksLocal for imports.
 */
export function isValidMistakeEntry(m: unknown): m is MistakeEntry {
  if (typeof m !== 'object' || m === null) return false;
  const e = m as Record<string, unknown>;
  return (
    typeof e.surah === 'number' &&
    Number.isFinite(e.surah) &&
    typeof e.ayah === 'number' &&
    Number.isFinite(e.ayah) &&
    typeof e.word === 'string' &&
    e.word.length > 0 &&
    typeof e.date === 'string' &&
    e.date.length > 0 &&
    typeof e.attempts === 'number' &&
    Number.isFinite(e.attempts)
  );
}

export function loadMistakes(): MistakeEntry[] {
  const raw = readKey(HIFZ_MISTAKES_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter(isValidMistakeEntry);
  } catch {
    // Corrupt log: start empty rather than crash.
  }
  return [];
}

/** Save the mistake log in full — no trimming, every mistake is kept. */
export function saveMistakes(mistakes: MistakeEntry[], now: Date = new Date()): boolean {
  return writeKey(HIFZ_MISTAKES_KEY, JSON.stringify(mistakes));
}

export function loadSettings(): HifzSettings {
  const raw = readKey(HIFZ_SETTINGS_KEY);
  if (!raw) return createDefaultSettings();
  try {
    const parsed = JSON.parse(raw) as Partial<HifzSettings>;
    const defaults = createDefaultSettings();
    const settings = {
      ...defaults,
      ...parsed,
      // v1.8 (item 3): a previously picked microphone must never pin
      // capture again — OS routing decides. Clear it once, durably.
      micDeviceId: null,
    };
    if (parsed.micDeviceId) {
      writeKey(HIFZ_SETTINGS_KEY, JSON.stringify(settings));
    }
    return settings;
  } catch {
    return createDefaultSettings();
  }
}

export function saveSettings(settings: HifzSettings): boolean {
  return writeKey(HIFZ_SETTINGS_KEY, JSON.stringify(settings));
}

/* ------------------------------------------------------------------ */
/*  Attempts + streaks (pure)                                          */
/* ------------------------------------------------------------------ */

/**
 * Record one recitation attempt for an ayah. Returns a NEW progress document.
 * correct: correctStreak + 1; at 3 consecutive correct the ayah is 'memorised'.
 * miss / peek: correctStreak resets to 0 (a peek counts as a miss, spec §5.1);
 * a previously memorised ayah drops back to 'learning'.
 */
export function markAttempt(
  progress: HifzProgress,
  surah: number,
  ayah: number,
  result: AttemptResult,
  now: Date = new Date(),
): HifzProgress {
  const key = ayahKey(surah, ayah);
  const prev: AyahProgress = progress.ayahs[key] ?? {
    status: 'new',
    correctStreak: 0,
    lastPractised: null,
    attempts: 0,
  };
  // SSM (v1.12): learnedAt is set ONCE, when the ayah first leaves
  // 'new' (every result below moves it to learning/memorised). An
  // ayah already learning/memorised without one predates the field —
  // it stays without one (no fabricated date; see AyahProgress).
  const learnedAt =
    prev.learnedAt ?? (prev.status === 'new' ? now.toISOString() : undefined);
  const learned = learnedAt ? { learnedAt } : {};
  let next: AyahProgress;
  if (result === 'correct') {
    const streak = prev.correctStreak + 1;
    next = {
      status: streak >= CORRECT_STREAK_FOR_MEMORISED ? 'memorised' : 'learning',
      correctStreak: streak,
      lastPractised: now.toISOString(),
      attempts: prev.attempts + 1,
      // Stage 5 (§9): one clean recitation clears the "peeked, revise
      // first" flag (the streak itself still needs 3 in a row). The total
      // peek count is kept as history.
      lastPeekAt: null,
      peekCount: prev.peekCount ?? 0,
      ...learned,
    };
  } else if (result === 'peek') {
    next = {
      status: 'learning',
      correctStreak: 0,
      lastPractised: now.toISOString(),
      attempts: prev.attempts + 1,
      lastPeekAt: now.toISOString(),
      peekCount: (prev.peekCount ?? 0) + 1,
      ...learned,
    };
  } else {
    next = {
      status: 'learning',
      correctStreak: 0,
      lastPractised: now.toISOString(),
      attempts: prev.attempts + 1,
      lastPeekAt: prev.lastPeekAt ?? null,
      peekCount: prev.peekCount ?? 0,
      ...learned,
    };
  }
  return { ...progress, ayahs: { ...progress.ayahs, [key]: next } };
}

/** How many distinct ayahs were practised on `dateStr` (YYYY-MM-DD local).
 *  Per-ayah records (coach / reader / Add Session) PLUS hand-logged ayahs
 *  from the +1/+5 goal buttons (see handLoggedAyahs on HifzProgress):
 *  a hand-logged ayah is real practice the user reported, so it counts
 *  toward the daily-goal 5-ayah rule exactly like a mic-verified one —
 *  it just names no ayah, so it can never move a per-ayah status. */
export function ayahsPractisedOn(progress: HifzProgress, dateStr: string): number {
  const perAyah = Object.values(progress.ayahs).filter(
    (a) => a.lastPractised !== null && localDayOfIso(a.lastPractised) === dateStr,
  ).length;
  return perAyah + handLoggedAyahsOn(progress, dateStr);
}

/** Hand-logged (+1/+5) ayahs on `dateStr` (YYYY-MM-DD local), 0 when none. */
export function handLoggedAyahsOn(progress: HifzProgress, dateStr: string): number {
  return progress.handLoggedAyahs?.[dateStr] ?? 0;
}

/**
 * Record a HAND-LOGGED (manual / outside-the-app) session's ayahs into
 * per-ayah progress. Returns a NEW progress document. The caller clamps
 * the range to the surah; this clamps defensively (from >= 1, to >= from).
 *
 * Honesty rules — a manual session is self-reported, never mic-verified:
 *   - attempts + 1 and lastPractised = the SESSION date (not today) for
 *     every ayah in the range, so the heatmap, week/month activity and
 *     strongest-surah counts see them on the day they happened.
 *   - lastPractised NEVER moves backwards: a later mic/coach practice
 *     on the same ayah stays the record.
 *   - status: memorisation / revision move a 'new' ayah to 'learning'
 *     (the user worked on it); an already 'memorised' ayah stays
 *     memorised. Reading leaves the status alone — reading an ayah is
 *     practice, not memorisation, so it must not inflate surah strength.
 *   - correctStreak is NEVER touched: a manual log is not a verified
 *     correct recitation, so it can never mark an ayah 'memorised'.
 *   - streak / minutes / daily goals are NOT touched here — the caller
 *     (MyProgressClient doAddSession) owns the honest streak rules
 *     (today counts, yesterday restores, older is history only).
 */
export function markManualPractice(
  progress: HifzProgress,
  surah: number,
  fromAyah: number,
  toAyah: number,
  type: GoalType,
  dateStr: string,
): HifzProgress {
  const from = Math.max(1, Math.floor(fromAyah));
  const to = Math.max(from, Math.floor(toAyah));
  // Noon UTC: slicing the first 10 chars gives exactly dateStr in every
  // timezone, so activityByDate / ayahsPractisedOn read the session day.
  const stamp = `${dateStr}T12:00:00.000Z`;
  const nextAyahs = { ...progress.ayahs };
  for (let a = from; a <= to; a++) {
    const key = ayahKey(surah, a);
    const prev: AyahProgress = nextAyahs[key] ?? {
      status: 'new',
      correctStreak: 0,
      lastPractised: null,
      attempts: 0,
    };
    const lastPractised =
      !prev.lastPractised || localDayOfIso(prev.lastPractised) <= dateStr
        ? stamp
        : prev.lastPractised;
    const status: AyahStatus =
      type === 'reading' ? prev.status : prev.status === 'new' ? 'learning' : prev.status;
    nextAyahs[key] = {
      ...prev,
      status,
      correctStreak: prev.correctStreak,
      lastPractised,
      attempts: prev.attempts + 1,
      // SSM (v1.12): a memorisation/revision session that first moves
      // an ayah out of 'new' stamps learnedAt with the SESSION date
      // (the day it was learned, like lastPractised above). Reading
      // never does (reading ≠ learning), and an ayah already
      // learning/memorised without one keeps having none — no
      // fabricated date for pre-existing records.
      ...(prev.learnedAt
        ? { learnedAt: prev.learnedAt }
        : type !== 'reading' && prev.status === 'new'
          ? { learnedAt: stamp }
          : {}),
    };
  }
  return { ...progress, ayahs: nextAyahs };
}

/**
 * Merge two devices' records for ONE ayah (cloud sync, lib/sync.ts
 * mergeProgress). The record practised more recently wins wholesale
 * (status / streak / attempts / peek flag) — EXCEPT learnedAt, which
 * keeps the EARLIEST value either device holds: the day an ayah was
 * first learned is a fact about the past, and the newer record (say,
 * revised today on the other phone) must never erase or move it, or
 * Sabqi would silently lose the lesson. Pure; lives here (not in
 * sync.ts) so the guard test can compile it without Supabase.
 */
export function mergeAyahProgress(
  local: AyahProgress | undefined,
  cloud: AyahProgress | undefined,
): AyahProgress | undefined {
  if (!local) return cloud;
  if (!cloud) return local;
  const cloudNewer =
    !!cloud.lastPractised &&
    (!local.lastPractised || cloud.lastPractised > local.lastPractised);
  const winner = cloudNewer ? cloud : local;
  const learnedAt =
    local.learnedAt && cloud.learnedAt
      ? local.learnedAt < cloud.learnedAt
        ? local.learnedAt
        : cloud.learnedAt
      : (local.learnedAt ?? cloud.learnedAt);
  return learnedAt ? { ...winner, learnedAt } : winner;
}

/**
 * Manual "mark memorised / unmark" toggle (surah + ayah pages).
 * Same status/streak/attempts semantics those pages always had,
 * but the record is built here so learnedAt (SSM v1.12) and the
 * peek history survive the toggle: marking a never-touched ayah
 * memorised stamps learnedAt now (it first leaves 'new' here);
 * unmarking/re-marking keeps the original learnedAt; a
 * pre-existing record without one stays without one.
 */
export function setAyahMemorised(
  progress: HifzProgress,
  surah: number,
  ayah: number,
  memorised: boolean,
  now: Date = new Date(),
): HifzProgress {
  const key = ayahKey(surah, ayah);
  const prev = progress.ayahs[key];
  const nowIso = now.toISOString();
  const learnedAt =
    prev?.learnedAt ?? (!prev || prev.status === 'new' ? nowIso : undefined);
  const next: AyahProgress = {
    status: memorised ? 'memorised' : 'learning',
    correctStreak: memorised ? CORRECT_STREAK_FOR_MEMORISED : 0,
    lastPractised: nowIso,
    attempts: (prev?.attempts ?? 0) + 1,
    ...(prev?.lastPeekAt !== undefined ? { lastPeekAt: prev.lastPeekAt } : {}),
    ...(prev?.peekCount !== undefined ? { peekCount: prev.peekCount } : {}),
    ...(learnedAt ? { learnedAt } : {}),
  };
  return { ...progress, ayahs: { ...progress.ayahs, [key]: next } };
}

/** True when the daily goal is met: goal minutes OR 5 ayahs practised,
 *  whichever first — OR any per-type daily goal (Memorization / Revision /
 *  Reading) met for that day. A user who meets their own 3-a-day goal has
 *  practised, even though 3 < 5, so a met type goal counts as a streak day. */
export function isDailyGoalMet(progress: HifzProgress, dateStr: string): boolean {
  const minutes =
    progress.minutesToday.date === dateStr ? progress.minutesToday.minutes : 0;
  if (minutes >= progress.dailyGoalMinutes) return true;
  if (ayahsPractisedOn(progress, dateStr) >= AYAHS_FOR_DAILY_GOAL) return true;
  // Met type goal: read the stored goal dates directly, so a goal counts
  // only on the day it was met. A target of 0 never counts (done >= 0
  // would be trivially true). Older saves without typeGoals have none met.
  const goals = progress.typeGoals;
  if (!goals) return false;
  return (Object.keys(goals) as GoalType[]).some((t) => {
    const g = goals[t];
    return g !== undefined && g.date === dateStr && g.target > 0 && g.done >= g.target;
  });
}

/**
 * Advance the streak for a goal-met day. Pure.
 * Same day: unchanged. Yesterday: count + 1. Anything earlier (or never):
 * a new streak starts at 1 — a missed day resets the count, never faked.
 */
export function updateStreak(
  streak: HifzProgress['streak'],
  todayStr: string,
): HifzProgress['streak'] {
  if (streak.lastActiveDate === todayStr) return streak;
  if (
    streak.lastActiveDate !== null &&
    streak.lastActiveDate === previousLocalDate(todayStr)
  ) {
    return { count: streak.count + 1, lastActiveDate: todayStr };
  }
  return { count: 1, lastActiveDate: todayStr };
}

/**
 * The streak count to DISPLAY today: 0 when the last active day was neither
 * today nor yesterday (the streak has lapsed), otherwise the stored count.
 * This is what stops a stale number from pretending the streak is alive.
 */
export function currentStreakCount(
  streak: HifzProgress['streak'],
  todayStr: string,
): number {
  if (streak.lastActiveDate === null) return 0;
  if (streak.lastActiveDate === todayStr) return streak.count;
  if (streak.lastActiveDate === previousLocalDate(todayStr)) return streak.count;
  return 0;
}

/**
 * Add practice minutes and, if the goal is now met, advance the streak.
 * Returns a NEW progress document.
 */
export function recordMinutes(
  progress: HifzProgress,
  minutes: number,
  now: Date = new Date(),
): HifzProgress {
  const todayStr = localDateString(now);
  const minutesToday =
    progress.minutesToday.date === todayStr
      ? { date: todayStr, minutes: progress.minutesToday.minutes + minutes }
      : { date: todayStr, minutes };
  const next: HifzProgress = { ...progress, minutesToday };
  if (isDailyGoalMet(next, todayStr)) {
    next.streak = updateStreak(next.streak, todayStr);
  }
  // Stage 6 (§18): the longest streak is the best the user ever reached.
  // Older saves lack the field — they start from the current streak.
  next.longestStreak = Math.max(progress.longestStreak ?? next.streak.count, next.streak.count);
  return next;
}

/** Set the daily goal (5 / 10 / 15 / 30 minutes). Returns a NEW document. */
export function setDailyGoal(
  progress: HifzProgress,
  minutes: DailyGoalMinutes,
): HifzProgress {
  return { ...progress, dailyGoalMinutes: minutes };
}

/* ------------------------------------------------------------------ */
/*  Per-type daily goals (spec §13 #7, §15.8) — memorisation, revision */
/*  and reading are SEPARATE goals, each with its own target (ayahs/    */
/*  day) and its own counter. Counts reset every local day. Auto-       */
/*  counted: coach attempts → memorisation, test questions → revision.  */
/*  Reading is logged by hand on My Progress (there is no honest way    */
/*  to auto-detect "I read this ayah" from a page view).                */
/* ------------------------------------------------------------------ */

export type GoalType = 'memorisation' | 'revision' | 'reading';

export const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  memorisation: 'Memorization',
  revision: 'Revision',
  reading: 'Reading',
};

export const GOAL_TYPE_DESCRIPTIONS: Record<GoalType, string> = {
  memorisation: 'New ayahs practised with the coach.',
  revision: 'Ayahs revised — test questions and revision-queue recitations.',
  reading: 'Ayahs read. Log them by hand on this page.',
};

export const DEFAULT_TYPE_GOAL_TARGETS: Record<GoalType, number> = {
  memorisation: 3,
  revision: 3,
  reading: 5,
};

export const TYPE_GOAL_OPTIONS = [1, 3, 5, 10, 20] as const;

export interface TypeGoalState {
  /** Target ayahs for the day. */
  target: number;
  /** Ayahs done today. */
  done: number;
  /** YYYY-MM-DD local date `done` belongs to. */
  date: string;
}

export type TypeGoals = Record<GoalType, TypeGoalState>;

export function defaultTypeGoals(now: Date = new Date()): TypeGoals {
  const date = localDateString(now);
  return {
    memorisation: { target: DEFAULT_TYPE_GOAL_TARGETS.memorisation, done: 0, date },
    revision: { target: DEFAULT_TYPE_GOAL_TARGETS.revision, done: 0, date },
    reading: { target: DEFAULT_TYPE_GOAL_TARGETS.reading, done: 0, date },
  };
}

/** The stored goals, with today's counts (0 when the stored date is not today). */
export function getTypeGoals(progress: HifzProgress, now: Date = new Date()): TypeGoals {
  const today = localDateString(now);
  const stored = progress.typeGoals ?? defaultTypeGoals(now);
  const out = {} as TypeGoals;
  (Object.keys(DEFAULT_TYPE_GOAL_TARGETS) as GoalType[]).forEach((t) => {
    const g = stored[t] ?? defaultTypeGoals(now)[t];
    out[t] = g.date === today ? g : { ...g, done: 0, date: today };
  });
  return out;
}

/** Add `count` ayahs to one type's today counter. Returns a NEW document.
 *  The counter is CAPPED at the target: a 3-a-day goal stops at 3/3, never
 *  6/3 — extra taps beyond the target record nothing (the caller reports
 *  how many were actually added). Applies to every writer (coach, test,
 *  Add Session, +1/+5): the counter is "progress toward today's goal",
 *  and progress past the goal is not a thing. */
export function recordTypeActivity(
  progress: HifzProgress,
  type: GoalType,
  count: number = 1,
  now: Date = new Date(),
): HifzProgress {
  const goals = getTypeGoals(progress, now);
  const g = goals[type];
  const done = g.target > 0 ? Math.min(g.target, g.done + count) : g.done + count;
  return {
    ...progress,
    typeGoals: { ...goals, [type]: { ...g, done } },
  };
}

/**
 * Log hand-practised ayahs from the My Progress +1/+5 buttons into the
 * SAME stores the coach and Add Session feed — the per-type today counter
 * (capped at the target) and the per-day hand-logged count, which the
 * shared derivations (ayahsPractisedOn -> daily-goal/streak, activityByDate
 * -> week dots / heatmap / week+month totals) count as real practice.
 * Returns a NEW document. The caller runs recordMinutes(next, 0) after
 * this so the streak check re-runs on the ayah rule with no minutes
 * invented. Deliberately records NO per-ayah status: a tap names no
 * ayah, so it can never mark one 'learning' or 'memorised'.
 */
export function recordHandLoggedAyahs(
  progress: HifzProgress,
  type: GoalType,
  count: number = 1,
  now: Date = new Date(),
): HifzProgress {
  const today = localDateString(now);
  const before = getTypeGoals(progress, now)[type];
  const allowed =
    before.target > 0 ? Math.max(0, Math.min(count, before.target - before.done)) : count;
  if (allowed <= 0) return progress;
  const withCounter = recordTypeActivity(progress, type, allowed, now);
  const handLogged = { ...(withCounter.handLoggedAyahs ?? {}) };
  handLogged[today] = (handLogged[today] ?? 0) + allowed;
  return { ...withCounter, handLoggedAyahs: handLogged };
}

/** Set one type's daily target (ayahs). Returns a NEW document. */
export function setTypeGoalTarget(
  progress: HifzProgress,
  type: GoalType,
  target: number,
  now: Date = new Date(),
): HifzProgress {
  const goals = getTypeGoals(progress, now);
  return {
    ...progress,
    typeGoals: { ...goals, [type]: { ...goals[type], target } },
  };
}

/* ------------------------------------------------------------------ */
/*  Mistake log (pure add)                                              */
/* ------------------------------------------------------------------ */

/**
 * Add a mistake. A repeat of the same word in the same ayah on the same day
 * bumps `attempts` instead of duplicating the row. Never invents `heard`:
 * pass it only when the engine returned a heard word.
 */
export function addMistake(
  mistakes: MistakeEntry[],
  entry: Omit<MistakeEntry, 'attempts'>,
  now: Date = new Date(),
): MistakeEntry[] {
  const day = localDateString(now);
  const idx = mistakes.findIndex(
    (m) =>
      m.surah === entry.surah &&
      m.ayah === entry.ayah &&
      m.word === entry.word &&
      typeof m.date === 'string' &&
      localDayOfIso(m.date) === day,
  );
  let next: MistakeEntry[];
  if (idx >= 0) {
    // Repeat of the same word in the same ayah on the same day: bump
    // attempts — and carry the new entry's word position forward when
    // it carries one. The old branch never updated wordIndex, so a
    // stale (token-numbered) value survived every later correct
    // (spoken) log for the same word (word-numbering fix, 2026-11-30).
    next = mistakes.map((m, i) =>
      i === idx
        ? {
            ...m,
            attempts: m.attempts + 1,
            date: entry.date,
            ...(entry.heard ? { heard: entry.heard } : {}),
            ...(typeof entry.wordIndex === 'number' ? { wordIndex: entry.wordIndex } : {}),
            ...(entry.type ? { type: entry.type } : {}),
            ...(entry.source ? { source: entry.source } : {}),
          }
        : m,
    );
  } else {
    next = [...mistakes, { ...entry, attempts: 1 }];
  }
  return next;
}

/* ------------------------------------------------------------------ */
/*  Export / import                                                    */
/* ------------------------------------------------------------------ */

export interface HifzExport {
  kind: 'hifz-export';
  exportedAt: string;
  progress: HifzProgress;
  mistakes: MistakeEntry[];
  settings: HifzSettings;
  /** Stage 5 (§6): bookmarks (ayah + Mushaf page, with notes). Optional so
   *  older exports still import. */
  bookmarks?: import('./lib/bookmarks').BookmarkEntry[];
  /** Stage 5 (§6): group challenges, where present. Optional, same reason. */
  challenges?: import('./lib/challenges').GroupChallenge[];
  /** P0 backup completeness (2026-12-15): goals + reader position.
   *  Optional so older exports still import. Recordings (audio blobs
   *  in IndexedDB) are NOT in the JSON backup — stated, not faked. */
  goals?: unknown[];
  readerPosition?: Record<string, unknown> | null;
  /** v1.17 backup completeness: every other personal on-device key
   * (sessions, coach/test history, SSM, khatm, practice tools, family/
   * league rosters, reminders, reader prefs…) as raw localStorage
   * strings, allowlisted by BACKUP_LOCAL_KEYS. Auth session, ad
   * consent/mode, mic device/denied flags and sync timestamps are
   * NEVER exported. Recordings (IndexedDB blobs) still not in JSON. */
  localData?: Record<string, string>;
}

/** Personal keys carried in a backup beyond the typed fields above. */
export const BACKUP_LOCAL_KEYS = [
  'ili_sessions_v1', 'ili_coach_sessions_v1', 'ili_hifz_test_sessions_v1',
  'ili_hifz_test_in_progress_v1', 'ili_test_ranges_v1', 'ili_hifz_best_test_v1',
  'ili_test_settings_v1', 'ili_ssm_v1', 'ili_khatm_plan_v1',
  'ili_ramadan_khatm_v1', 'ili_word_meanings_v1', 'ili_family_roster_v1',
  'ili_league_members_v1', 'ili_practice_reminder_v1', 'ili_reminders_fired_v1',
  'ili_practice_name', 'ili_memorize_practice_v1', 'ili_last_read_v1',
  'ili_mushaf_reader_pos_v1', 'ili_hifz_mode_v1', 'ili_hifz_listen_pos_v1',
  'ili_hifz_listen_v1', 'ili_hifz_recent_surahs_v1', 'ili_hifz_recent_searches_v1',
  'ili_recent_searches_v1', 'ili_hifz_tafsir_v1', 'ili_reader_layout_v1', 'ili_reader_page_flow_v1',
  'ili_reader_mushaf_zoom_v1', 'ili_reader_text_size_v1',
  'ili_mushaf_show_translit_v1', 'ili_mushaf_tap_trans_v1',
  'ili_mushaf_pack_wifi_only_v1', 'ili_audio_packs_v1', 'ili_onboarded_v1',
  'ili_opening_seen', 'ili_reader_word_tip_seen_v1', 'hifz_script_v1',
  'ili_city', 'ili_prayer_coords', 'ili_prayer_method',
  // v1.34 private learning profile: weak book, FSRS book, prefs.
  'ili_coach31_v1', 'ili_fsrs_v1', 'ili_learning_profile_v1',
  // v1.35 backup completeness: recognition reports (new + legacy),
  // planner prefs + saved plan, display prefs, tafsir study notes,
  // profile slot, download-over preference, goals document (the
  // typed `goals` field also carries them; the raw key keeps the
  // goals screen's own store in step on restore).
  'ili_ai_feedback_v1', 'ili33_disputes', 'ili_planner_v1',
  'ili_saved_plan', 'ili_display_v1', 'ili_tafsir_study_v1',
  'ili_profile_slot', 'ili_download_over_v1', 'ili_goals_v1', 'ili_lessons_v1',
] as const;
const BACKUP_LOCAL_KEY_SET = new Set<string>(BACKUP_LOCAL_KEYS);

/** Collect allowlisted personal keys from a Storage-like object. Pure. */
export function collectBackupLocalData(
  storage: { getItem(k: string): string | null } | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!storage) return out;
  for (const k of BACKUP_LOCAL_KEYS) {
    try { const v = storage.getItem(k); if (typeof v === 'string') out[k] = v; } catch { /* skip */ }
  }
  return out;
}

/** Sanitise an imported localData map: allowlisted keys, string values
 * only, size-capped. Anything else (auth, ads, junk) is dropped. Pure. */
export function sanitiseBackupLocalData(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (BACKUP_LOCAL_KEY_SET.has(k) && typeof v === 'string' && v.length <= 5_000_000) out[k] = v;
  }
  return out;
}

/**
 * Write sanitised localData back; returns keys actually written.
 *
 * REPLACE semantics (v1.35): restoring a backup replaces the
 * allowlisted personal keys wholesale — a key absent from the backup
 * (including an empty/older backup with no localData at all) is
 * REMOVED from this device, never silently merged with whatever was
 * here. Callers must confirm with the user first
 * (backup.replaceConfirm). Non-allowlisted keys (auth session, ad
 * consent, mic device flags, model caches) are never touched.
 * A storage without removeItem can only write (merge) — the real
 * localStorage always has it.
 */
export function applyBackupLocalData(
  data: Record<string, string>,
  storage: {
    setItem(k: string, v: string): void;
    removeItem?: (k: string) => void;
  } | null | undefined,
): string[] {
  const written: string[] = [];
  if (!storage) return written;
  const clean = sanitiseBackupLocalData(data);
  for (const k of BACKUP_LOCAL_KEYS) {
    if (!(k in clean)) {
      try { storage.removeItem?.(k); } catch { /* keep going */ }
    }
  }
  for (const [k, v] of Object.entries(clean)) {
    try { storage.setItem(k, v); written.push(k); } catch { /* quota: keep going */ }
  }
  return written;
}

export function exportProgress(
  progress: HifzProgress,
  mistakes: MistakeEntry[],
  settings: HifzSettings,
  extras?: {
    bookmarks?: import('./lib/bookmarks').BookmarkEntry[];
    challenges?: import('./lib/challenges').GroupChallenge[];
    goals?: unknown[];
    readerPosition?: Record<string, unknown> | null;
    localData?: Record<string, string>;
  },
): string {
  const doc: HifzExport = {
    kind: 'hifz-export',
    exportedAt: new Date().toISOString(),
    progress,
    mistakes,
    settings,
    ...(extras?.bookmarks ? { bookmarks: extras.bookmarks } : {}),
    ...(extras?.challenges ? { challenges: extras.challenges } : {}),
    ...(extras?.goals ? { goals: extras.goals } : {}),
    ...(extras?.readerPosition ? { readerPosition: extras.readerPosition } : {}),
    ...(extras?.localData && Object.keys(extras.localData).length
      ? { localData: sanitiseBackupLocalData(extras.localData) } : {}),
  };
  return JSON.stringify(doc, null, 2);
}

export type ImportResult =
  | {
      ok: true;
      progress: HifzProgress;
      mistakes: MistakeEntry[];
      settings: HifzSettings;
      bookmarks: import('./lib/bookmarks').BookmarkEntry[];
      challenges: import('./lib/challenges').GroupChallenge[];
      goals: unknown[];
      readerPosition: Record<string, unknown> | null;
      localData: Record<string, string>;
    }
  | { ok: false; error: string };

/** Validate an imported JSON string. Rejects anything that is not a v1 export. */
export function importProgress(json: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: 'import.notJson' };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: 'import.noExport' };
  }
  const doc = parsed as Record<string, unknown>;
  if (doc.kind !== 'hifz-export' && doc.kind !== 'iloveislam-hifz-export') {
    return { ok: false, error: 'import.notHifz' };
  }
  if (!isValidProgress(doc.progress)) {
    return {
      ok: false,
      error: 'import.badVersion',
    };
  }
  const mistakes = Array.isArray(doc.mistakes) ? (doc.mistakes as MistakeEntry[]).filter(isValidMistakeEntry) : [];
  const settings =
    typeof doc.settings === 'object' && doc.settings !== null
      ? (doc.settings as HifzSettings)
      : createDefaultSettings();
  // Stage 5 (§6): bookmarks + challenges ride along when present. They are
  // validated loosely (normaliseBookmarks drops junk rows) and default to
  // empty on older exports — an export without them still imports cleanly.
  // The challenge rows are checked only for the fields the challenges page
  // needs; a malformed row is dropped rather than failing the whole import.
  const bookmarks = normaliseBookmarksLocal(doc.bookmarks);
  const challenges = Array.isArray(doc.challenges)
    ? (doc.challenges as unknown[]).filter(
        (c): c is import('./lib/challenges').GroupChallenge =>
          typeof c === 'object' &&
          c !== null &&
          typeof (c as Record<string, unknown>).id === 'string' &&
          typeof (c as Record<string, unknown>).code === 'string' &&
          typeof (c as Record<string, unknown>).surahId === 'number',
      )
    : [];
  const goals = Array.isArray(doc.goals)
    ? (doc.goals as unknown[]).filter(
        (g) => typeof g === 'object' && g !== null && typeof (g as Record<string, unknown>).id === 'string',
      )
    : [];
  const readerPosition =
    typeof doc.readerPosition === 'object' && doc.readerPosition !== null &&
    typeof (doc.readerPosition as Record<string, unknown>).page === 'number'
      ? (doc.readerPosition as Record<string, unknown>)
      : null;
  return { ok: true, progress: doc.progress, mistakes, settings, bookmarks, challenges, goals, readerPosition, localData: sanitiseBackupLocalData(doc.localData) };
}

/**
 * Local bookmark normaliser for import (progress.ts must stay free of
 * browser APIs; lib/bookmarks.ts owns the storage key, this owns the
 * shape check used at import time).
 */
function normaliseBookmarksLocal(
  value: unknown,
): import('./lib/bookmarks').BookmarkEntry[] {
  if (!Array.isArray(value)) return [];
  const out: import('./lib/bookmarks').BookmarkEntry[] = [];
  for (const row of value as Record<string, unknown>[]) {
    if (typeof row !== 'object' || row === null) continue;
    if (row.kind === 'page') {
      const page = Number(row.page);
      if (Number.isInteger(page) && page >= 1 && page <= 847) {
        const EDITION_PAGES: Record<string, number> = {
          'madani-1405': 604, 'madani-1421': 604, 'madani-1441': 604,
          indopak: 610, 'indopak-13': 847, 'indopak-16': 548,
        };
        const ed = typeof row.edition === 'string' && (EDITION_PAGES[row.edition] ?? 0) >= page
          ? row.edition : undefined;
        out.push({
          kind: 'page',
          page,
          ...(ed ? { edition: ed } : {}),
          ...(typeof row.note === 'string' && row.note ? { note: row.note } : {}),
          addedAt: Number(row.addedAt ?? row.timestamp ?? Date.now()) || Date.now(),
        });
      }
      continue;
    }
    const surahNumber = Number(row.surahNumber ?? row.surah);
    const verseNumber = Number(row.verseNumber ?? row.ayah);
    if (
      Number.isInteger(surahNumber) &&
      surahNumber >= 1 &&
      surahNumber <= 114 &&
      Number.isInteger(verseNumber) &&
      verseNumber >= 1
    ) {
      out.push({
        kind: 'ayah',
        surahNumber,
        verseNumber,
        ...(typeof row.surahName === 'string' && row.surahName ? { surahName: row.surahName } : {}),
        ...(typeof row.note === 'string' && row.note ? { note: row.note } : {}),
        addedAt: Number(row.addedAt ?? row.timestamp ?? Date.now()) || Date.now(),
      });
    }
  }
  return out;
}

/** Trigger a .json download of the export (client only; no-op on the server). */
export function downloadProgressJson(filename: string, json: string): boolean {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    return true;
  } catch {
    storageNotice = 'storage.downloadFail';
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  Analytics — heatmap, surah strength, revision queue, test pool     */
/*  (spec §13/§15 — Tarteel parity + beyond. All pure, all derived    */
/*  from the existing ayah records; no new data is collected.)        */
/* ------------------------------------------------------------------ */

/** Days since `dateStr` (YYYY-MM-DD local) until `now`, in whole days. */
export function daysSince(dateStr: string, now: Date = new Date()): number {
  const today = localDateString(now);
  const t1 = Date.parse(`${dateStr}T00:00:00`);
  const t2 = Date.parse(`${today}T00:00:00`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 0;
  return Math.max(0, Math.round((t2 - t1) / 86400000));
}

/**
 * Practice activity by local date: how many ayahs were last practised on
 * each date. Built only from the ayah records' lastPractised stamps, so it
 * works on progress saved before this feature existed. A day counts once
 * per ayah practised that day; it is a lower bound on real activity, never
 * an invented count.
 */
export function activityByDate(progress: HifzProgress): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of Object.values(progress.ayahs)) {
    if (!a.lastPractised) continue;
    const day = localDayOfIso(a.lastPractised);
    out[day] = (out[day] ?? 0) + 1;
  }
  // Hand-logged (+1/+5) ayahs count as activity on their day too, so the
  // week dots, heatmap and week/month totals see them (see handLoggedAyahs).
  for (const [day, count] of Object.entries(progress.handLoggedAyahs ?? {})) {
    out[day] = (out[day] ?? 0) + count;
  }
  return out;
}

/** Distinct local dates on which any ayah was practised, newest first. */
export function practiceDates(progress: HifzProgress): string[] {
  return Object.keys(activityByDate(progress)).sort().reverse();
}

/** Monday (00:00 local) of the week containing `now`. */
export function weekStart(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return localDateString(d);
}

/** Distinct practice days in the current Monday–Sunday week. */
export function weekPracticeDays(progress: HifzProgress, now: Date = new Date()): number {
  const start = weekStart(now);
  const end = localDateString(now);
  return practiceDates(progress).filter((d) => d >= start && d <= end).length;
}

export interface SurahStrength {
  surah: number;
  slug: string;
  name: string;
  ayahCount: number;
  memorised: number;
  learning: number;
  practised: number;
  /** 0–100: memorised counts fully, learning counts half. */
  strengthPct: number;
}

/**
 * Per-surah strength for every surah with any practice. Strength is
 * the share of the surah's ayahs memorised (full weight) or learning (half
 * weight) — a surah you have never touched scores nothing and is omitted.
 */
export function surahStrength(
  progress: HifzProgress,
  surahs: { id: number; slug: string; name: string; ayahCount: number }[],
): SurahStrength[] {
  const out: SurahStrength[] = [];
  for (const s of surahs) {
    let memorised = 0;
    let learning = 0;
    for (const [key, a] of Object.entries(progress.ayahs)) {
      const [ks, ka] = key.split(':').map(Number);
      // A corrupt/imported key outside the surah must never inflate
      // memorised counts or completion (v1.24 Phase 2).
      if (ks !== s.id || !(ka >= 1 && ka <= s.ayahCount)) continue;
      if (a.status === 'memorised') memorised += 1;
      else if (a.status === 'learning') learning += 1;
    }
    if (memorised === 0 && learning === 0) continue;
    out.push({
      surah: s.id,
      slug: s.slug,
      name: s.name,
      ayahCount: s.ayahCount,
      memorised,
      learning,
      practised: memorised + learning,
      strengthPct: Math.min(
        100,
        Math.round(((memorised + 0.5 * learning) / s.ayahCount) * 100),
      ),
    });
  }
  return out.sort((a, b) => b.strengthPct - a.strengthPct);
}

export interface RevisionItem {
  surah: number;
  ayah: number;
  status: AyahStatus;
  daysSincePractised: number;
}

/**
 * Spaced-revision queue: ayahs whose memory is due a review. A 'learning'
 * ayah is due after 2 days without practice; a 'memorised' ayah after 7
 * days. Oldest first — the weakest memory is the most urgent. This is the
 * revision scheduling Tarteel's Smart Goals do; ours is performance-driven,
 * not calendar-fixed.
 */
export function revisionDue(
  progress: HifzProgress,
  now: Date = new Date(),
  limit: number = 20,
): RevisionItem[] {
  const items: RevisionItem[] = [];
  for (const [key, a] of Object.entries(progress.ayahs)) {
    if (!a.lastPractised) continue;
    const days = daysSince(localDayOfIso(a.lastPractised), now);
    const dueAfter = a.status === 'memorised' ? 7 : 2;
    if (a.status === 'new') continue;
    if (days < dueAfter) continue;
    const [s, ay] = key.split(':').map(Number);
    items.push({ surah: s, ayah: ay, status: a.status, daysSincePractised: days });
  }
  items.sort((x, y) => y.daysSincePractised - x.daysSincePractised);
  return items.slice(0, limit);
}

export interface PeekedItem {
  surah: number;
  ayah: number;
  /** ISO date-time of the last peek. */
  peekedAt: string;
  /** Total peeks on this ayah. */
  peekCount: number;
  /** Days since the peek (0 = today). */
  daysSincePeek: number;
}

/**
 * Stage 5 (§9): ayahs the user needed help with — peeked at (revealed a
 * hidden word or ayah) and not yet recited clean once since. These jump
 * the revision queue AHEAD of the time-based due list: needing help is a
 * stronger signal than merely not practising for a while. Most recent
 * peek first. A peek older than 14 days without a clean recitation still
 * lists (memory does not heal by itself), it just sorts after fresher ones.
 */
export function peekedDue(
  progress: HifzProgress,
  now: Date = new Date(),
  limit: number = 20,
): PeekedItem[] {
  const items: PeekedItem[] = [];
  for (const [key, a] of Object.entries(progress.ayahs)) {
    if (!a.lastPeekAt) continue;
    const [s, ay] = key.split(':').map(Number);
    items.push({
      surah: s,
      ayah: ay,
      peekedAt: a.lastPeekAt,
      peekCount: a.peekCount ?? 1,
      daysSincePeek: daysSince(localDayOfIso(a.lastPeekAt), now),
    });
  }
  items.sort((x, y) => y.peekedAt.localeCompare(x.peekedAt));
  return items.slice(0, limit);
}

/** Plain-English label for a mistake type (§11 review screen). */
export function mistakeTypeLabel(type: MistakeType | undefined): string {
  switch (type) {
    case 'incorrect':
      return 'Said differently';
    case 'extra':
      return 'Extra word';
    case 'repeated':
      return 'Repeated';
    case 'sequence':
      return 'Out of order';
    case 'skipped':
      return 'Passage skipped';
    case 'missed':
    default:
      return 'Missed';
  }
}

/**
 * Stage 5 (§11): mark every UNC corrected mistake on one ayah as corrected,
 * when the user recites that ayah clean. History is kept — corrected rows
 * stay in the log, flagged, and stop counting as weak spots.
 */
export function markMistakesCorrected(
  mistakes: MistakeEntry[],
  surah: number,
  ayah: number,
  now: Date = new Date(),
): MistakeEntry[] {
  const at = now.toISOString();
  let changed = false;
  const next = mistakes.map((m) => {
    if (m.surah === surah && m.ayah === ayah && !m.corrected) {
      changed = true;
      return { ...m, corrected: true, correctedAt: at };
    }
    return m;
  });
  return changed ? next : mistakes;
}

/**
 * Mark every UNCORRECTED mistake on one WORD corrected, wherever it was
 * missed (any ayah). Pairs with mistakesByWord, which now groups by
 * word: a word-level row corrects the whole word, not one ayah of it.
 * History is kept — corrected rows stay in the log, flagged, and stop
 * counting as weak spots. Pure; the caller saves the result.
 */
export function markWordMistakesCorrectedByWord(
  mistakes: MistakeEntry[],
  word: string,
  now: Date = new Date(),
): MistakeEntry[] {
  const at = now.toISOString();
  let changed = false;
  const next = mistakes.map((m) => {
    if (m.word === word && !m.corrected) {
      changed = true;
      return { ...m, corrected: true, correctedAt: at };
    }
    return m;
  });
  return changed ? next : mistakes;
}

/* ------------------------------------------------------------------ */
/*  Stage 6 (§18) — dashboard totals + summaries. All pure, all      */
/*  derived from the stored ayah records and mistake log; nothing is  */
/*  invented. A metric with no data returns an empty result, and the  */
/*  dashboard shows an honest empty state for it.                    */
/* ------------------------------------------------------------------ */

/** Surahs where every ayah is memorised (a completed surah). */
export function completedSurahs(
  progress: HifzProgress,
  surahs: { id: number; slug: string; name: string; ayahCount: number }[],
): { id: number; slug: string; name: string; ayahCount: number }[] {
  const out: { id: number; slug: string; name: string; ayahCount: number }[] = [];
  for (const s of surahs) {
    let memorised = 0;
    for (const [key, a] of Object.entries(progress.ayahs)) {
      const [ks, ka] = key.split(':').map(Number);
      if (ks !== s.id || !(ka >= 1 && ka <= s.ayahCount)) continue;
      if (a.status === 'memorised') memorised += 1;
    }
    if (memorised > 0 && memorised === s.ayahCount) out.push(s);
  }
  return out;
}

/** Juz numbers where every ayah in the juz is memorised. */
export function completedJuz(progress: HifzProgress): number[] {
  const done: number[] = [];
  for (const j of JUZ_PAGES) {
    let total = 0;
    let memorised = 0;
    for (const seg of j.segments) {
      for (let a = seg.fromAyah; a <= seg.toAyah; a++) {
        total += 1;
        if (progress.ayahs[ayahKey(seg.surahId, a)]?.status === 'memorised') memorised += 1;
      }
    }
    if (total > 0 && memorised === total) done.push(j.n);
  }
  return done;
}

export interface WeekMonthActivity {
  weekAyahs: number;
  weekDays: number;
  monthAyahs: number;
  monthDays: number;
}

/** Ayahs practised + distinct practice days, this week (Mon–Sun) and this month. */
export function activitySummary(progress: HifzProgress, now: Date = new Date()): WeekMonthActivity {
  const activity = activityByDate(progress);
  const weekStartStr = weekStart(now);
  const today = localDateString(now);
  const monthPrefix = today.slice(0, 7);
  let weekAyahs = 0;
  let weekDays = 0;
  let monthAyahs = 0;
  let monthDays = 0;
  for (const [day, count] of Object.entries(activity)) {
    if (day >= weekStartStr && day <= today) {
      weekAyahs += count;
      weekDays += 1;
    }
    if (day.startsWith(monthPrefix)) {
      monthAyahs += count;
      monthDays += 1;
    }
  }
  return { weekAyahs, weekDays, monthAyahs, monthDays };
}

export interface StrongestSurahWeek {
  surah: number;
  slug: string;
  name: string;
  ayahsPractised: number;
}

/**
 * The surah the user practised most in the last 7 days (by distinct ayahs
 * whose lastPractised falls in the window). Null when nothing was
 * practised this week — the dashboard says so instead of inventing one.
 */
export function strongestSurahThisWeek(
  progress: HifzProgress,
  surahs: { id: number; slug: string; name: string; ayahCount: number }[],
  now: Date = new Date(),
): StrongestSurahWeek | null {
  const today = localDateString(now);
  const weekAgo = localDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
  const counts = new Map<number, number>();
  for (const [key, a] of Object.entries(progress.ayahs)) {
    if (!a.lastPractised) continue;
    const day = localDayOfIso(a.lastPractised);
    if (day < weekAgo || day > today) continue;
    const s = Number(key.split(':')[0]);
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let best: { id: number; n: number } | null = null;
  for (const [id, n] of counts) {
    if (!best || n > best.n) best = { id, n };
  }
  if (!best) return null;
  const surah = surahs.find((s) => s.id === best.id);
  if (!surah) return null;
  return { surah: surah.id, slug: surah.slug, name: surah.name, ayahsPractised: best.n };
}

export interface DifficultAyah {
  surah: number;
  ayah: number;
  /** Total mistake attempts on this ayah (uncorrected mistakes only). */
  attempts: number;
  /** Distinct words missed on this ayah. */
  words: number;
  /** ISO date-time of the most recent mistake on this ayah. */
  lastMistake: string;
}

/**
 * Ayahs ranked by how often they were missed (uncorrected mistakes only —
 * corrected ones are history, not difficulty). Distinct from the per-word
 * weak spots: this is per ayah, for "these ayahs need more revision".
 */
export function difficultAyahs(mistakes: MistakeEntry[], limit: number = 5): DifficultAyah[] {
  const byAyah = new Map<string, { surah: number; ayah: number; attempts: number; words: Set<string>; lastMistake: string }>();
  for (const m of mistakes) {
    if (m.corrected) continue;
    const k = `${m.surah}:${m.ayah}`;
    const prev = byAyah.get(k);
    if (prev) {
      prev.attempts += m.attempts;
      prev.words.add(m.word);
      if (m.date > prev.lastMistake) prev.lastMistake = m.date;
    } else {
      byAyah.set(k, {
        surah: m.surah,
        ayah: m.ayah,
        attempts: m.attempts,
        words: new Set([m.word]),
        lastMistake: m.date,
      });
    }
  }
  return [...byAyah.values()]
    .sort((a, b) => b.attempts - a.attempts || (b.lastMistake ?? '').localeCompare(a.lastMistake ?? ''))
    .slice(0, limit)
    .map((x) => ({ surah: x.surah, ayah: x.ayah, attempts: x.attempts, words: x.words.size, lastMistake: x.lastMistake }));
}

/* ------------------------------------------------------------------ */
/*  Mistakes overview (2026-11-26): pure aggregations for the        */
/*  dedicated /hifz/mistakes screen. All derived ONLY from the stored */
/*  mistake log — summed `attempts`, never estimated. The               */
/*  `uncorrectedOnly` option filters the entries BEFORE aggregating,  */
/*  so the overview's "Uncorrected only" filter shows only mistakes   */
/*  still to fix, with corrected ones excluded from every count.      */
/* ------------------------------------------------------------------ */

export interface MistakeWordLocation {
  surah: number;
  ayah: number;
  /** Summed attempts on this ayah. */
  attempts: number;
  /** ISO date-time of the most recent mistake on this ayah. */
  lastMistake: string;
  /** First heard value seen on THIS ayah only, when the engine
   *  returned one — never borrowed from another ayah. */
  heard?: string;
  /** 0-based spoken word position, from the most recent entry on
   *  this ayah that carries one. Older entries lack it. */
  wordIndex?: number;
}

export interface MistakesWordGroup {
  /** Representative location: the surah/ayah where this word was missed
   *  most (most attempts, then most recent). One word can be missed in
   *  several ayahs — the group sums them all, and the practise link goes
   *  to the worst ayah. */
  surah: number;
  ayah: number;
  /** Expected word as stored (Uthmani, as rendered). */
  word: string;
  /** First heard value seen on the REPRESENTATIVE ayah only, when the
   *  engine returned one. Scoped this way so a ranked row never shows
   *  a `heard` from a different ayah than its location. */
  heard?: string;
  /** Summed attempts across the group's entries (all ayahs). */
  attempts: number;
  /** Summed attempts on entries not yet corrected. */
  uncorrectedAttempts: number;
  /** True when every entry in the group is corrected. */
  corrected: boolean;
  /** ISO date-time of the most recent mistake in the group. */
  lastMistake: string;
  /** ISO date-time the group was last corrected, when corrected. */
  correctedAt?: string;
  /** Distinct ayahs this word was missed in. */
  ayahs: number;
  /** Every ayah this word was missed in, most attempts first. */
  locations: MistakeWordLocation[];
  /** Dominant mistake type in the group: most attempts, tie broken by
   *  most recent. Older entries without a type read as 'missed'. */
  type: MistakeType;
  /** 0-based spoken word position at the representative location,
   *  when known. Older entries lack it. */
  wordIndex?: number;
}

/**
 * Most-missed words, ranked by UNCORRECTED attempts (most first) —
 * a fully-corrected word sinks to the bottom of the All list (still
 * visible, with its corrected badge) instead of topping it. One
 * group per WORD — a word missed in two ayahs is one row with its
 * attempts summed, so the true most-missed word tops the list. A
 * word missed once still ranks — unlike the 2+ frequent-marking
 * threshold, the overview shows the whole picture.
 */
export function mistakesByWord(
  mistakes: MistakeEntry[],
  opts?: { uncorrectedOnly?: boolean; limit?: number },
): MistakesWordGroup[] {
  const byWord = new Map<string, MistakesWordGroup>();
  // Attempts per word-per-ayah, to pick the representative location.
  const locAttempts = new Map<string, Map<string, MistakeWordLocation & { wordIndexDate?: string }>>();
  // Attempts per word-per-type, to pick the dominant type.
  const typeAttempts = new Map<string, Map<MistakeType, { attempts: number; last: string }>>();
  for (const m of mistakes) {
    if (opts?.uncorrectedOnly && m.corrected) continue;
    const prev = byWord.get(m.word);
    if (prev) {
      prev.attempts += m.attempts;
      if (!m.corrected) prev.uncorrectedAttempts += m.attempts;
      prev.corrected = prev.corrected && !!m.corrected;
      if (m.date > prev.lastMistake) prev.lastMistake = m.date;
      if (m.correctedAt && (!prev.correctedAt || m.correctedAt > prev.correctedAt)) prev.correctedAt = m.correctedAt;
    } else {
      byWord.set(m.word, {
        surah: m.surah,
        ayah: m.ayah,
        word: m.word,
        attempts: m.attempts,
        uncorrectedAttempts: m.corrected ? 0 : m.attempts,
        corrected: !!m.corrected,
        lastMistake: m.date,
        ...(m.correctedAt ? { correctedAt: m.correctedAt } : {}),
        ayahs: 1,
        locations: [],
        type: m.type ?? 'missed',
      });
    }
    const locs = locAttempts.get(m.word) ?? new Map();
    locAttempts.set(m.word, locs);
    const lk = `${m.surah}:${m.ayah}`;
    const loc = locs.get(lk);
    if (loc) {
      loc.attempts += m.attempts;
      if (m.date > loc.lastMistake) loc.lastMistake = m.date;
      if (!loc.heard && m.heard) loc.heard = m.heard;
      if (typeof m.wordIndex === 'number' && (!loc.wordIndexDate || m.date >= loc.wordIndexDate)) {
        loc.wordIndex = m.wordIndex;
        loc.wordIndexDate = m.date;
      }
    } else {
      locs.set(lk, {
        surah: m.surah,
        ayah: m.ayah,
        attempts: m.attempts,
        lastMistake: m.date,
        ...(m.heard ? { heard: m.heard } : {}),
        ...(typeof m.wordIndex === 'number' ? { wordIndex: m.wordIndex, wordIndexDate: m.date } : {}),
      });
    }
    const types = typeAttempts.get(m.word) ?? new Map();
    typeAttempts.set(m.word, types);
    const tk = m.type ?? 'missed';
    const ts = types.get(tk);
    if (ts) {
      ts.attempts += m.attempts;
      if (m.date > ts.last) ts.last = m.date;
    } else {
      types.set(tk, { attempts: m.attempts, last: m.date });
    }
  }
  for (const [word, group] of byWord) {
    const locs = locAttempts.get(word);
    if (locs) {
      group.ayahs = locs.size;
      group.locations = [...locs.values()]
        .map(({ wordIndexDate: _d, ...loc }) => loc)
        .sort((a, b) => b.attempts - a.attempts || (b.lastMistake ?? '').localeCompare(a.lastMistake ?? ''));
      // Representative location: most attempts, then most recent.
      const best = group.locations[0] ?? null;
      if (best) {
        group.surah = best.surah;
        group.ayah = best.ayah;
        if (best.heard) group.heard = best.heard;
        if (typeof best.wordIndex === 'number') group.wordIndex = best.wordIndex;
      }
    }
    // Dominant type: most attempts, tie broken by most recent.
    const types = typeAttempts.get(word);
    if (types) {
      let bestType: MistakeType = 'missed';
      let bestStat: { attempts: number; last: string } | null = null;
      for (const [tk, stat] of types) {
        if (!bestStat || stat.attempts > bestStat.attempts || (stat.attempts === bestStat.attempts && stat.last > bestStat.last)) {
          bestStat = stat;
          bestType = tk;
        }
      }
      group.type = bestType;
    }
  }
  return [...byWord.values()]
    .sort(
      (a, b) =>
        b.uncorrectedAttempts - a.uncorrectedAttempts ||
        (b.lastMistake ?? '').localeCompare(a.lastMistake ?? ''),
    )
    .slice(0, opts?.limit ?? 10);
}

export interface MistakesSurahCount {
  surah: number;
  /** Summed attempts on this surah. */
  attempts: number;
  /** Distinct words missed on this surah. */
  words: number;
  /** Distinct ayahs with a mistake on this surah. */
  ayahs: number;
}

/** Mistake counts by surah, most first. */
export function mistakesBySurah(
  mistakes: MistakeEntry[],
  opts?: { uncorrectedOnly?: boolean },
): MistakesSurahCount[] {
  const bySurah = new Map<number, { attempts: number; words: Set<string>; ayahs: Set<number> }>();
  for (const m of mistakes) {
    if (opts?.uncorrectedOnly && m.corrected) continue;
    const prev = bySurah.get(m.surah);
    if (prev) {
      prev.attempts += m.attempts;
      prev.words.add(m.word);
      prev.ayahs.add(m.ayah);
    } else {
      bySurah.set(m.surah, {
        attempts: m.attempts,
        words: new Set([m.word]),
        ayahs: new Set([m.ayah]),
      });
    }
  }
  return [...bySurah.entries()]
    .map(([surah, v]) => ({ surah, attempts: v.attempts, words: v.words.size, ayahs: v.ayahs.size }))
    .sort((a, b) => b.attempts - a.attempts);
}

export interface MistakeDayPoint {
  /** YYYY-MM-DD local date. */
  date: string;
  /** Short label, e.g. "12 Nov". */
  label: string;
  /** Summed mistake attempts that day (0 = a clean day). */
  count: number;
}

/**
 * Mistakes per day over the last `days` days (oldest first). Every day
 * in the window is present — days with no mistakes are 0, never omitted
 * or filled with an estimate. The window is anchored on local today.
 */
export function mistakesPerDay(
  mistakes: MistakeEntry[],
  days: number = 30,
  opts?: { uncorrectedOnly?: boolean },
  now: Date = new Date(),
): MistakeDayPoint[] {
  const out: MistakeDayPoint[] = [];
  const byDay = new Map<string, number>();
  for (const m of mistakes) {
    if (opts?.uncorrectedOnly && m.corrected) continue;
    if (typeof m.date !== 'string') continue;
    const day = localDayOfIso(m.date);
    byDay.set(day, (byDay.get(day) ?? 0) + m.attempts);
  }
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDateString(d);
    out.push({
      date: key,
      label: d.toLocaleDateString(chartLocaleTag(), { month: 'short', day: 'numeric' }),
      count: byDay.get(key) ?? 0,
    });
  }
  return out;
}

/**
 * Mark every UNCORRECTED mistake on one word (one ayah) corrected.
 * History is kept — corrected rows stay in the log, flagged, and stop
 * counting as weak spots. Pure; the caller saves the result.
 */
export function markWordMistakesCorrected(
  mistakes: MistakeEntry[],
  surah: number,
  ayah: number,
  word: string,
  now: Date = new Date(),
): MistakeEntry[] {
  const at = now.toISOString();
  let changed = false;
  const next = mistakes.map((m) => {
    if (m.surah === surah && m.ayah === ayah && m.word === word && !m.corrected) {
      changed = true;
      return { ...m, corrected: true, correctedAt: at };
    }
    return m;
  });
  return changed ? next : mistakes;
}

/* ------------------------------------------------------------------ */
/*  BB — real analytics (no invented data). Every helper below is     */
/*  pure and derives ONLY from stored records: test sessions           */
/*  (score/total), coach sessions (measured accuracy percent) and the  */
/*  mistake log. There is deliberately NO synthetic accuracy here: the */
/*  `Math.max(90, 100 - total)` inference (mistake count → accuracy    */
/*  with a 90% floor) is not used anywhere in this file, and any      */
/*  chart built from these helpers shows an honest empty state when   */
/*  there are no sessions yet instead of an invented number.          */
/* ------------------------------------------------------------------ */

/** One hand-logged (external / off-platform) session. Stored uncapped
 *  in localStorage under 'ili_sessions_v1' — see MyProgressClient.
 *  A session logged WITH a surah/range carries it (surah, fromAyah,
 *  toAyah); entries saved before the surah picker existed have none
 *  and must still render — never crash on a missing surah. `manual`
 *  is always true for new entries: every row in this store was logged
 *  by hand outside the app, so history can badge it honestly. */
export interface ExternalSession {
  /** YYYY-MM-DD local date the session happened. */
  date: string;
  /** Goal type label key ('memorisation' | 'revision' | 'reading'). */
  type: string;
  ayahs: number;
  minutes: number;
  /** Surah practised (1–114), when logged with one. Optional: older
   *  entries lack it and render without a surah. */
  surah?: number;
  /** First ayah of the covered range (inclusive). */
  fromAyah?: number;
  /** Last ayah of the covered range (inclusive). */
  toAyah?: number;
  /** True when the session was logged by hand (outside the app). */
  manual?: boolean;
}

export interface AccuracyPoint {
  /** YYYY-MM-DD local date. */
  date: string;
  correct: number;
  total: number;
  /** 0–100, or null on a day with no scored session — never invented. */
  pct: number | null;
}

/**
 * Real per-day accuracy over the last `days` days, from scored
 * sessions only. Callers map their records in as either counts
 * (test score/total — pooled per day) or a percentage (coach
 * sessions report only a measured percent — those days average the
 * percentages). Days without a session carry pct: null, so a chart
 * shows a gap, not a made-up value. Oldest first.
 */
export function accuracyTrend(
  records: { at: string; correct?: number; total?: number; pct?: number }[],
  days: number = 14,
  now: Date = new Date(),
): AccuracyPoint[] {
  const byDay = new Map<
    string,
    { correct: number; total: number; pctSum: number; pctCount: number }
  >();
  for (const r of records) {
    if (!r.at) continue;
    const day = localDayOfIso(r.at);
    if (!day) continue;
    const prev = byDay.get(day) ?? { correct: 0, total: 0, pctSum: 0, pctCount: 0 };
    // v1.24 Phase 2: a day with BOTH a test and a coach session used
    // to drop the coach accuracy entirely (the pooled-counts branch
    // won). Every scored session now contributes its own percentage
    // (test: score/total; coach: measured pct) and the day averages
    // sessions — no source is silently discarded, none double-counted.
    if (typeof r.total === 'number' && r.total > 0) {
      prev.correct += Math.max(0, r.correct ?? 0);
      prev.total += r.total;
      prev.pctSum += Math.min(100, Math.max(0, ((r.correct ?? 0) / r.total) * 100));
      prev.pctCount += 1;
    } else if (typeof r.pct === 'number' && Number.isFinite(r.pct)) {
      prev.pctSum += Math.min(100, Math.max(0, r.pct));
      prev.pctCount += 1;
    }
    byDay.set(day, prev);
  }
  const out: AccuracyPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDateString(d);
    const v = byDay.get(key);
    const pct = v && v.pctCount > 0 ? Math.round(v.pctSum / v.pctCount) : null;
    out.push({ date: key, correct: v?.correct ?? 0, total: v?.total ?? 0, pct });
  }
  return out;
}

/** Monday (00:00 local) of the week `weeksAgo` weeks before this week. */
function mondayWeeksAgo(weeksAgo: number, now: Date = new Date()): Date {
  const [y, m, d] = weekStart(now).split('-').map(Number);
  return new Date(y, m - 1, d - weeksAgo * 7);
}

export interface MistakeTypeWeek {
  /** Monday YYYY-MM-DD starting the week. */
  weekStart: string;
  /** Short label, e.g. "12 Jan". */
  label: string;
  counts: Record<MistakeType, number>;
  total: number;
}

/**
 * Mistake frequency by type, per week, for the last `weeks` weeks
 * (oldest first). Counts are summed `attempts` from the real mistake
 * log; a type with no mistakes that week is 0, never estimated.
 */
export function mistakesByTypeOverTime(
  mistakes: MistakeEntry[],
  weeks: number = 6,
  now: Date = new Date(),
): MistakeTypeWeek[] {
  const buckets: (MistakeTypeWeek & { end: string })[] = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const monday = mondayWeeksAgo(w, now);
    const end = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    buckets.push({
      weekStart: localDateString(monday),
      end: localDateString(end),
      label: monday.toLocaleDateString(chartLocaleTag(), { month: 'short', day: 'numeric' }),
      counts: { missed: 0, incorrect: 0, extra: 0, repeated: 0, sequence: 0, skipped: 0 },
      total: 0,
    });
  }
  for (const m of mistakes) {
    if (typeof m.date !== 'string') continue;
    const day = localDayOfIso(m.date);
    const bucket = buckets.find((b) => day >= b.weekStart && day <= b.end);
    if (!bucket) continue;
    const type: MistakeType = m.type ?? 'missed';
    bucket.counts[type] += m.attempts;
    bucket.total += m.attempts;
  }
  return buckets.map(({ end: _end, ...b }) => b);
}

export interface AyahTrendPoint {
  /** Monday YYYY-MM-DD starting the week. */
  weekStart: string;
  label: string;
  /** Summed mistake attempts on this ayah that week (0 = clean week). */
  mistakes: number;
}

/**
 * Per-ayah trend over time: mistake attempts on one ayah, per week,
 * for the last `weeks` weeks (oldest first). A falling line is real
 * improvement; a week with no mistakes on the ayah is 0, and an ayah
 * with no mistakes at all in the window is all zeros — the chart says
 * so instead of inventing a trend.
 */
export function ayahMistakeTrend(
  mistakes: MistakeEntry[],
  surah: number,
  ayah: number,
  weeks: number = 6,
  now: Date = new Date(),
): AyahTrendPoint[] {
  const buckets: (AyahTrendPoint & { end: string })[] = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const monday = mondayWeeksAgo(w, now);
    const end = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    buckets.push({
      weekStart: localDateString(monday),
      end: localDateString(end),
      label: monday.toLocaleDateString(chartLocaleTag(), { month: 'short', day: 'numeric' }),
      mistakes: 0,
    });
  }
  for (const m of mistakes) {
    if (m.surah !== surah || m.ayah !== ayah) continue;
    if (typeof m.date !== 'string') continue;
    const day = localDayOfIso(m.date);
    const bucket = buckets.find((b) => day >= b.weekStart && day <= b.end);
    if (bucket) bucket.mistakes += m.attempts;
  }
  return buckets.map(({ end: _end, ...b }) => b);
}

export interface WeekStats {
  /** Distinct ayahs practised that week (from lastPractised stamps). */
  ayahs: number;
  /** Distinct practice days that week. */
  days: number;
  /** Mistake attempts logged that week. */
  mistakes: number;
  /** Pooled test accuracy that week (score/total across tests), or null
   *  when no test was taken — never invented. */
  testAvgPct: number | null;
  tests: number;
}

export interface WeekComparison {
  current: WeekStats;
  previous: WeekStats;
}

/**
 * Week-over-week comparison: this week (Monday–today) vs last week
 * (Monday–Sunday). All numbers come from stored records; a week with
 * no activity reports zeros / null, never a placeholder.
 */
export function weekOverWeek(
  progress: HifzProgress,
  mistakes: MistakeEntry[],
  tests: { at: string; score: number; total: number }[],
  now: Date = new Date(),
): WeekComparison {
  const curStart = weekStart(now);
  const curEnd = localDateString(now);
  const [y, m, d] = curStart.split('-').map(Number);
  const prevStart = localDateString(new Date(y, m - 1, d - 7));
  const prevEnd = previousLocalDate(curStart);
  const stats = (start: string, end: string): WeekStats => {
    const ayahKeys = new Set<string>();
    const days = new Set<string>();
    for (const [key, a] of Object.entries(progress.ayahs)) {
      if (!a.lastPractised) continue;
      const day = localDayOfIso(a.lastPractised);
      if (day >= start && day <= end) {
        ayahKeys.add(key);
        days.add(day);
      }
    }
    let mistakeAttempts = 0;
    for (const mi of mistakes) {
      if (typeof mi.date !== 'string') continue;
      const day = localDayOfIso(mi.date);
      if (day >= start && day <= end) mistakeAttempts += mi.attempts;
    }
    let score = 0;
    let total = 0;
    let testCount = 0;
    for (const t of tests) {
      const day = localDayOfIso(t.at);
      if (day >= start && day <= end && t.total > 0) {
        score += t.score;
        total += t.total;
        testCount += 1;
      }
    }
    return {
      ayahs: ayahKeys.size,
      days: days.size,
      mistakes: mistakeAttempts,
      testAvgPct: total > 0 ? Math.round((score / total) * 100) : null,
      tests: testCount,
    };
  };
  return { current: stats(curStart, curEnd), previous: stats(prevStart, prevEnd) };
}

export function pickTestPool(
  progress: HifzProgress,
  launchAyahs: { surah: number; ayah: number }[],
  count: number,
): { surah: number; ayah: number }[] {
  const memorised: { surah: number; ayah: number }[] = [];
  const learning: { surah: number; ayah: number }[] = [];
  const practisedKeys = new Set<string>();
  for (const [key, a] of Object.entries(progress.ayahs)) {
    practisedKeys.add(key);
    const [s, ay] = key.split(':').map(Number);
    if (a.status === 'memorised') memorised.push({ surah: s, ayah: ay });
    else if (a.status === 'learning') learning.push({ surah: s, ayah: ay });
  }
  const shuffle = <T,>(arr: T[]): T[] => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const pool = [...shuffle(memorised), ...shuffle(learning)];
  if (pool.length < count) {
    const fresh = shuffle(
      launchAyahs.filter((x) => !practisedKeys.has(ayahKey(x.surah, x.ayah))),
    );
    pool.push(...fresh);
  }
  return pool.slice(0, count);
}
