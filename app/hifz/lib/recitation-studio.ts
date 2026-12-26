// app/hifz/lib/recitation-studio.ts — v1.29 Recitation Studio logic.
//
// Adopted (reimplemented in our source, not the candidate's global
// patch) from the Labs v1.31 candidate evaluation: coach modes,
// Automatic/Lite/Full model choice, pronunciation-beta separation,
// weak-ayah spaced revision, 5-level hints, 6 hidden-mushaf options,
// mic-health warnings, lag diagnostics and segmented second
// verification planning. Pure functions only — no DOM, no storage —
// so every rule below is unit-tested (tests/v129-studio.test.mjs).
//
// BINDING RULES encoded here:
//  - Pronunciation notes are separate, beta, off unless the user
//    explicitly picks Pronunciation mode; they never change a word's
//    correct/wrong/missed status and are never authoritative.
//  - Uncertain is never a mistake and never enters weak history.
//  - A hint-assisted or peeked word is never independent mastery.
//  - A self-corrected word is a repair, counted separately — it does
//    not advance the clean streak.
//  - Rapid repeats (<8h) never inflate the spaced-revision streak.
//  - Automatic model choice never overrides an explicit Lite/Full
//    choice, never downloads Full, and resolves to Lite unless Full
//    is already cached AND measured lag was fast on a capable device.

export type CoachMode = 'memory' | 'follow' | 'pronunciation';
export type EngineChoice = 'auto' | 'lite' | 'full';
export type HideOption = 'all' | 'alternate' | 'first' | 'letter' | 'weak' | 'ayah' | 'pick';
/**
 * ONE MIC ONLY: the single web Tilawa mic, graded with the best
 * (formerly "Improved") logic folded into tilawa.ts. There is no
 * variant selector and no native/tester mic. `micVariant` stays in
 * the persisted prefs shape pinned to 'original' so a stored
 * 'native'/'improved' choice migrates to the one mic on read and an
 * older build reading these prefs also gets the standard mic.
 */
export type MicVariant = 'original';

export interface StudioPrefs {
  mode: CoachMode;
  engine: EngineChoice;
  hide: HideOption;
  follow: boolean;
  reveal: boolean;
  noise: boolean;
  autoHint: boolean;
  verify: boolean;
  awake: boolean;
  /** Calibrated quiet threshold dBFS (mic test), -60..-42. */
  floorDb?: number;
  /** Automatic-mode bench result: measured fast enough for Full. */
  autoFull?: boolean;
  /** Full model known cached on this device. */
  fullReady?: boolean;
  pick?: string[];
  focus?: string;
  bench?: { median: number; p95: number; tier?: string };
  /** v1.30 opt-in phone processing; default raw/off. */
  phoneProcessing?: boolean;
  /** One mic only (see MicVariant): always 'original'. */
  micVariant: MicVariant;
  /** v1.36 tap-to-LISTEN enable (reader toolbar green button).
   * ON (default, the long-standing tap-to-play): tapping anywhere
   * on the page starts the qari's recitation from there. OFF: taps
   * never start listening. Screen taps NEVER start the microphone
   * (v1.35 tap-to-recite was a misunderstanding, removed). */
  positionGuard: boolean;
  tapListen: boolean;
}

export const STUDIO_DEFAULTS: StudioPrefs = {
  // Memorisation is the default mode; pronunciation beta is OFF by
  // default and only runs when explicitly chosen.
  mode: 'memory',
  // Lite remains the default (Mehran 2026-12-14). Automatic is an
  // explicit choice, never the silent default.
  engine: 'lite',
  hide: 'all',
  follow: true,
  reveal: true,
  noise: true,
  autoHint: false,
  verify: true,
  awake: true,
  phoneProcessing: false,
  micVariant: 'original',
  positionGuard: true,
  tapListen: true,
};

export function resolveStudioPrefs(stored: unknown): StudioPrefs {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  // Legacy tester/native prefs are dropped on read (and therefore on
  // the next save): one mic only, no variant/performance/capture/
  // calibration/dataset/developer toggles survive migration. Every
  // other stored pref (mode, engine Lite/Full, hide, tapListen, …)
  // is preserved exactly as before.
  const rest = { ...raw };
  for (const k of ['nativePerformance', 'nativeCapture', 'calibration',
    'testRecorder', 'tajweedDev']) delete rest[k];
  const s = rest as Partial<StudioPrefs>;
  return {
    ...STUDIO_DEFAULTS,
    ...s,
    mode: s.mode === 'follow' || s.mode === 'pronunciation' ? s.mode : 'memory',
    engine: s.engine === 'auto' || s.engine === 'full' ? s.engine : 'lite',
    hide: (['all', 'alternate', 'first', 'letter', 'weak', 'ayah', 'pick'] as const).includes(s.hide as HideOption)
      ? (s.hide as HideOption)
      : 'all',
    // Migration: a stored 'native' or 'improved' choice (or anything
    // else) reads back as the one mic, 'original'.
    micVariant: 'original',
    positionGuard: true,
    tapListen: s.tapListen !== false,
  };
}

/**
 * Resolve the tier to load. Explicit Lite/Full always wins (the
 * candidate bug — Automatic silently overriding an explicit Full —
 * is rejected). Automatic picks Full only when it is already cached
 * and a previous measured take was fast; otherwise Lite. Resolution
 * happens at engine load only, so a session is never interrupted to
 * switch models.
 */
export function resolveEngineChoice(
  choice: EngineChoice,
  opts: { fullReady?: boolean; autoFull?: boolean },
): 'lite' | 'full' {
  if (choice === 'full') return 'full';
  if (choice === 'lite') return 'lite';
  return opts.fullReady === true && opts.autoFull === true ? 'full' : 'lite';
}

/* ---------------- weak-ayah spaced revision ---------------- */

export type WordStatus =
  | 'correct' | 'wrong' | 'missed' | 'extra'
  | 'self-corrected' | 'uncertain' | 'not-reached';

export interface StudioWord {
  surah: number; ayah: number; word: number;
  status: WordStatus; helped?: boolean;
}

export interface WeakEntry {
  streak: number; attempts: number; repairs: number; assists: number;
  errors: Record<string, { count: number; type: string; at: number }>;
  failed: boolean; due: number; at: number; pass?: number;
}
export type WeakBook = Record<string, WeakEntry>;

export const REVISION_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60] as const;
const DAY = 86400000;
const isError = (s: WordStatus) => s === 'wrong' || s === 'missed' || s === 'extra';

/**
 * Fold one finished take into the weak book. Returns a new book.
 * Excluded entirely: follow-only takes, unclear takes, takes with
 * nothing reached, and ayahs whose only signal is uncertain /
 * not-reached (unclear != mistake). Clean = every word correct, no
 * help, no peek, no self-correction (a repair is not independent).
 */
export function rememberTake(
  book: WeakBook,
  result: { words: StudioWord[]; peeked?: boolean; followOnly?: boolean; unclear?: boolean; reachedCount?: number },
  now: number,
): WeakBook {
  if (!result.words?.length || result.followOnly || result.unclear || !result.reachedCount) return book;
  const groups = new Map<string, StudioWord[]>();
  for (const w of result.words) {
    const k = `${w.surah}:${w.ayah}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(w);
  }
  const next: WeakBook = { ...book };
  for (const [k, list] of groups) {
    const errors = list.filter((w) => isError(w.status));
    const assisted = list.filter((w) => w.helped);
    const repairs = list.filter((w) => w.status === 'self-corrected');
    const clean =
      !result.peeked &&
      list.every((w) => w.status === 'correct' && !w.helped);
    if (!errors.length && !assisted.length && !repairs.length && !clean && !result.peeked) continue;
    const prev = next[k] ?? { streak: 0, attempts: 0, repairs: 0, assists: 0, errors: {}, failed: false, due: 0, at: 0 };
    const e: WeakEntry = { ...prev, errors: { ...prev.errors } };
    e.attempts += 1;
    e.at = now;
    e.repairs += repairs.length;
    e.assists += assisted.length;
    if (!clean) {
      e.streak = 0;
      e.pass = 0;
    } else if (!e.pass || now - e.pass >= 8 * 3600000) {
      // Rapid repeats inside 8h do not inflate the streak.
      e.streak += 1;
      e.pass = now;
    }
    for (const w of errors) {
      const old = e.errors[String(w.word)] ?? { count: 0, type: w.status, at: now };
      e.errors[String(w.word)] = { count: old.count + 1, type: w.status, at: now };
    }
    e.failed = !clean;
    e.due = clean
      ? now + REVISION_INTERVALS_DAYS[Math.min(5, Math.max(0, e.streak - 1))] * DAY
      : now;
    next[k] = e;
  }
  // Bound the book to the whole Quran, most recent first.
  const entries = Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, 6236);
  return Object.fromEntries(entries);
}

export interface QueueItem extends WeakEntry { k: string; weight: number }

/** Due-first revision queue; merges legacy mistake history rows. */
export function revisionQueue(
  book: WeakBook,
  legacy: Array<{ surah: number; ayah: number; attempts?: number; corrected?: boolean; type?: string }> = [],
  now: number = Date.now(),
): QueueItem[] {
  const items = new Map<string, QueueItem>();
  for (const [k, r] of Object.entries(book)) {
    if (!/^\d+:\d+$/.test(k) || !r?.errors) continue;
    items.set(k, {
      ...r, k,
      weight: Object.values(r.errors).reduce((n, x) => n + (x?.count || 0), 0) + (r.assists || 0),
    });
  }
  for (const w of legacy) {
    if (!w || w.corrected || w.type === 'uncertain') continue;
    const k = `${w.surah}:${w.ayah}`;
    if (!/^\d+:\d+$/.test(k) || items.has(k)) continue;
    items.set(k, {
      k, streak: 0, attempts: w.attempts || 1, repairs: 0, assists: 0,
      errors: {}, failed: true, due: 0, at: 0, weight: w.attempts || 1,
    });
  }
  return [...items.values()].sort(
    (a, b) =>
      Number(b.due <= now) - Number(a.due <= now) ||
      Number(b.failed) - Number(a.failed) ||
      a.due - b.due ||
      b.weight - a.weight,
  );
}

/* ---------------- hints (5 levels, assisted) ---------------- */

export type HintLevel = 1 | 2 | 3 | 4 | 5;
/** Words a hint level reveals starting at `pos` (0-based) in an ayah of `total` words. */
export function hintSpan(level: HintLevel, pos: number, total: number): { start: number; length: number; listen: boolean } {
  switch (level) {
    case 1: return { start: pos, length: 1, listen: false }; // first letter
    case 2: return { start: pos, length: 1, listen: false }; // next word
    case 3: return { start: pos, length: 1, listen: true };  // hear the word
    case 4: return { start: pos, length: Math.min(3, total - pos), listen: true }; // short phrase
    case 5: return { start: 0, length: total, listen: true }; // whole ayah
  }
}
export function firstLetter(word: string): string {
  return Array.from(word).find((c) => /[ء-يٱ]/.test(c)) ?? '';
}

/* ---------------- hidden mushaf options ---------------- */

/**
 * Should this word stay masked? Layout invariant: masking is
 * presentation-only (visibility), the word keeps its exact space.
 * A lit (correctly recited) word reveals when `reveal` is on.
 */
export function isMasked(
  prefs: StudioPrefs,
  entry: { verseKey: string; position: number },
  opts: { hidden: boolean; lit: boolean; weak: boolean; weakKeys?: ReadonlySet<string> },
): boolean {
  if (!opts.hidden) return false;
  if (opts.lit && prefs.reveal) return false;
  switch (prefs.hide) {
    case 'alternate': return entry.position % 2 === 0;
    case 'first': return entry.position !== 1;
    case 'letter': return true; // masked, first-letter cue shown
    case 'weak': return opts.weak || (opts.weakKeys?.has(`${entry.verseKey}:${entry.position}`) ?? false);
    case 'ayah': return entry.verseKey === prefs.focus;
    case 'pick': return (prefs.pick ?? []).includes(`${entry.verseKey}:${entry.position}`);
    default: return true;
  }
}

/* ---------------- mic health / calibration ---------------- */

export type MicWarning = '' | 'interrupted' | 'tooQuiet' | 'clipping' | 'noise' | 'lost' | 'hint';

export function micWarning(input: {
  now: number; startedAt: number; lastSampleAt: number; lastSpokeAt: number;
  peakDb: number; floorDb: number; highCount: number; lostSince: number;
  prefs: StudioPrefs; hasIndex: boolean;
}): MicWarning {
  const elapsed = input.now - input.startedAt;
  if (input.now - input.lastSampleAt > 2500) return 'interrupted';
  if (input.prefs.noise && elapsed > 1800) {
    if (input.peakDb < (input.prefs.floorDb ?? -50)) return 'tooQuiet';
    if (input.highCount > 5) return 'clipping';
    if (input.floorDb > -34 && elapsed > 4000) return 'noise';
  }
  if (input.lostSince && input.now - input.lostSince > 1200) return 'lost';
  if (input.prefs.autoHint && input.now - input.lastSpokeAt > 6000 && input.hasIndex) return 'hint';
  return '';
}

/** Calibrated quiet threshold from a 3s mic test, or null if unusable. */
export function calibrationFloor(levelsDb: number[]): number | null {
  if (levelsDb.length < 30) return null;
  const max = Math.max(...levelsDb);
  if (max <= -58 || max >= -3) return null;
  const quiet = [...levelsDb].sort((a, b) => a - b)[3];
  if (max - quiet <= 10) return null;
  return Math.max(-60, Math.min(-42, quiet + 7, max - 8));
}

/* ---------------- lag diagnostics / automatic bench ---------------- */

export function lagStats(lagsMs: number[]): { median: number; p95: number; n: number } | null {
  if (!lagsMs.length) return null;
  const s = [...lagsMs].sort((a, b) => a - b);
  return {
    median: s[Math.floor(s.length * 0.5)],
    p95: s[Math.floor(s.length * 0.95)],
    n: s.length,
  };
}

/** Automatic may use Full next time only on measured-fast, capable devices. */
export function autoFullDecision(input: {
  lagsMs: number[]; durationMs: number; fullReady: boolean;
  deviceMemoryGb?: number; hardwareConcurrency?: number;
}): boolean {
  const st = lagStats(input.lagsMs);
  if (!st || st.n < 10 || input.durationMs <= 6000 || !input.fullReady) return false;
  const fast = st.median < 350 && st.p95 < 850;
  return fast && (input.deviceMemoryGb ?? 4) >= 4 && (input.hardwareConcurrency ?? 2) >= 6;
}

/* ---------------- pronunciation beta separation ---------------- */

export const WORD_ERROR_CLASSES = new Set(['wrong_word', 'added_word', 'omitted_word', 'skipped_passage']);
export const PRONUNCIATION_RULES: Record<string, string> = {
  short_vowel: 'Ḥarakāt', missing_shadda: 'Shaddah', madd_natural: 'Madd',
  ghunna: 'Ghunnah', qalqalah: 'Qalqalah', tafkheem: 'Tafkhīm',
  consonant_qaf_kaf: 'ق / ك', consonant_sad_sin: 'ص / س', consonant_dad_dal: 'ض / د',
  consonant_ta_ta: 'ط / ت', consonant_h_ha: 'ح / ه', consonant_ain_hamza: 'ع / ء',
  consonant_dhal_zay: 'ذ / ز', consonant_tha_sin: 'ث / س',
  long_vowel: 'Long vowel', vowel_length: 'Vowel length', consonant_other: 'Consonant',
  consonant_zha_dhal: 'ظ / ذ', consonant_kha_ha: 'خ / ح', consonant_shin_sin: 'ش / س',
};

/**
 * Route one checker event: word errors apply to word status (except
 * Follow mode, which never marks mistakes); pronunciation classes
 * become separate beta notes only in Pronunciation mode and only
 * when confirmed. Uncertain/resolved pronunciation notes are dropped.
 */
export function routeCheckerEvent(
  mode: CoachMode,
  ev: { errorClass?: string; state?: string },
): 'word' | 'pronunciation' | 'drop' {
  if (ev.errorClass && WORD_ERROR_CLASSES.has(ev.errorClass)) {
    return mode === 'follow' ? 'drop' : 'word';
  }
  if (mode !== 'pronunciation') return 'drop';
  if (!ev.errorClass || !(ev.errorClass in PRONUNCIATION_RULES)) return 'drop';
  return ev.state === 'confirmed' ? 'pronunciation' : 'drop';
}

/* ---------------- mistake states (not colour alone) ---------------- */

export const MISTAKE_STATE_META: Record<string, { labelKey: string; cue: string }> = {
  correct: { labelKey: 'common.correct', cue: 'wash' },
  wrong: { labelKey: 'mistakes.labelWrong', cue: 'solid-underline' },
  missed: { labelKey: 'coach.missed', cue: 'dashed-underline' },
  extra: { labelKey: 'mistakes.labelExtra', cue: 'double-underline' },
  'self-corrected': { labelKey: 'mistakes.correctedLabel', cue: 'thin-underline' },
  uncertain: { labelKey: 'mistakes.labelNotSure', cue: 'dotted-underline' },
  'not-reached': { labelKey: 'coach.uncertainLabel', cue: 'none' },
};

/* ---------------- segmented second verification ---------------- */

/**
 * Plan second-verification windows for a take over 60s: 45s windows
 * (segmented, never one huge pass) around uncertain/not-reached
 * words inside the reached range only — early finish never creates
 * errors or verification targets for unreached tail words.
 */
export function planLongReviewWindows(input: {
  totalSec: number;
  words: Array<{ status: WordStatus; markMs?: number }>;
  anchorIndex?: number;
}): Array<{ startSec: number; endSec: number }> {
  const { totalSec, words } = input;
  if (totalSec <= 60) return [{ startSec: 0, endSec: totalSec }];
  const limit = 45;
  const first = input.anchorIndex ?? 0;
  let last = first;
  words.forEach((w, j) => { if (Number.isFinite(w.markMs)) last = Math.max(last, j); });
  const windows = new Map<number, number>();
  const add = (ms: number) => {
    const slot = Math.floor(Math.max(0, ms) / 35000);
    const start = Math.max(0, Math.min(totalSec - limit, slot * 35 - 5));
    windows.set(start, Math.min(totalSec, start + limit));
  };
  let prev = 0;
  words.forEach((w, j) => {
    if (Number.isFinite(w.markMs)) prev = w.markMs!;
    const target =
      (w.status === 'uncertain' || w.status === 'not-reached') && j >= first && j <= last + 2;
    if (target) add(prev);
  });
  if (!windows.size) { add(totalSec * 1000 - 1); add(0); }
  return [...windows.entries()]
    .map(([startSec, endSec]) => ({ startSec, endSec }))
    .sort((a, b) => a.startSec - b.startSec);
}

/** Coverage seconds of merged windows (monotonic, no double count). */
export function windowsCoverage(windows: Array<{ startSec: number; endSec: number }>): number {
  let high = 0; let coverage = 0;
  for (const w of [...windows].sort((a, b) => a.startSec - b.startSec)) {
    coverage += Math.max(0, w.endSec - Math.max(w.startSec, high));
    high = Math.max(high, w.endSec);
  }
  return coverage;
}

/* ---------------- live highlighting: changed words only ---------------- */

/** Keys whose status changed between two live maps (render diff). */
export function changedWordKeys(
  prev: ReadonlyMap<string, string>,
  next: ReadonlyMap<string, string>,
): string[] {
  const out: string[] = [];
  for (const [k, v] of next) if (prev.get(k) !== v) out.push(k);
  for (const k of prev.keys()) if (!next.has(k)) out.push(k);
  return out;
}

/* ---------------- mutashabihat validation ---------------- */

export function validateMutashabihat(data: {
  ayahsWithMatches?: number; totalPairs?: number;
  byAyah?: Record<string, Array<{ key?: string; phrases?: unknown[] }>>;
}): { ayahs: number; links: number; valid: boolean } {
  const byAyah = data?.byAyah ?? {};
  const ayahs = Object.keys(byAyah).length;
  let links = 0;
  let valid = ayahs > 0;
  for (const [k, partners] of Object.entries(byAyah)) {
    if (!/^\d+:\d+$/.test(k) || !Array.isArray(partners)) { valid = false; continue; }
    links += partners.length;
    for (const p of partners) {
      if (!p?.key || !/^\d+:\d+$/.test(p.key) || p.key === k) valid = false;
    }
  }
  if (data.ayahsWithMatches !== undefined && data.ayahsWithMatches !== ayahs) valid = false;
  return { ayahs, links, valid };
}

/* ---------------- v1.32 faster result finalisation ---------------- */

/**
 * Plan the second-verification feed. Pure + conservative:
 * - No upgradable (uncertain/not-reached, non-checkGap) words: skip.
 * - Upgradable words only in the unreached tail AND the audio ends
 *   <1.2s after the last marked word: they were not recited in this
 *   take, a second listen cannot credit them — skip.
 * - Otherwise feed only the window around the upgradable span
 *   (5s context before, 3s after, bounded by marked neighbours; v1.34 trimmed from 8s/5s — 35% less re-check audio on the measured interior case, anchor context preserved)
 *   when that window is <70% of the take; else feed the whole take.
 * Merge stays additive-only/confidence-gated, so a window can never
 * create false green or demote a live correct word.
 */
export function planReanalysisFeed(input: {
  totalMs: number;
  words: Array<{ status: string; checkGap?: boolean; clipStartMs?: number; clipEndMs?: number }>;
}): { action: 'skip' | 'full' | 'window' | 'windows'; startMs: number; endMs: number; reason: string; windows?: Array<{ startMs: number; endMs: number }> } {
  const { totalMs, words } = input;
  const up = words.map((w, i) => ({ w, i })).filter(({ w }) => !w.checkGap && (w.status === 'uncertain' || w.status === 'not-reached'));
  if (!up.length) return { action: 'skip', startMs: 0, endMs: 0, reason: 'already-complete' };
  let lastMarkedIdx = -1; let lastMarkEnd = 0;
  words.forEach((w, i) => { if (Number.isFinite(w.clipEndMs)) { lastMarkedIdx = i; lastMarkEnd = Math.max(lastMarkEnd, w.clipEndMs!); } });
  if (lastMarkedIdx >= 0 && up.every(({ i }) => i > lastMarkedIdx) && totalMs - lastMarkEnd < 1200) {
    return { action: 'skip', startMs: 0, endMs: 0, reason: 'tail-not-recited' };
  }
  const first = up[0].i; const last = up[up.length - 1].i;
  const prev = [...words.slice(0, first)].reverse().find((w) => Number.isFinite(w.clipEndMs));
  const next = words.slice(last + 1).find((w) => Number.isFinite(w.clipStartMs));
  const startMs = prev ? Math.max(0, prev.clipEndMs! - 5000) : 0;
  const endMs = next ? Math.min(totalMs, next.clipStartMs! + 3000) : totalMs;
  if (endMs - startMs >= 4000 && endMs - startMs < totalMs * 0.7) {
    return { action: 'window', startMs, endMs, reason: 'bounded-upgradable-span' };
  }
  // v1.34: few upgradable words but span covers the take (measured:
  // Kursi 55.6s full feed, 10.1s, zero upgrades for 1 uncertain
  // word). Feed bounded windows around each estimated position
  // instead — verification scheduling only, merge unchanged.
  if (up.length <= 6 && totalMs > 20000) {
    const est = (idx: number): number => {
      const before = [...words.slice(0, idx)].reverse().find((w) => Number.isFinite(w.clipEndMs));
      const after = words.slice(idx + 1).find((w) => Number.isFinite(w.clipStartMs));
      if (before && after) return (before.clipEndMs! + after.clipStartMs!) / 2;
      if (before) return before.clipEndMs!;
      if (after) return after.clipStartMs!;
      return words.length > 1 ? (idx / (words.length - 1)) * totalMs : totalMs / 2;
    };
    const raw = up.map(({ i }) => {
      const c = est(i);
      return { startMs: Math.max(0, Math.round(c - 6000)), endMs: Math.min(totalMs, Math.round(c + 4000)) };
    }).sort((a, b) => a.startMs - b.startMs);
    const windows: Array<{ startMs: number; endMs: number }> = [];
    for (const w of raw) {
      const lastW = windows[windows.length - 1];
      if (lastW && w.startMs <= lastW.endMs) lastW.endMs = Math.max(lastW.endMs, w.endMs);
      else windows.push({ ...w });
    }
    const covered = windows.reduce((s, w) => s + (w.endMs - w.startMs), 0);
    if (covered < totalMs * 0.7) {
      return { action: 'windows', startMs: windows[0].startMs, endMs: windows[windows.length - 1].endMs, reason: 'few-upgradable-windows', windows };
    }
  }
  return { action: 'full', startMs: 0, endMs: totalMs, reason: 'span-covers-take' };
}
