// app/hifz/lib/ai-feedback.ts — v1.34 AI foundation (local only).
//
// WHAT THIS IS: the on-device feedback record for recognition
// disputes ("Report recognition issue"), a versioned schema for it,
// pure helpers that keep disputed ayahs out of weak-practice
// recommendations, a labelled SYNTHETIC data generator for offline
// experiments, and a reliability-model interface whose local
// prototype sits behind a flag that defaults OFF.
//
// WHAT THIS IS NOT: it does not grade, re-grade, or change any
// recognition result. Mic grading/recognition is frozen (baseline
// v1.32); nothing here is imported by tilawa.ts or the ReaderScreen
// mic flow. A dispute never edits the original score, mistake
// history, streak, or due dates. Scope matters (v1.35): a WORD
// dispute excludes only that word from weak practice and the ayah
// stays in revision; only a WHOLE-AYAH dispute excludes the ayah
// from the revision queue. History is append-only — restoring
// appends a 'confirm' event, records are never deleted. Nothing
// is uploaded: records live in
// localStorage on this device only. There is no consent UI because
// there is nothing to consent to — no data leaves the device, and
// the prototype model is not offered to users (developer experiment
// only, enabled by a storage key no UI writes).
//
// Accuracy honesty: the synthetic generator and the prototype
// weights are invented for pipeline testing. Their accuracy on real
// recitation is UNPROVEN and must never be quoted as a result.
// See docs/ai-foundation/.

/* ---------------- schema (versioned) ---------------- */

export const AI_FEEDBACK_SCHEMA_VERSION = 1;
export const AI_FEEDBACK_KEY = 'ili_ai_feedback_v1';
/** Pre-v1.34 dispute store written by the Studio revision tab. */
export const LEGACY_DISPUTES_KEY = 'ili33_disputes';
/** Developer-experiment flag. No UI writes this; default off. */
export const AI_RELIABILITY_FLAG_KEY = 'ili_ai_reliability_enabled_v1';
export const AI_RELIABILITY_FLAG_DEFAULT = false;

export type FeedbackKind = 'dispute' | 'confirm';
export type FeedbackSource = 'diagnostics' | 'studio' | 'reader' | 'synthetic' | 'earlier';
/** v1.35 report scope: one word, or the whole ayah. */
export type FeedbackScope = 'word' | 'ayah';
export type EngineTierLabel = 'lite' | 'full' | 'auto' | 'unknown';

export interface RecognitionFeedbackRecord {
  schemaVersion: typeof AI_FEEDBACK_SCHEMA_VERSION;
  id: string;
  createdAt: number;
  kind: FeedbackKind;
  source: FeedbackSource;
  /** "surah:ayah" the report is about. */
  verseKey: string;
  /** v1.35 scope. Absent on pre-v1.35 records: inferred from wordKey. */
  scope?: FeedbackScope;
  /** "surah:ayah:word" when the report is about one word. */
  wordKey?: string;
  /** Display form of the reported word, when known (for the list). */
  wordText?: string;
  /** Word status as graded at the time (never rewritten). */
  wordStatus?: string;
  /**
   * The score exactly as originally shown, preserved verbatim.
   * A dispute records disagreement; it never changes this number.
   */
  originalScore?: number;
  engineTier?: EngineTierLabel;
  lagP50Ms?: number | null;
  lagP95Ms?: number | null;
  peakDb?: number | null;
  noiseFloorDb?: number | null;
  /** True only for generated experiment data. Real records omit it. */
  synthetic?: boolean;
  /** Synthetic-only ground truth: 1 = recognition was reliable. */
  label?: 0 | 1;
}

const VERSE_KEY_RE = /^\d{1,3}:\d{1,3}$/;
const WORD_KEY_RE = /^\d{1,3}:\d{1,3}:\d{1,3}$/;

export function isVerseKey(k: unknown): k is string {
  if (typeof k !== 'string' || !VERSE_KEY_RE.test(k)) return false;
  const [s, a] = k.split(':').map(Number);
  return s >= 1 && s <= 114 && a >= 1 && a <= 286;
}

export function validateFeedbackRecord(
  x: unknown,
): { ok: true; record: RecognitionFeedbackRecord } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!x || typeof x !== 'object') return { ok: false, errors: ['not-an-object'] };
  const r = x as Record<string, unknown>;
  if (r.schemaVersion !== AI_FEEDBACK_SCHEMA_VERSION) errors.push('schemaVersion');
  if (typeof r.id !== 'string' || !r.id) errors.push('id');
  if (typeof r.createdAt !== 'number' || !Number.isFinite(r.createdAt) || r.createdAt < 0) errors.push('createdAt');
  if (r.kind !== 'dispute' && r.kind !== 'confirm') errors.push('kind');
  if (!['diagnostics', 'studio', 'reader', 'synthetic', 'earlier'].includes(r.source as string)) errors.push('source');
  if (!isVerseKey(r.verseKey)) errors.push('verseKey');
  if (r.scope !== undefined && r.scope !== 'word' && r.scope !== 'ayah') errors.push('scope');
  if (r.wordKey !== undefined && (typeof r.wordKey !== 'string' || !WORD_KEY_RE.test(r.wordKey))) errors.push('wordKey');
  // Scope/wordKey must agree, and a word report must name a word OF
  // its ayah — a mismatched record can never exclude the wrong thing.
  if (r.scope === 'word' && typeof r.wordKey !== 'string') errors.push('scope-wordKey');
  if (r.scope === 'ayah' && r.wordKey !== undefined) errors.push('scope-wordKey');
  if (typeof r.wordKey === 'string' && typeof r.verseKey === 'string'
    && !r.wordKey.startsWith(`${r.verseKey}:`)) errors.push('wordKey-verse');
  if (r.wordText !== undefined && (typeof r.wordText !== 'string' || r.wordText.length > 100)) errors.push('wordText');
  if (r.originalScore !== undefined && (typeof r.originalScore !== 'number' || !Number.isFinite(r.originalScore))) errors.push('originalScore');
  for (const f of ['lagP50Ms', 'lagP95Ms', 'peakDb', 'noiseFloorDb'] as const) {
    const v = r[f];
    if (v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v))) errors.push(f);
  }
  if (r.synthetic !== undefined && typeof r.synthetic !== 'boolean') errors.push('synthetic');
  if (r.label !== undefined && r.label !== 0 && r.label !== 1) errors.push('label');
  // A synthetic record must say so in both fields, so generated data
  // can never be mistaken for a real user report downstream.
  if ((r.synthetic === true) !== (r.source === 'synthetic')) errors.push('synthetic-source-mismatch');
  if (errors.length) return { ok: false, errors };
  return { ok: true, record: r as unknown as RecognitionFeedbackRecord };
}

/** Parse a stored JSON array, dropping anything invalid. Never throws. */
export function parseFeedbackStore(raw: string | null | undefined): RecognitionFeedbackRecord[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    const out: RecognitionFeedbackRecord[] = [];
    for (const item of arr) {
      const v = validateFeedbackRecord(item);
      if (v.ok) out.push(v.record);
    }
    return out;
  } catch {
    return [];
  }
}

/* ---------------- dispute store + weak exclusion ---------------- */

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readFeedbackRecords(storage: StorageLike | null = defaultStorage()): RecognitionFeedbackRecord[] {
  if (!storage) return [];
  try {
    return parseFeedbackStore(storage.getItem(AI_FEEDBACK_KEY));
  } catch {
    return [];
  }
}

/** Legacy ili33_disputes: { "surah:ayah": timestamp }. */
export function readLegacyDisputes(storage: StorageLike | null = defaultStorage()): Record<string, number> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(LEGACY_DISPUTES_KEY);
    const obj = raw ? (JSON.parse(raw) as unknown) : null;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (isVerseKey(k) && typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

let idCounter = 0;
export function makeFeedbackId(now: number): string {
  idCounter += 1;
  return `fb-${now.toString(36)}-${idCounter.toString(36)}`;
}

/** Effective scope of a record (pre-v1.35 records infer from wordKey). */
export function feedbackScope(r: RecognitionFeedbackRecord): FeedbackScope {
  return r.scope ?? (r.wordKey ? 'word' : 'ayah');
}

/** Identity of one live report: scope + verse/word key. */
function reportIdentity(r: RecognitionFeedbackRecord): string {
  return feedbackScope(r) === 'word' ? `word:${r.wordKey}` : `ayah:${r.verseKey}`;
}

/**
 * Latest event per report identity. Legacy ili33_disputes entries are
 * whole-ayah disputes at their stored time; a later confirm clears
 * them, and a word event never touches the ayah identity (or reverse).
 */
function latestReports(
  records: RecognitionFeedbackRecord[],
  legacy: Record<string, number> = {},
): Map<string, RecognitionFeedbackRecord> {
  const latest = new Map<string, RecognitionFeedbackRecord>();
  for (const [k, at] of Object.entries(legacy)) {
    latest.set(`ayah:${k}`, {
      schemaVersion: AI_FEEDBACK_SCHEMA_VERSION, id: `legacy-${k}`,
      createdAt: at, kind: 'dispute', source: 'earlier', verseKey: k, scope: 'ayah',
    });
  }
  for (const r of records) {
    const id = reportIdentity(r);
    const prev = latest.get(id);
    if (!prev || r.createdAt >= prev.createdAt) latest.set(id, r);
  }
  return latest;
}

/** One currently-live report, for the reported list UI. */
export interface LiveReport {
  id: string;
  createdAt: number;
  verseKey: string;
  scope: FeedbackScope;
  wordKey?: string;
  wordText?: string;
  source: FeedbackSource;
}

/** Live (not restored) reports, newest first. Pure. */
export function liveReports(
  records: RecognitionFeedbackRecord[],
  legacy: Record<string, number> = {},
): LiveReport[] {
  return [...latestReports(records, legacy).values()]
    .filter((r) => r.kind === 'dispute')
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => ({
      id: r.id, createdAt: r.createdAt, verseKey: r.verseKey,
      scope: feedbackScope(r), wordKey: r.wordKey, wordText: r.wordText,
      source: r.source,
    }));
}

function isLive(
  records: RecognitionFeedbackRecord[], identity: string,
  legacy: Record<string, number> = {},
): boolean {
  return latestReports(records, legacy).get(identity)?.kind === 'dispute';
}

/**
 * Append a dispute (pure, append-only). Reporting the same word/ayah
 * again while it is already live is a no-op — history is kept, never
 * rewritten or piled up. The input array and any score/history
 * elsewhere are untouched.
 */
export function appendDispute(
  records: RecognitionFeedbackRecord[],
  input: Omit<RecognitionFeedbackRecord, 'schemaVersion' | 'id' | 'kind'> & { id?: string },
): RecognitionFeedbackRecord[] {
  const record: RecognitionFeedbackRecord = {
    ...input,
    scope: input.scope ?? (input.wordKey ? 'word' : 'ayah'),
    schemaVersion: AI_FEEDBACK_SCHEMA_VERSION,
    kind: 'dispute',
    id: input.id ?? makeFeedbackId(input.createdAt),
  };
  const v = validateFeedbackRecord(record);
  if (!v.ok) return records;
  if (isLive(records, reportIdentity(record))) return records;
  return [...records, record];
}

/**
 * Restore a report (pure, append-only): appends a 'confirm' event.
 * Nothing is ever deleted, so the dispute + restore both stay in
 * history. Restoring something not live is a no-op.
 */
export function appendConfirm(
  records: RecognitionFeedbackRecord[],
  input: Omit<RecognitionFeedbackRecord, 'schemaVersion' | 'id' | 'kind'> & { id?: string },
  legacy: Record<string, number> = {},
): RecognitionFeedbackRecord[] {
  const record: RecognitionFeedbackRecord = {
    ...input,
    scope: input.scope ?? (input.wordKey ? 'word' : 'ayah'),
    schemaVersion: AI_FEEDBACK_SCHEMA_VERSION,
    kind: 'confirm',
    id: input.id ?? makeFeedbackId(input.createdAt),
  };
  const v = validateFeedbackRecord(record);
  if (!v.ok) return records;
  if (!isLive(records, reportIdentity(record), legacy)) return records;
  return [...records, record];
}

/**
 * Undo the whole-ayah dispute for one ayah (pure). Kept name for
 * existing callers; v1.35 semantics append a confirm event instead
 * of deleting the dispute. History/score unaffected.
 */
export function removeDispute(
  records: RecognitionFeedbackRecord[], verseKey: string, now: number = Date.now(),
  legacy: Record<string, number> = {},
): RecognitionFeedbackRecord[] {
  return appendConfirm(records,
    { createdAt: now, source: 'studio', verseKey, scope: 'ayah' }, legacy);
}

/**
 * Ayah keys with a live WHOLE-AYAH dispute (new + legacy). Word
 * disputes are deliberately absent: they never hide the ayah from
 * revision. A later ayah-scope confirm clears an earlier dispute.
 */
export function disputedAyahKeys(
  records: RecognitionFeedbackRecord[],
  legacy: Record<string, number> = {},
): Set<string> {
  const out = new Set<string>();
  for (const r of latestReports(records, legacy).values()) {
    if (r.kind === 'dispute' && feedbackScope(r) === 'ayah') out.add(r.verseKey);
  }
  return out;
}

/** Word keys ("surah:ayah:word") with a live word-scope dispute. */
export function disputedWordKeys(
  records: RecognitionFeedbackRecord[],
): Set<string> {
  const out = new Set<string>();
  for (const r of latestReports(records).values()) {
    if (r.kind === 'dispute' && feedbackScope(r) === 'word' && r.wordKey) out.add(r.wordKey);
  }
  return out;
}

/** Drop whole-ayah-disputed ayahs from a recommendation list. */
export function filterDisputedKeys(keys: string[], disputed: ReadonlySet<string>): string[] {
  return keys.filter((k) => !disputed.has(k));
}

/** Drop whole-ayah-disputed ayahs from queue items carrying a `k`. */
export function excludeDisputed<T extends { k: string }>(items: T[], disputed: ReadonlySet<string>): T[] {
  return items.filter((i) => !disputed.has(i.k));
}

/**
 * Drop word-disputed words from a weak-word list (items carrying
 * surah/ayah and a 0-based wordIndex). Other words of the same ayah
 * stay — that is the point of word scope.
 */
export function excludeDisputedWords<
  T extends { surah: number; ayah: number; wordIndex?: number | null },
>(items: T[], disputedWords: ReadonlySet<string>): T[] {
  return items.filter((i) => typeof i.wordIndex !== 'number'
    || !disputedWords.has(`${i.surah}:${i.ayah}:${i.wordIndex + 1}`));
}

function writeFeedback(
  storage: StorageLike | null,
  records: RecognitionFeedbackRecord[],
  legacy: Record<string, number>,
): void {
  if (!storage) return;
  try {
    storage.setItem(AI_FEEDBACK_KEY, JSON.stringify(records));
    storage.setItem(LEGACY_DISPUTES_KEY, JSON.stringify(legacy));
  } catch {
    /* storage full/unavailable — in-memory result still returned */
  }
}

/**
 * Record a dispute on this device only. Only a WHOLE-AYAH dispute is
 * mirrored to the legacy store (older builds exclude the ayah); a
 * word dispute must never hide its ayah, so it is not mirrored.
 * Returns the whole-ayah disputed set after the write. No network,
 * no score/history mutation.
 */
export function recordDisputeLocally(
  input: Omit<RecognitionFeedbackRecord, 'schemaVersion' | 'id' | 'kind'>,
  storage: StorageLike | null = defaultStorage(),
): Set<string> {
  const scope = input.scope ?? (input.wordKey ? 'word' : 'ayah');
  const records = appendDispute(readFeedbackRecords(storage), { ...input, scope });
  const legacy = readLegacyDisputes(storage);
  if (scope === 'ayah' && !(input.verseKey in legacy)) legacy[input.verseKey] = input.createdAt;
  writeFeedback(storage, records, legacy);
  return disputedAyahKeys(records, legacy);
}

/**
 * Restore a report on this device only: appends a confirm event
 * (history kept). Whole-ayah restore also clears the legacy mirror
 * so older builds stop excluding it. With `wordKey`, restores only
 * that word's report; the ayah report (if any) stays live.
 */
export function restoreDisputeLocally(
  verseKey: string,
  storage: StorageLike | null = defaultStorage(),
  opts: { wordKey?: string; wordText?: string; now?: number; source?: FeedbackSource } = {},
): Set<string> {
  const legacy = readLegacyDisputes(storage);
  const records = appendConfirm(readFeedbackRecords(storage), {
    createdAt: opts.now ?? Date.now(),
    source: opts.source ?? 'studio',
    verseKey,
    scope: opts.wordKey ? 'word' : 'ayah',
    ...(opts.wordKey ? { wordKey: opts.wordKey } : {}),
    ...(opts.wordText ? { wordText: opts.wordText } : {}),
  }, legacy);
  if (!opts.wordKey) delete legacy[verseKey];
  writeFeedback(storage, records, legacy);
  return disputedAyahKeys(records, legacy);
}

/** Undo a whole-ayah dispute on this device only (confirm event). */
export function removeDisputeLocally(
  verseKey: string,
  storage: StorageLike | null = defaultStorage(),
): Set<string> {
  return restoreDisputeLocally(verseKey, storage);
}

/** Current whole-ayah disputed set from storage (new + legacy). */
export function readDisputedAyahKeys(storage: StorageLike | null = defaultStorage()): Set<string> {
  return disputedAyahKeys(readFeedbackRecords(storage), readLegacyDisputes(storage));
}

/** Current word-disputed set from storage. */
export function readDisputedWordKeys(storage: StorageLike | null = defaultStorage()): Set<string> {
  return disputedWordKeys(readFeedbackRecords(storage));
}

/** Live reports from storage, newest first (reported list UI). */
export function readLiveReports(storage: StorageLike | null = defaultStorage()): LiveReport[] {
  return liveReports(readFeedbackRecords(storage), readLegacyDisputes(storage));
}

/* ---------------- diagnostics summaries (pure) ---------------- */

function quantile(sorted: number[], q: number): number {
  const p = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)));
  return sorted[p];
}

export interface LagSummary { medianMs: number; p95Ms: number; n: number }

/** Median/p95 of lag samples (ms). Null when there is no real data. */
export function summarizeLag(samplesMs: number[]): LagSummary | null {
  const s = samplesMs.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (!s.length) return null;
  return { medianMs: quantile(s, 0.5), p95Ms: quantile(s, 0.95), n: s.length };
}

export type DeviceTier = 'low' | 'mid' | 'high' | 'unknown';

/**
 * Rough device capability tier from what the browser exposes.
 * An estimate for labelling diagnostics only — never a gate on
 * features and never a claim about a specific phone model.
 */
export function deviceTier(env: { deviceMemoryGb?: number; hardwareConcurrency?: number; saveData?: boolean }): DeviceTier {
  const mem = env.deviceMemoryGb;
  const cores = env.hardwareConcurrency;
  if (mem === undefined && cores === undefined) return 'unknown';
  if ((mem !== undefined && mem <= 2) || (cores !== undefined && cores <= 2)) return 'low';
  if ((mem === undefined || mem >= 6) && (cores === undefined || cores >= 8)) return 'high';
  return 'mid';
}

export type AudioHealthLabel = 'not-tested' | 'good' | 'quiet' | 'clipping' | 'noisy';

/** Label measured capture health. Thresholds mirror mic-monitor copy. */
export function audioHealthLabel(i: {
  framesSeen: number;
  peakDb: number | null;
  noiseFloorDb: number | null;
  clipFrames: number;
}): AudioHealthLabel {
  if (!i.framesSeen || i.peakDb === null) return 'not-tested';
  if (i.clipFrames > 0) return 'clipping';
  if (i.peakDb < -50) return 'quiet';
  if (i.noiseFloorDb !== null && i.noiseFloorDb > -34) return 'noisy';
  return 'good';
}

/* ---------------- reliability model interface ---------------- */

/**
 * Feature vector for a future "was this recognition reliable?"
 * classifier. Fixed order — training scripts must use the same.
 */
export const RELIABILITY_FEATURES = [
  'lagP50Ms', 'lagP95Ms', 'peakDb', 'noiseFloorDb', 'snrDb',
  'tierFull', 'wordFlagged',
] as const;

export function reliabilityFeatures(r: {
  lagP50Ms?: number | null;
  lagP95Ms?: number | null;
  peakDb?: number | null;
  noiseFloorDb?: number | null;
  engineTier?: EngineTierLabel;
  wordStatus?: string;
}): number[] {
  const lag50 = r.lagP50Ms ?? 600;
  const lag95 = r.lagP95Ms ?? 1200;
  const peak = r.peakDb ?? -30;
  const floor = r.noiseFloorDb ?? -55;
  return [
    lag50,
    lag95,
    peak,
    floor,
    peak - floor,
    r.engineTier === 'full' ? 1 : 0,
    r.wordStatus && r.wordStatus !== 'correct' ? 1 : 0,
  ];
}

export interface ReliabilityPrediction {
  /** 0..1, higher = recognition more likely reliable. Unproven. */
  pReliable: number;
  modelId: string;
  /** Always true until a model is trained+validated on real data. */
  unproven: true;
}

export interface ReliabilityModel {
  id: string;
  version: string;
  predict(features: number[]): ReliabilityPrediction;
}

/**
 * Local prototype: hand-set logistic weights, NOT trained on real
 * recitation. Exists so the interface, evaluation tooling and
 * training script have something concrete to exercise offline.
 * Behind AI_RELIABILITY_FLAG (default off); no UI enables it and
 * nothing in the app consumes its output.
 */
export const LOCAL_PROTOTYPE_MODEL: ReliabilityModel = {
  id: 'local-prototype-logreg',
  version: '0.0.1-synthetic-weights',
  predict(features: number[]): ReliabilityPrediction {
    // Normalised, invented weights (see docs/ai-foundation/README.md).
    const [lag50, lag95, peak, , snr, tierFull, flagged] = features;
    const z =
      0.6
      - 0.0012 * Math.max(0, lag50 - 300)
      - 0.0006 * Math.max(0, lag95 - 700)
      - 0.04 * Math.max(0, -45 - peak)
      + 0.03 * Math.min(40, Math.max(0, snr))
      + 0.2 * tierFull
      - 0.8 * flagged;
    const p = 1 / (1 + Math.exp(-z));
    return { pReliable: Math.min(0.99, Math.max(0.01, p)), modelId: this.id, unproven: true };
  },
};

/** Flag check: only an explicit developer-set '1' enables it. */
export function isAiReliabilityEnabled(storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return AI_RELIABILITY_FLAG_DEFAULT;
  try {
    return storage.getItem(AI_RELIABILITY_FLAG_KEY) === '1';
  } catch {
    return AI_RELIABILITY_FLAG_DEFAULT;
  }
}

/**
 * Predict only when the developer flag is on; otherwise null.
 * Callers must treat null (the normal case) as "no AI opinion" and
 * fall back to the existing frozen behaviour unchanged.
 */
export function predictReliability(
  input: Parameters<typeof reliabilityFeatures>[0],
  storage: StorageLike | null = defaultStorage(),
  model: ReliabilityModel = LOCAL_PROTOTYPE_MODEL,
): ReliabilityPrediction | null {
  if (!isAiReliabilityEnabled(storage)) return null;
  return model.predict(reliabilityFeatures(input));
}

/* ---------------- synthetic dataset (labelled, unproven) ---------------- */

/** Deterministic PRNG so samples/evals are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * SYNTHETIC feedback records for offline pipeline experiments.
 * Distributions and the label rule are invented; accuracy on real
 * recitation is unproven. Every record is marked synthetic in both
 * `synthetic` and `source`, and validation rejects mismatches.
 */
export function generateSyntheticFeedback(n: number, seed = 134): RecognitionFeedbackRecord[] {
  const rand = mulberry32(seed);
  const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5; // ~[-1,1]
  const out: RecognitionFeedbackRecord[] = [];
  for (let i = 0; i < n; i++) {
    const tierFull = rand() < 0.25;
    const lagP50Ms = Math.max(60, Math.round(420 + gauss() * 320 + (tierFull ? 120 : 0)));
    const lagP95Ms = lagP50Ms + Math.max(40, Math.round(380 + gauss() * 360));
    const peakDb = Math.round((-22 + gauss() * 14) * 10) / 10;
    const noiseFloorDb = Math.round((-52 + gauss() * 13) * 10) / 10;
    const flagged = rand() < 0.3;
    // Invented latent rule + noise. NOT a measured relationship.
    const latent =
      -0.2
      - 0.0016 * Math.max(0, lagP50Ms - 300)
      - 0.0008 * Math.max(0, lagP95Ms - 700)
      - 0.05 * Math.max(0, -45 - peakDb)
      + 0.035 * Math.min(40, Math.max(0, peakDb - noiseFloorDb))
      - (flagged ? 0.9 : 0)
      + gauss() * 1.8;
    const label: 0 | 1 = latent > 0 ? 1 : 0;
    out.push({
      schemaVersion: AI_FEEDBACK_SCHEMA_VERSION,
      id: `synthetic-${seed}-${i}`,
      createdAt: 0,
      kind: label === 1 ? 'confirm' : 'dispute',
      source: 'synthetic',
      verseKey: `${1 + Math.floor(rand() * 114)}:${1 + Math.floor(rand() * 20)}`,
      wordStatus: flagged ? 'wrong' : 'correct',
      originalScore: Math.round(rand() * 100),
      engineTier: tierFull ? 'full' : 'lite',
      lagP50Ms,
      lagP95Ms,
      peakDb,
      noiseFloorDb,
      synthetic: true,
      label,
    });
  }
  return out;
}
