import { PendingSpans, PassageCheck } from './recitation-evidence';
import {qalam150} from './qalam150';
/**
 * app/hifz/lib/tilawa.ts — Engine adapter for the recitation coach.
 *
 * A small interface hiding the Tilawa engine (`@tilawa/core`, MIT, on-device)
 * so the coach never touches engine internals and the engine can be swapped
 * later (research §7 step 2 fallback: in-browser Whisper) without touching
 * the UI.
 *
 * LOADING RULES (spec §6 performance budget):
 *  - The engine is loaded via dynamic `import()` inside
 *    `loadEngine()` — never in the first-paint bundle. The reader
 *    warms it at idle only (lib/engine-idle-warm.ts: after the page
 *    is interactive, inside requestIdleCallback, deferred during
 *    scroll/zoom; lite bundled, full only when already cached);
 *    a tap before the warm finishes joins the same load behind the
 *    30 s in-tap buffer and the staged preparing state.
 *  - `onnxruntime-web` is therefore never in the first-paint bundle.
 *  - Model tiers: `lite` (25 MB, `tilawa-v3-lite-c16-l256-int8@1`,
 *    bundled in the app) and `full` (68 MB,
 *    `tilawa-v3-full-c16-l256-int8@1`, downloaded once). LITE is the
 *    default everywhere (Mehran's 2026-12-14 decision, reversing
 *    his 2026-12-10 full-default pick — identical A/B scores, and
 *    lite works offline immediately with no 68 MB first-use
 *    download). Full is an explicit Settings choice only
 *    (lib/engine-tier.ts): `loadEngine()` defaults to
 *    `readEngineTierChoice()` (stored choice, else
 *    `ENGINE_TIER_POLICY` = `'lite'`) and every call site passes
 *    `readEngineTierChoice()`, so `tier: 'auto'` (which would let
 *    Tilawa pick by device) is never used.
 *    `onnxruntime-web` is pinned to 1.30.0 because that is the
 *    version Tilawa hosts its WASM runtime for at tilawa.dev (verified:
 *    tilawa.dev/v3/runtime/ort/1.30.0/ hosts the jsep pair); a newer ORT
 *    would fail to load its WASM files.
 *  - Downloads report progress (`onProgress`) and are cancellable via
 *    `AbortSignal`. Files are cached by the Cache API after the first
 *    download, so repeat visits are near-instant and the coach can work
 *    offline once cached.
 *
 * WHAT THE ENGINE GIVES US (Tilawa 2.4.0, `@tilawa/core/web`):
 *  - `createTilawa({ tier, onProgress, signal, telemetry: false })` →
 *    `Tilawa` (telemetry is ON by default from 2.3.0; we always pass
 *    `false` — see loadEngine).
 *  - `startMemorization({ surah, fromAyah, toAyah })` — a declared-passage
 *    session: the tracker stays inside the passage and `position` events
 *    carry the word the reciter should be on (`expected`).
 *  - `position` events: `observed[0].word` = { surah, ayah, word } (1-based
 *    word index inside the ayah) + `confidence`; `state` locked/acquiring/…
 *  - `checker` events: confirmed mistakes — `wrong_word`, `omitted_word`,
 *    `added_word`, `skipped_passage` — with `location` { surah, ayah, word }
 *    and `confidence`. Suspected mistakes that self-correct become
 *    `resolved` and are NOT counted (policy `countSelfCorrections: false`).
 *  - `listen(session, { onLevel })` — mic → session, with a live dBFS level
 *    callback for the meter. Rejects with `MicrophoneError` (`denied` /
 *    `unavailable` / `insecure-context`). On mobile the mic MUST be
 *    prepared first, synchronously in the tap, via
 *    `engine.prepareMicrophone()` and passed as `prepared` — otherwise the
 *    AudioContext is created after the permission prompt, outside the
 *    gesture, and can stay suspended with zero audio reaching the model
 *    (2026-11-22 "no voice" bug; see PreparedMicCapture).
 *  - `session.mistakes()` — confirmed mistakes at the end of a take.
 *  - `session.getAudioHealth()` — capture vs tracker telemetry: whether
 *    the mic actually delivered sound (`levelCallbacks`, `everAudible`)
 *    vs whether the tracker followed words (`positionEvents`,
 *    `everLocked`). `noSpeech` alone never proves the mic heard nothing.
 *
 * MAPPING TO THE COACH'S WORD MODEL (spec §3/§8):
 *  - correct: a word the tracker observed (locked position) and the checker
 *    never flagged.
 *  - wrong: checker `wrong_word` at that location ("Check this word" in UI).
 *  - missed: checker `omitted_word` / `skipped_passage` CONFIRMED at that
 *    location. Nothing else is ever `missed`: a word the tracker simply
 *    never observed — even one later words were observed past — is
 *    `not-reached`, never a definite error (Phase 1: the "went past"
 *    inference is gone; only a confirmed checker flag makes a miss).
 *  - not-reached: words after the last observed word (partial recitation —
 *    research §5 step 2.6). Never shown as missed. Words BEFORE the start
 *    anchor (lib/recitation-anchor.ts) are also not-reached — the reciter
 *    started after them, so they were never attempted, however the checker
 *    flagged them (Mehran, 2026-11-26).
 *  - uncertain (Phase 1, mic upgrade): the checker flagged the word and
 *    then doubted it (`uncertain` — too unclear to judge), or flagged it
 *    before the anchor where the alignment is too weak to say which word
 *    was wrong. Shown neutrally (amber, "not sure — try this word
 *    again"), never as a definite error, never in the mistake log, never
 *    touching the streak.
 *  - self-corrected (v1.17): the checker flagged the word and the
 *    reciter then said it right (`resolved` — a self-correction or a
 *    recovered skip). This is NOT uncertain: the word was genuinely
 *    recited correctly, so it counts as correct/reached, lights green,
 *    and is no longer outstanding. (v1.16 conflated resolved with
 *    uncertain, so a corrected word stayed amber forever.)
 *  - provisional (v1.17, live only): a suspected omission the reciter
 *    has read past (`due`) — shown as a word still owed, taken down
 *    when it ends resolved/uncertain/confirmed. Never in a final
 *    result, never saved, never counted.
 *  - withdrawn (v1.17, live only): the tracker took back a word it had
 *    shown (declared-start move) — the UI un-lights it and the final
 *    result calls it not-reached unless it is recited again.
 *  - The adapter NEVER emits tajweed labels, scores or rule names. Tilawa's
 *    pronunciation error classes exist in the engine but are gated behind
 *    the opt-in pronunciation policy (default off in 2.4), which this
 *    adapter never enables, so they are never surfaced. Measured
 *    2026-12-02: both shipped model manifests (`tilawa-v3-lite-c16-l256-int8` and
 *    `tilawa-v3-full-c16-l256-int8`, `models-v3.json`) list ONLY the four memorization
 *    classes as `supported`, so `short_vowel` — the class a pure
 *    vowel-only (tashkeel) error would need — cannot fire on this model
 *    version, and the adapter never populates a heard word for the
 *    harakat-strict comparison to compare against. See the coach for the
 *    removed dead branch.
 *  - Pause: Tilawa has no session pause. The adapter's `pause()` suspends
 *    the prepared AudioContext (no frames reach the tracker, so the
 *    audio-delivered session clock stops) and `resume()` resumes it.
 *
 * PRIVACY: audio is processed on-device by the ONNX model and never leaves
 * the device. No audio is stored — the coach keeps word references only.
 */

// Type-only imports: erased at compile time, so they add nothing to the bundle.
import type {
  CheckerEvent,
  EngineEvent,
  ModelStorage,
  PositionEvent,
  Tilawa,
  TilawaSession,
  WordRef,
} from '@tilawa/core';
import type { Microphone, PreparedMicrophone } from '@tilawa/core/web';
import { t as translate } from './i18n';
import { splitSpokenWords } from './alignment';
import { alignWordLists, type WordAlignment } from './word-numbering';
import {
  AnchorTracker, ANCHOR_MIN_CONFIDENCE, classifyImproved, spanIsClean,
  resolvedCreditLock, mergeDecisionImproved, reanalysisWindowRange,
  type MicVariant, type WordEvidence,
  omissionSpanWords, rankRecoveryHypotheses, recoveryWinner, needsSecondPass,
  computeAliasHorizons, pendingGreenGate, suspectedPendingDeletion,
  provisionalAnchorIndex, headCertV2Decision, headCertFirstLockSpanDecision,
  PENDING_GREEN_MIN_DELAY_MS,
} from './recitation-anchor';
import { ResumeEvidence } from './resume-evidence';
import { reconcile147 } from './reconcile147';
import { phoneRows } from '../data/mic-phones';
import { PositionGuard, omissionLength } from './position-guard';
export type { MicVariant, WordEvidence };
import { capturePipe, ungraded } from './live-pipe';
import { Pcm16Downsampler, TAKE_SAMPLE_RATE } from './pcm-wav';
import type { StopStage } from './mic-state';
import { planLongReviewWindows, planReanalysisFeed, routeCheckerEvent, windowsCoverage, type CoachMode } from './recitation-studio';
import { shouldShowTracking, checkGapIndices, lagDiagnostics } from './v130-core';
export type { CoachMode };
import {
  ENGINE_TIER_POLICY,
  TILAWA_CACHE_NAME,
  readEngineTierChoice,
} from './engine-tier';

export { ENGINE_TIER_POLICY, TILAWA_CACHE_NAME };

export type EngineTier = 'auto' | 'full' | 'lite';

/**
 * THE tier policy (B-12, v1.7; flipped v1.12): `ENGINE_TIER_POLICY`
 * lives in lib/engine-tier.ts (re-exported above) so Settings can
 * read/write the choice without importing this adapter. It is
 * `'lite'` — Mehran's 2026-12-14 decision reversing the 2026-12-10
 * full default (v3 A/B: identical scores; lite is bundled and
 * works offline immediately, full costs a 68 MB first-use
 * download). Full loads only when the user explicitly chose it in
 * Settings. Every call site (RecitationCoach, ReaderScreen,
 * VoiceTool, Diagnostics; talqin embeds the coach) passes
 * `readEngineTierChoice()`, and `loadEngine()` defaults to it, so
 * no caller can silently drift to `'auto'` or a stale literal. Do
 * NOT change the default tier without his call: it is a product
 * decision, not a loading fix (B-2).
 */

/** CDN base for the full tier (never bundled: 68 MB would breach Play's 150 MB AAB cap). */
export const TILAWA_CDN_ASSET_BASE = 'https://tilawa.dev/v3/';
/** Path of the bundled lite assets inside the app (`public/tilawa/v2/`). */
export const TILAWA_LOCAL_ASSET_PATH = '/tilawa/v2/';

/**
 * Resolve the asset base for one tier (B-1, v1.7). Evaluated lazily at
 * call time, in the browser — never at module scope (`window` is
 * undefined during SSR).
 *
 *  - `full`: always the Tilawa CDN — the 68 MB full model is not
 *    bundled (see above) and downloads on first use, then caches.
 *  - `lite`: the bundled copy when running in the Capacitor app
 *    (origin `https://localhost`, so the base is
 *    `https://localhost/tilawa/v2/` — model, reference and ORT wasm
 *    all ship in the APK). Anywhere else, a build-time
 *    `NEXT_PUBLIC_TILAWA_ASSET_BASE` when baked in, else the CDN
 *    default. This replaces the v1.6 behaviour, where the lite branch
 *    read the env var at runtime, the var was never baked into the
 *    build, and the "bundled" lite tier silently loaded from the CDN
 *    — first-use offline coach was impossible.
 *  - `auto`: the CDN — the effective tier is only known inside the
 *    SDK, so the localhost base (lite files only) could 404 a full
 *    load. No caller passes `'auto'` (see ENGINE_TIER_POLICY).
 */
export function resolveTilawaAssetBase(tier: EngineTier): string {
  if (tier === 'full') return TILAWA_CDN_ASSET_BASE;
  if (tier === 'lite' && typeof window !== 'undefined') {
    const origin = window.location.origin;
    // Packaged app: Capacitor bridge present (origin https://localhost
    // in production). Keying on the bridge, not the exact origin
    // string, keeps the bundled lite model local even if the WebView
    // origin ever gains a port — lite default must never hit the CDN.
    const inApp = typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined';
    if (inApp || origin === 'https://localhost') {
      return new URL(TILAWA_LOCAL_ASSET_PATH, origin).href;
    }
  }
  const baked = process.env.NEXT_PUBLIC_TILAWA_ASSET_BASE;
  if (baked) return baked.endsWith('/') ? baked : `${baked}/`;
  return TILAWA_CDN_ASSET_BASE;
}

export interface EngineLoadProgress {
  /** 'model' | 'reference' | 'warmup' | 'done' (Tilawa load stages + completion). */
  stage: EngineLoadStage;
  /** 0..1 within the current stage (alias: `fraction`, kept for existing renderers). */
  fraction: number;
  /** 0..1 within the current stage. */
  stageFraction: number;
  /**
   * 0..1 overall for the whole load: byte-weighted across model +
   * reference (0..0.9) and warmup (0.9..1.0). NEVER decreases across
   * events — including across a lite-fallback retry (B-7). The `done`
   * event carries 1.
   */
  overallFraction: number;
  loaded: number;
  total: number;
  fromCache: boolean;
  /** The tier this event is loading (`'lite'` during a fallback retry). */
  tier: EngineTier;
  /** Human-readable size label for the tier being downloaded. */
  tierLabel: string;
  /** True once the load has fallen back from full to the bundled lite tier (B-5). */
  downgraded?: boolean;
}

export interface LoadEngineOptions {
  onProgress?: (p: EngineLoadProgress) => void;
  /** Default: the user's Settings choice, else ENGINE_TIER_POLICY ('lite'). */
  tier?: EngineTier;
  /** Cancels THIS caller's wait; loadEngine then rejects with an
   * AbortError. The shared download itself is cancelled only when
   * no interested caller remains (see joinSharedLoad). */
  signal?: AbortSignal;
}

/** Load stages, including the terminal `done` event loadEngine emits on success. */
export type EngineLoadStage = 'model' | 'reference' | 'warmup' | 'done';

/** Stable cause classes for a load failure (B-15, v1.7). */
export type EngineLoadErrorKind = 'network' | 'storage' | 'integrity' | 'provider' | 'unknown';

/**
 * App-level load error (B-15, v1.7): every non-abort failure from
 * `loadEngine()` is thrown as this, so callers never have to guess
 * from the message. Shape (the loader contract):
 * `{ stage: 'model'|'reference'|'warmup'|'done', kind:
 * 'network'|'storage'|'integrity'|'provider'|'unknown', cause }`.
 * The `stage` comes from the thrown error itself (the SDK wraps load
 * failures as `TilawaLoadError(stage, …)`) — never from the last
 * progress event, which can be the stage that *finished* while a
 * concurrent stage failed (B-7). The UI copy mapping (which headline
 * + action each kind gets) lives with the UI, not here.
 */
export class EngineLoadError extends Error {
  readonly stage: EngineLoadStage;
  readonly kind: EngineLoadErrorKind;
  readonly cause: unknown;
  constructor(stage: EngineLoadStage, kind: EngineLoadErrorKind, cause: unknown) {
    const message = cause instanceof Error ? cause.message : String(cause);
    super(`Engine load failed at stage "${stage}" (${kind}): ${message}`);
    this.name = 'EngineLoadError';
    this.stage = stage;
    this.kind = kind;
    this.cause = cause;
  }
}

/** True for an abort (DOM AbortError, or an Error named AbortError). Aborts are rethrown as-is, never classified. */
export function isEngineAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

/**
 * Map any load failure to the stable {@link EngineLoadError} shape
 * (B-15). Classification order matters: integrity first (a checksum
 * failure is not a network failure), then provider (ORT could not run
 * the model — a `warmup` failure, not a download failure), then
 * storage (Cache API / quota), then network.
 */
export function classifyLoadError(err: unknown, fallbackStage: EngineLoadStage = 'model'): EngineLoadError {
  if (err instanceof EngineLoadError) return err;
  const rawStage = (err as { stage?: unknown } | null)?.stage;
  let stage: EngineLoadStage =
    rawStage === 'model' || rawStage === 'reference' || rawStage === 'warmup' ? rawStage : fallbackStage;
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  const text = `${name} ${message}`;
  let kind: EngineLoadErrorKind;
  if (
    name === 'ModelIntegrityError' ||
    /checksum mismatch|truncated|larger than the expected/i.test(message)
  ) {
    kind = 'integrity';
  } else if (name === 'ModelBudgetError') {
    kind = 'storage';
  } else if (/no onnxruntime-web provider could run the model/i.test(message)) {
    kind = 'provider';
    stage = 'warmup';
  } else if (/QuotaExceededError|SecurityError|cache api|storage|quota/i.test(text)) {
    kind = 'storage';
  } else if (
    name === 'TypeError' ||
    /failed to fetch|networkerror|network|fetch|ERR_|timed out|offline|HTTP \d{3}|status \d{3}/i.test(text)
  ) {
    kind = 'network';
  } else {
    kind = 'unknown';
  }
  // No explicit stage from the SDK and the message names the
  // reference asset: the failure was the reference, not the model.
  if (rawStage === undefined && /reference\/ref-v3\.json/i.test(message)) stage = 'reference';
  return new EngineLoadError(stage, kind, err);
}

/** One expected word, as the coach passes it in. */
export interface ExpectedAyah {
  surah: number;
  ayah: number;
  /** Display text (Uthmani or Indo-Pak — both normalise the same way). */
  text: string;
  /**
   * Uthmani ayah text — the REF side. The adapter's word list is
   * built from this (splitSpokenWords), never from the display text:
   * the engine's numbering is Uthmani spoken, and the display
   * (Indo-Pak) list can differ in word breaks. Both callers already
   * fetch it (ReciteClient fetches text_uthmani; the reader's
   * pageExpected is built from Uthmani words). When absent, falls
   * back to `text` (word-numbering fix, 2026-11-30).
   */
  uthmaniText?: string;
}

export type CoachWordStatus =
  | 'correct'
  | 'missed'
  | 'wrong'
  | 'extra'
  | 'not-reached'
  | 'uncertain'
  /** Checker `resolved`: flagged, then genuinely corrected/recovered.
   *  Counts as correct; never outstanding, never uncertain (v1.17). */
  | 'self-corrected'
  /** Live only: a `due` suspected omission, still owed (v1.17). */
  | 'provisional'
  /** Live only: tracker withdrew a shown word (v1.17). */
  | 'withdrawn'
  /** Live only v1.30: blue tracking pending — no credit/mastery. */
  | 'tracking';

export interface WordEvent {
  /**
   * 0-based REF rank inside its ayah (engine word number - 1).
   * Uthmani SPOKEN numbering — pause marks excluded (word-numbering
   * fix, 2026-11-30). Never a whitespace-token index.
   */
  wordIndex: number;
  surah: number;
  ayah: number;
  /** 1-based word index inside the ayah (Tilawa's WordRef.word). */
  word: number;
  status: CoachWordStatus;
  /** Tracker/checker confidence 0..1, when the engine reported one. */
  confidence?: number;
  /** Display form of the expected word (Uthmani). */
  display: string;
  /**
   * 0-based rank in the DISPLAY (caller) text's spoken list, or null
   * when the REF word has no 1:1 display partner (a split/merge —
   * highlight the whole partner set, see lib/word-numbering.ts).
   * The display list is the caller's `text`; the REF list is
   * `uthmaniText`. Identical when both are Uthmani.
   */
  displayIndex?: number | null;
  /**
   * True for every LIVE event (v1.17): live lights are provisional —
   * the checker/tracker can still revise them (a flag, a resolution, a
   * withdrawal) — and only the stop() result is final. Final-result
   * words never carry this flag.
   */
  provisional?: boolean;
  /** v1.30 omission group: single feedback for span. */
  feedbackGroup?: string;
}

export interface SessionWordResult extends WordEvent {
  heard?: string;
  /** v1.29: a hint revealed this word — assisted, never mastery. */
  helped?: boolean;
  /** v1.29: approximate take-audio clip bounds (ms), when timed. */
  clipStartMs?: number;
  clipEndMs?: number;
  /** v1.30 interior gap: uncertain, check/compare, never upgraded. */
  checkGap?: boolean;
  /** v1.35 evidence behind the status (direct lock vs span membership
   * vs resolved+lock vs checker flag). Merge rules read this so span
   * membership alone can never masquerade as a direct lock. */
  evidence?: WordEvidence;
}

export interface PronunciationNote {
  id: string;
  errorClass: string;
  location: { surah: number; ayah: number; word: number };
  timeMs: number;
}

export interface SessionResult {
  interrupted?:boolean;
  words: SessionWordResult[];
  /** Words heard correctly / words the reciter reached. */
  correctCount: number;
  reachedCount: number;
  missedCount: number;
  /** Added words the checker confirmed (added_word) — never counted as missed. */
  extraCount: number;
  /**
   * Words the checker flagged and then doubted (`uncertain` only —
   * `resolved` is self-corrected, see selfCorrectedCount), or flagged where the
   * alignment is too weak to trust — shown neutrally as "uncertain",
   * never as a definite error and never in the mistake log.
   * (Phase 1, mic upgrade.)
   */
  uncertainCount: number;
  /** Words flagged then genuinely corrected/recovered (checker
   *  `resolved`). Included in correctCount and reachedCount; never
   *  in missedCount/uncertainCount or the mistake log (v1.17). */
  selfCorrectedCount: number;
  /**
   * True when the attempt was too unclear to trust per-word colours.
   * Phase 1 (mic upgrade): fires ONLY when genuinely nothing was heard
   * — zero locked observations AND zero ambiguous cover — never when
   * words lit green live. A take with partial coverage or low quality
   * is reported per-word instead of discarded as one banner.
   */
  unclear: boolean;
  /**
   * Passage index of the start anchor — the first lock's clean span
   * start once the 3-run confirms the take (the span is the tracker's
   * committed match, so it is where the recitation began), else the
   * first word of the first run of >= 3 consecutive trustworthy
   * locked observations, else the first-locked fallback at stop — or
   * null when the take never locked and the short-ayah fallback did
   * not fire. Logged by the UI so a phone test can prove where the
   * anchor landed. 0 on a from-the-top take when the head
   * certification fires (1:1 recited) or the lock's span starts at
   * the head; on clean audio the first lock lands 1–9 s in, so
   * without a clean span the anchor is usually a few words past the
   * true start and the words before it are `not-reached`, never
   * `missed` (except a confirmed skip the tracker demonstrably
   * passed over — see preAnchorFlagStands() in the adapter).
   */
  anchorIndex: number | null;
  /** "surah:ayah:word" key of the anchor word, or null (see anchorIndex). */
  anchorKey: string | null;
  /** True when the tracker observed no expected word at all. NOTE: this
   * does NOT by itself mean the microphone heard nothing — see
   * `micHeardAudio` / `audioHealth`. A take can have noSpeech=true while
   * the mic clearly heard the recitation (tracker never locked, take too
   * short, recitation too quiet for the model). The UI must never render
   * "we didn't hear anything" from noSpeech alone. Since 2026-11-27
   * (H2) only LOCKED observations count here: a take the tracker
   * followed only in `ambiguous` has noSpeech=true and unclear=true.
   */
  noSpeech: boolean;
  /**
   * True when the microphone demonstrably heard sound during the take:
   * at least AUDIBLE_CALLBACKS_MIN level callbacks louder than
   * AUDIBLE_DBFS. When noSpeech=true and micHeardAudio=true, the mic
   * worked and the TRACKER failed to follow — a different problem with a
   * different message. When both are false, the mic captured nothing.
   */
  micHeardAudio: boolean;
  /** Raw capture/tracker telemetry behind micHeardAudio (see AudioHealth). */
  audioHealth: AudioHealth;
  /**
   * True when the tracker followed words OUTSIDE the declared passage
   * (e.g. the reciter said a different ayah) while observing none of the
   * expected words. The UI can then say "that didn't sound like this ayah"
   * instead of showing per-word colours.
   */
  trackedElsewhere: boolean;
  /** Confirmed checker mistakes, raw (for the mistake log). */
  mistakes: CheckerEvent[];
  /** Session audio clock at stop, ms. */
  durationMs: number;
  /**
   * First-lock detail (mic round 2, Job 0/Job 3): the take's first
   * lock, with its committed span's per/confidence and how many
   * passage words sat before the first locked word (the acquisition
   * context). Null when the take never locked.
   */
  firstLock?: {
    timeMs: number;
    wallMs: number;
    spanPer: number | null;
    spanConf: number | null;
    span: string | null;
    wordsBefore: number | null;
  } | null;
  /**
   * Tap → capture → first-event → first-lock latency splits, ms
   * (mic round 2, Job 3), all on the same performance.now() clock.
   * firstSample is approximated by the first mic level callback
   * (the first audio the worklet delivered). Null fields mean the
   * event never happened on this take.
   */
  latency?: {
    tapToFirstSampleMs: number | null;
    firstSampleToFirstPositionMs: number | null;
    firstSampleToFirstLockMs: number | null;
    tapToFirstLockMs: number | null;
    tapToListenMs: number | null;
  } | null;
  /**
   * The take itself, as 16 kHz mono 16-bit PCM (Phase 2, mic
   * upgrade) — the audio the engine heard, recorded via the
   * worklet tap from the moment the mic was prepared, so cold first
   * takes save audio too (the old MediaRecorder path emitted zero
   * chunks exactly then). Null when the take had no mic capture
   * (file-driven session) or the tap captured nothing. The caller
   * encodes it (lib/pcm-wav) and persists it ONLY when
   * settings.saveAudio is on — the adapter never stores audio.
   */
  takeRecording: TakeRecording | null;
  /**
   * Post-stop re-analysis report (mic fix, 2026-12-07): the take's
   * recorded audio was re-analysed after stop and the final result
   * above already includes any words it recovered. Absent on results
   * built before this fix, and on file-driven sessions (no take
   * recording — see ReanalysisReport.skippedReason).
   */
  reanalysis?: ReanalysisReport;
  /** v1.29 Studio: mode this take ran in. Follow takes never count as mastery. */
  coachMode?: CoachMode;
  followOnly?: boolean;
  /** v1.29 pronunciation beta notes — separate, never word status. */
  pronunciationNotes?: PronunciationNote[];
  /** v1.29 live lag samples (delivered-audio ms minus event ms). */
  lagMs?: number[];
  diagnostics?: {p50:number|null;p95:number|null;peakDb:number|null;startKey:string|null;n:number};
  repeats?: number;
  /** One mic only: always 'original' when present (kept in the
   * result shape so saved/diagnostic records stay readable). */
  micVariant?: MicVariant;
  /** Final classification failed and the pre-classification rules
   * were used for this result (safe internal fallback). */
  gradingFallback?: boolean;
  /** WS4 stop timing: first live result / final, ms from stop(). */
  stopTiming?: { ackMs: number | null; firstResultMs: number | null; finalMs: number | null };
  /** WS7 capture-loss word keys (never missed). */
  captureLossKeys?: string[];
}

/**
 * One take's recorded audio (Phase 2, mic upgrade): the mic stream
 * downsampled to the 16 kHz the engine hears, 16-bit mono PCM.
 * About 1.9 MB per minute, so replay and any re-analysis use the
 * same audio the model heard. Paused time is never recorded — the
 * tap worklet stops pulling frames while the context is suspended,
 * so durationMs counts recited audio only.
 */
export interface TakeRecording {
  /** 16 kHz mono PCM, 16-bit. */
  samples: Int16Array;
  /** Always 16000. */
  sampleRate: typeof TAKE_SAMPLE_RATE;
  /** Recorded audio length, ms (excludes paused time). */
  durationMs: number;
  /** True when the take ran past TAKE_RECORD_MAX_MS and the tail was dropped. */
  truncated: boolean;
}

/**
 * Mic-capture health for one take, measured from Tilawa's own `onLevel`
 * callbacks (live dBFS from the raw worklet frames, BEFORE any resampling
 * or tracker work) and from the tracker's position events.
 *
 * This is what separates the two failure modes the old `noSpeech` flag
 * conflated (2026-11-22 bug: "We didn't hear anything" shown while the
 * user was reciting aloud):
 *  - CAPTURE failure: `levelCallbacks === 0` — the AudioWorklet never
 *    delivered a frame, so no audio reached the model at all (typically a
 *    suspended AudioContext — see prepareMicrophone() below).
 *  - TRACKER failure: `everAudible === true` but no position event ever
 *    observed an expected word — the mic heard the recitation, the model
 *    did not follow it (too short / too quiet / never locked).
 */
export interface AudioHealth {
  /** `onLevel` callbacks received (about one per 20 ms while the worklet
   * runs). 0 means the worklet never delivered a frame — capture is dead
   * even though permission was granted. */
  levelCallbacks: number;
  /** Loudest mic level seen, dBFS. Digital silence reports about -120. */
  maxLevelDb: number;
  /** Callbacks louder than AUDIBLE_DBFS. */
  audibleCallbacks: number;
  /** True when the mic clearly heard sound (see AUDIBLE_* below). */
  everAudible: boolean;
  /**
   * True when frames ARE flowing (levelCallbacks >= SILENT_CALLBACKS_MIN)
   * but the level never rose above SILENT_DBFS — the capture path runs
   * yet the input is digital silence (muted track, wrong input device,
   * mic covered/blocked at the OS level). Distinct from zero callbacks
   * (dead worklet): here the mic is "connected" and still hears nothing.
   * The coach shows this live, while the user can still fix it, instead
   * of waiting for a false "didn't hear anything" at the end.
   */
  silentInput: boolean;
  /** Position events received from the tracker, any state (including
   * `ambiguous` events with no observed word). */
  positionEvents: number;
  /** True once the tracker reached state 'locked'. */
  everLocked: boolean;
}

/** A level above this is treated as real sound, not room noise. Speech at
 * a phone held normally is typically -40..-10 dBFS; a quiet room sits
 * around -60 dBFS or lower. Mirrors the VAD margin Tilawa uses
 * (floor -60 dBFS + 12 dB margin = -48 dBFS trigger). */
export const AUDIBLE_DBFS = -50;
/** Minimum loud callbacks before a take counts as "mic heard audio" —
 * one stray transient (door, tap) must not clear the user. */
export const AUDIBLE_CALLBACKS_MIN = 3;
/**
 * Silent-input line: a take whose loudest level never rises above this
 * is digital silence, not quiet speech — a phone mic in a quiet room
 * still reports about -60 dBFS of room noise, so anything at or below
 * -110 dBFS means no sound is reaching the app at all. Only trusted
 * after SILENT_CALLBACKS_MIN callbacks (~1 s of flowing frames), so a
 * slow worklet start is not misread as a dead mic.
 */
export const SILENT_DBFS = -110;
export const SILENT_CALLBACKS_MIN = 50;

/**
 * Maximum `per` (unweighted phoneme error rate against the matched
 * span) of a first lock's committed span for its words to be trusted
 * as recited. Measured 2026-11-27 (tools/mic4-span-probe.mjs, lite
 * tier, clean Alafasy audio): clean first-lock spans run per 0–0.03
 * at confidence 0.90–1.00; a span covering a word skipped inside the
 * acquisition window runs per 0.207 at confidence 0.155, with the lock
 * 3.1 s later — and the checker confirms that skip. The gate rejects
 * a dirty span wholesale: when the acquisition is dirty, no span word
 * is trusted, and the anchor falls back to the run as before.
 */
export const FIRST_LOCK_SPAN_MAX_PER = 0.1;
/**
 * Per ceiling for the pre-lock ambiguous evidence (the head
 * certification + the short-ayah fallback, 2026-11-27): the basmala
 * bar, measured per-0 on clean audio. Kept separate from
 * FIRST_LOCK_SPAN_MAX_PER because ambiguous evidence is weaker than a
 * locked span and must clear the stricter bar.
 */
export const HEAD_AMBIGUOUS_MAX_PER = 0.05;
/** Same per ceiling for the pre-lock ambiguous basmala evidence (alias of HEAD_AMBIGUOUS_MAX_PER). */
export const BASMALA_AMBIGUOUS_MAX_PER = HEAD_AMBIGUOUS_MAX_PER;
/** Same cost ceiling as the basmala rule (measured cost 0 on clean audio). */
export const HEAD_AMBIGUOUS_MAX_COST = 0.01;
/**
 * Relaxed ceilings for the SHORT-AYAH fallback only (Phase 1, mic
 * upgrade): a short ayah recited cleanly still follows in `ambiguous`
 * with per/cost slightly above the razor-thin basmala bar (one
 * slightly-noisy event used to kill the whole take). The run
 * requirement — >= 2 qualifying events covering >= 2 words
 * contiguously — is the real discriminator (the controls prove it:
 * skipping the ayah produces NO ambiguous event for it at all), so
 * the per/cost bar can loosen without letting a skipped ayah through.
 * Head certification at the first lock keeps the strict bar above.
 */
export const SHORT_AYAH_AMBIGUOUS_MAX_PER = 0.1;
export const SHORT_AYAH_AMBIGUOUS_MAX_COST = 0.05;
/**
 * In-tap mic buffer (2026-11-27, mic perfection): longest opening
 * audio kept from the tap, ms. A cold tap pays ~7 s engine load +
 * ~7 s first-session construction before listen() starts, and the
 * reciter's opening words play into nothing in that window — the
 * buffer covers it. Sliding window since mic round 2 (2026-12-02):
 * the buffer keeps the LAST window, so a start longer than the
 * window loses the oldest audio, never the audio just before
 * listen(). Window raised 15 s -> 30 s in v1.16: the engine now
 * lazy-loads on the first mic tap, so that tap is always cold
 * (measured 14-16 s tap-to-recording in QA, first word dropped by
 * the 15 s window). Correctness over drain lag.
 */
export const TAP_BUFFER_MAX_MS = 120000;
/**
 * Shortest buffer worth draining, ms. The old 500 ms discard dropped
 * the opening of a warm take when the reciter starts speaking at the
 * tap (listen() starts ~100–300 ms later) — a clipped first word is
 * one manufactured mistake. The snapshot is in-memory and the push
 * is fire-and-forget queued before live audio, so feeding a short
 * buffer costs no round trip; 60 ms still ignores an empty/
 * degenerate snapshot.
 */
export const TAP_BUFFER_MIN_MS = 60;
/** Longest take the worklet tap records, ms (past it the tail is
 * dropped and `truncated` is set; the engine feed is unaffected). */
export const TAKE_RECORD_MAX_MS = 1800000; // v1.29: up to 30 min per recording (Int16 chunks)
/** Shortest recording worth returning, ms: shorter than this the tap
 * captured nothing usable (a tap that died on permission, or a take
 * stopped at once). */
export const TAKE_RECORD_MIN_MS = 200;

/**
 * POST-STOP RE-ANALYSIS (mic fix, 2026-12-07).
 *
 * The live tracker needs seconds of audio before it locks, so the
 * first words light up all at once when it locks — or never light at
 * all when the acquisition is dirty. After the user stops, the take's
 * recorded audio (the full take, from the mic-prepare tap, including
 * the initial seconds the live engine had not locked onto yet) is
 * fed to a FRESH engine session, which re-analyses it offline and
 * corrects the final result. Rules:
 *  - Live behaviour is untouched: re-analysis runs only in stop(),
 *    after the live session has ended; nothing is ever highlighted
 *    green live before the engine has evidence.
 *  - It can only ADD credit: a word the live result left
 *    `not-reached` / `uncertain` becomes `correct` when the
 *    re-analysis session observes it as correct with confidence >=
 *    REANALYSIS_MIN_CONFIDENCE. A live definite mistake
 *    (wrong/missed) always stands, and a live `correct` is never
 *    demoted — the re-analysis never invents a mistake.
 *  - A re-analysis `correct` is trustworthy by construction: the
 *    re-analysis session's own buildResult lets a confirmed checker
 *    flag beat an observation, so a word it calls correct had no
 *    confirmed flag against it in the second pass either.
 *  - Accuracy over speed: when the re-analysis is uncertain about a
 *    word it stays uncredited — only its `correct` words upgrade.
 *  - On-device only: the same recorded PCM the phone already holds,
 *    the same engine, no server call, no audio leaving the device.
 *  - Bounded: at most REANALYSIS_MAX_MS of audio is fed (the head
 *    words — the ones this fix is for — are at the start), and the
 *    whole pass races a REANALYSIS_TIMEOUT_MS timeout. Any failure
 *    or timeout returns the live result unchanged.
 */
export const REANALYSIS_MIN_CONFIDENCE = ANCHOR_MIN_CONFIDENCE;
/** Longest take audio fed to the re-analysis pass, ms (head words are at the start; a prefix is enough to fix them). */
export const REANALYSIS_MAX_MS = 60000;
/** Re-analysis audio is fed to the engine in chunks of this many samples (1 s at 16 kHz). */
export const REANALYSIS_CHUNK_SAMPLES = 48000; // v1.32: 3s chunks, fewer main-thread yields
/** Wall-clock budget for the whole re-analysis pass, ms — after this the live result stands as-is. */
export const REANALYSIS_TIMEOUT_MS = 45000;

/**
 * Re-anchor orphans, page lifetime (C7, v1.7): each endSegment()
 * leaves one Tilawa `tilawa-tap` worklet posting into the ended
 * session — the SDK's Microphone exposes only stop(), which closes
 * the shared AudioContext, so the adapter cannot detach the old
 * tap without killing the continuing take. endSegment() disposes
 * the old Tilawa session (clearing its subscribers/taps) and the
 * final stop()/dispose() closes the context, ending every orphaned
 * tap — so the leak is bounded to the take, counted here, and
 * visible in Diagnostics. A true per-segment detach needs an SDK
 * change (a detach/stop that does not close the context).
 */
let reanchorOrphanedTaps = 0;

/** How many re-anchor orphaned worklets this page has produced. */
export function getReanchorOrphanCount(): number {
  return reanchorOrphanedTaps;
}

/** Outcome of the post-stop re-analysis pass for one take (see REANALYSIS_* above). */
export interface ReanalysisReport {
  /** True when the re-analysis pass ran to completion (even when it recovered nothing). */
  ran: boolean;
  /** Why it did not run, when ran=false. */
  skippedReason?: 'no-recording' | 'already-complete' | 'too-short' | 'failed' | 'timed-out' | 'cancelled' | 'disabled' | 'tail-not-recited';
  /** "surah:ayah:word" keys the re-analysis credited that the live pass had not. */
  upgradedKeys: string[];
  /** Words the re-analysis session itself marked correct. */
  reanalysisCorrectCount: number;
  /** The re-analysis session's own unclear flag. */
  reanalysisUnclear: boolean;
  /** Wall ms the pass took (0 when it never ran). */
  durationMs: number;
  /** Error message when skippedReason is 'failed'. */
  error?: string;
  /**
   * Honest coverage (v1.7, D-01): the pass feeds at most the first
   * REANALYSIS_MAX_MS of audio. totalMs is the whole take;
   * coverageMs is what was actually re-checked. When totalMs >
   * coverageMs the UI must say "first minute", never imply the
   * whole take was re-verified.
   */
  coverageMs?: number;
  /** Full take length in ms (the take recording's duration). */
  totalMs?: number;
}

/**
 * A microphone prepared synchronously inside the user's tap, via Tilawa's
 * `prepareMicrophone()` (`@tilawa/core/web`).
 *
 * WHY THIS EXISTS (root cause, 2026-11-22): Tilawa documents that "iOS
 * Safari only starts audio created or resumed during a user gesture", so
 * `prepareMicrophone()` must be called synchronously in the click handler
 * "when anything async (such as the first model download) happens before
 * `listen()`". The old adapter called `listen()` after awaits — and
 * `listen()` itself awaits the permission prompt BEFORE creating its
 * AudioContext — so on mobile the context could be created outside the
 * gesture, stay `suspended` (its `resume()` failure was swallowed), the
 * worklet never pulled, and zero frames reached the model: `noSpeech`
 * with a working physical mic. Preparing in the tap keeps the context
 * creation + resume inside the gesture on iOS Safari and inside transient
 * activation on Android Chrome / Samsung Internet.
 *
 * The prepared `stream` is ALSO the live-meter source: the UI's
 * AnalyserNode (lib/mic-monitor.ts) reads a copy of this same stream
 * — never a second getUserMedia while Tilawa is listening (a second
 * concurrent mobile capture competes with the first). The take
 * recorder is the worklet tap on this stream (Phase 2), not a
 * MediaRecorder. `listen()` takes ownership of the handle — after
 * passing it to startMic(), do NOT call release().
 */
export interface PreparedMicCapture {
  /** Opaque Tilawa handle; pass to `startMic()`. */
  readonly handle: PreparedMicrophone;
  /** The mic stream (resolves once permission is granted). Shared
   * with the UI's live meter — same stream, no second capture. */
  readonly stream: Promise<MediaStream>;
  /** The AudioContext Tilawa will listen on (created in the tap). */
  readonly context: AudioContext;
  /**
   * performance.now() wall ms of the tap that prepared this capture
   * (mic round 2, Job 0): the origin for tap → first-sample →
   * first-lock latency splits. 0 when unknown (a capture built
   * without prepareMicrophoneStandalone — none in app code).
   */
  readonly tapWallMs: number;
  /** Release the context + tracks if `listen()` is never called. */
  release(): void;
}

export interface StartSessionOptions {
  /** Reader opt-in. False preserves 1.44 scoring and pending timings. */
  positionGuard?: boolean;
  surah: number;
  fromAyah: number;
  toAyah: number;
  /** Expected text, one entry per ayah in the range. */
  expected: ExpectedAyah[];
  /**
   * The ayah the reciter is starting on (the reader's visible/topmost
   * ayah; unset in the coach, where the passage head is the start).
   * The adapter floors the start anchor at the first word of the ayah
   * BEFORE this one (one ayah of slack), so a lock onto the passage
   * head can never become the anchor (H1, 2026-11-27).
   */
  startAyah?: { surah: number; ayah: number };
  /** Live word events as the tracker follows the recitation. */
  onWord?: (e: WordEvent) => void;
  /** Live mic level in dBFS (about every 20 ms) for the level meter. */
  onLevel?: (db: number) => void;
  /** Fired when the tracker state changes (acquiring/locked/lost). */
  onTrackerState?: (state: string) => void;
  /**
   * Fired when the tracker starts / ends a misfit hold (mic round 2,
   * Job 0): the engine re-emits the old locked anchor with
   * `hold: 'start'` while it re-acquires, which used to look exactly
   * like following. `holding === true` means "finding your place",
   * not an error. Also emitted as onTrackerState('holding') /
   * onTrackerState('locked') so existing state consumers see it.
   */
  onTrackerHold?: (holding: boolean, timeMs: number) => void;
  /**
   * Fired on every LOCKED position event with the observed word's
   * passage key ("surah:ayah:word") and session-audio ms — the
   * re-anchor trigger's "last locked ayah" signal (mic round 2,
   * Job 2). Fires even when the word was already observed.
   */
  onLockedPosition?: (key: string, timeMs: number) => void;
  /** v1.29 Studio mode. Default memory. Pronunciation = beta notes only. */
  coachMode?: CoachMode;
  /** v1.29 hint-assisted word keys (mutated live while paused). */
  helpKeys?: Set<string>;
  /** v1.29 second verification after Stop (default on). */
  verifySecond?: boolean;
  /** Internal: this session IS the second pass. */
  secondPass?: boolean;
  /** Legacy, ignored: one mic only. Accepted so older callers /
   * harness scripts passing a variant name keep working; grading
   * is always the single best-logic path below. */
  micVariant?: string;
}

/** Options for RecitationSession.stop() (v1.7, D-01/D-03). */
export interface StopOptions {
  /** Cancels the post-stop re-analysis (never the live drain — the
   *  live result is still returned, with skippedReason 'cancelled'). */
  signal?: AbortSignal;
  /** Reports the stop phase so the UI can label it and offer Cancel
   *  during the re-analysis. */
  onStage?: (stage: StopStage) => void;
  /** v1.34 fast results: the LIVE result, delivered the moment it is
   *  built — before the second-verification pass. The UI shows it
   *  immediately (labelled checking) and the refined result replaces
   *  it; refinement is additive-only, so a shown correct word is
   *  never demoted and no false green is introduced. */
  onLiveResult?: (live: SessionResult) => void;
}

export interface RecitationSession {
  /**
   * Start the microphone into this session. Pass a capture prepared
   * synchronously in the user's tap via `engine.prepareMicrophone()` —
   * that is the only supported path on mobile (see PreparedMicCapture);
   * without it `listen()` creates its AudioContext after the permission
   * prompt, outside the gesture, and the context can stay suspended.
   * Rejects with MicrophoneError.
   */
  startMic(prepared?: PreparedMicCapture, opts?: { skipTapBufferFeed?: boolean }): Promise<void>;
  /** Feed audio directly (file-driven scoring / tests). Any sample rate. */
  pushAudio(samples: Float32Array, sampleRate: number): Promise<void>;
  /** Live capture/tracker health for this take (see AudioHealth). */
  getAudioHealth(): AudioHealth;
  /**
   * Stop (mic or file), drain the engine and decide every open mistake.
   * Returns the full per-word result. Idempotent.
   *
   * v1.7 (D-01/D-03): `opts.signal` cancels the post-stop
   * re-analysis — the stop still returns the live result, marked
   * `reanalysis.skippedReason: 'cancelled'`, and the in-flight
   * re-analysis session is disposed instead of racing on in the
   * background. `opts.onStage` reports the two stop phases
   * ('flushing' = draining live inference, 'refining' = re-analysis)
   * so the UI can label and cancel them separately.
   */
  stop(opts?: StopOptions): Promise<SessionResult>;
  /**
   * Pause the take: suspend the prepared AudioContext so no audio
   * reaches the tracker (Tilawa itself has no pause API — the session
   * clock counts audio delivered, so it pauses with the context), and
   * mark the session paused. The UI separately pauses its wall-clock
   * timer; the take recorder pauses with the context (the tap worklet
   * pulls no frames while suspended), so paused time is never
   * recorded. Idempotent; a no-op for a file-driven session with no
   * prepared context. Resume with resume().
   */
  pause(): Promise<void>;
  /** Resume a paused take (resume the AudioContext). Idempotent. */
  resume(): Promise<void>;
  /** True while the take is paused. */
  readonly paused: boolean;
  /**
   * End this segment WITHOUT stopping the mic or draining the take
   * recording (mic round 2, Job 2 — session restart / re-anchor):
   * ends the engine session, returns this segment's result, and
   * leaves the prepared capture + tap buffer alive so the caller can
   * start a new segment on the same capture (same mic, same tap).
   * The old mic tap keeps posting to the ended session; its pushes
   * reject with SessionEndedError, which the engine swallows. After
   * this, stop() returns the same segment result and abort() /
   * dispose() only release the engine session — the capture is owned
   * by the new segment (or by the caller, via release()).
   */
  endSegment(): Promise<SessionResult>;
  /** True once endSegment() has run (this segment is closed). */
  readonly segmentEnded: boolean;
  /**
   * Abandon the take WITHOUT producing a result: stop the mic, close
   * the AudioContext, dispose the session. Used when the user leaves
   * mid-take ("Back to listening", mode switch) or when a new take must
   * start before the previous one ended — the old capture is fully
   * stopped and awaited before the new one starts, so two live
   * AudioContexts / mic streams never overlap. Idempotent; a no-op when
   * stop() is already in flight (that take is ending anyway).
   */
  abort(): Promise<void>;
  dispose(): void;
}

export interface FreeSearchCandidate {
  surah: number;
  ayah: number;
  word: number;
  startSurah: number;
  startAyah: number;
  confidence: number;
  state: string;
}

export interface FreeSearchSession {
  onCandidates(cb: (c: FreeSearchCandidate[]) => void): void;
  startMic(prepared?: PreparedMicCapture): Promise<void>;
  stop(): Promise<FreeSearchCandidate[]>;
  dispose(): void;
}

export interface RecitationEngine {
  readonly tier: string;
  /**
   * The tier actually serving (B-5): the requested tier, unless the
   * load fell back to the bundled lite tier — then `'lite'` and
   * `downgraded` is true. `tier` and `effectiveTier` agree except
   * after a fallback, where `tier` is also the real (lite) tier.
   */
  readonly effectiveTier: EngineTier;
  /** True when the requested tier failed and the bundled lite tier is serving instead. */
  readonly downgraded: boolean;
  /**
   * True when the Cache API was unavailable or threw during this load
   * and the model lives only in memory for this page (B-3/B-11): the
   * coach works, but the model re-downloads on the next launch and
   * never works offline.
   */
  readonly storageDegraded: boolean;
  readonly modelId: string;
  readonly modelVersion: string | null;
  /** ONNX backend actually running, e.g. 'onnxruntime-web/wasm' (mic round 2, Job 0 — previously never surfaced). */
  readonly backend: string;
  /** Why each earlier execution provider was skipped. */
  readonly fallbacks: string[];
  /**
   * Prepare the microphone SYNCHRONOUSLY inside the user's tap handler,
   * before any await. Must be called before `startMic()` on the session;
   * the returned capture is handed to `startMic()` (which takes
   * ownership). Throws synchronously when there is no mic API at all.
   * Requires the engine module to be loaded (it is, once loadEngine()
   * has resolved — which is when the mic button is shown).
   */
  prepareMicrophone(): PreparedMicCapture;
  startSession(opts: StartSessionOptions): RecitationSession;
  /** v1.11 voice search: free recitation (no declared passage) —
   *  the tracker reports where in the Quran the recitation is. */
  startFreeSearch(): FreeSearchSession;
  /** Release the ONNX session. The model stays in the Cache API. */
  unload(): Promise<void>;
}

export const TIER_LABEL_KEYS: Record<EngineTier, string> = {
  auto: 'tilawa.tierAuto',
  full: 'tilawa.tierFull',
  lite: 'tilawa.tierLite',
};
export function tierLabel(tier: EngineTier): string {
  return translate(TIER_LABEL_KEYS[tier]);
}

/**
 * Honest human label for an engine load stage (mic round 2, Job 1):
 * the Diagnostics rendering used to be the only place showing the
 * stage at all, and it showed the raw id. All three screens reuse
 * this so the wait reads the same everywhere.
 */
export function stageLabel(stage: string): string {
  switch (stage) {
    case 'model':
      return translate('tilawa.loadingModel');
    case 'reference':
      return translate('tilawa.loadingReference');
    case 'warmup':
      return translate('tilawa.preparingEngine');
    case 'done':
      return translate('tilawa.ready');
    default:
      return stage;
  }
}

/**
 * Feature-detect the engine's hard requirements. Returns a plain reason when
 * the coach cannot run the engine on this device/browser, so the UI can fall
 * back to listen + self-mark instead of failing silently.
 */
export function engineSupport(): { supported: boolean; reason?: string; cacheUnavailable?: boolean } {
  if (typeof window === 'undefined') return { supported: false, reason: 'server' };
  if (!window.isSecureContext) {
    return { supported: false, reason: 'insecure-context' };
  }
  if (!('caches' in window)) {
    // B-11 (v1.7): no Cache API is NOT a refusal any more. The SDK
    // runs on in-memory storage without it — the coach works, it
    // just re-downloads the model on every launch and never works
    // offline. The load is allowed and the engine reports
    // `storageDegraded`, so the UI can say that honestly instead of
    // falling back to listen-only. Deliberate policy, recorded here.
    return { supported: true, cacheUnavailable: true };
  }
  if (typeof WebAssembly !== 'object') {
    return { supported: false, reason: 'no-webassembly' };
  }
  return { supported: true };
}

/**
 * Probe the recognition cache before a download starts (B-3): open
 * the `tilawa-models` cache and prove a test put + delete round-trips.
 * A present-but-broken Cache API (quota, SecurityError) is named here
 * instead of failing mid-download as a generic "check your
 * connection". A failed probe does NOT block the load — loadEngine
 * falls back to in-memory storage and reports `storageDegraded`.
 */
export async function probeRecognitionStorage(): Promise<{ ok: boolean; reason?: string }> {
  if (typeof caches === 'undefined') return { ok: false, reason: 'no-cache-api' };
  try {
    const cache = await caches.open(TILAWA_CACHE_NAME);
    const probeKey = 'https://tilawa.models/__tilawa-probe__';
    await cache.put(probeKey, new Response('probe'));
    await cache.delete(probeKey);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  }
}

/** Delete the whole recognition cache (`tilawa-models`) — the B-4 recovery action (Diagnostics). Next mic use re-downloads. */
export async function clearRecognitionCache(): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    return await caches.delete(TILAWA_CACHE_NAME);
  } catch {
    return false;
  }
}

/** Rough device-memory hint used only to label which tier `auto` will pick. */
export function autoTierLabel(): string {
  if (typeof navigator === 'undefined') return tierLabel('auto');
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  if (mem !== undefined && mem < 4) return tierLabel('lite');
  if (mobile && !('gpu' in navigator)) return tierLabel('lite');
  return tierLabel('full');
}

/**
 * The dynamically imported `@tilawa/core/web` module, cached by
 * loadEngine(). `prepareMicrophone()` must run synchronously inside a tap
 * handler, so it cannot do its own dynamic import (an `await import()`
 * would leave the gesture); it uses this cache instead. The cache is set
 * exactly when the engine finishes loading — the mic button is only shown
 * once the engine is ready, so prepareMicrophone() always finds it.
 */
let webModule: typeof import('@tilawa/core/web') | null = null;
// A failed ORT registry remains failed for the document lifetime. Keep the
// recognition algorithm and assets unchanged and retry the CPU runtime only.
type CpuStart = typeof import('@tilawa/core/web')['createTilawa'];
let recoveryLoader: Promise<CpuStart> | undefined;
function loadRecovery(): Promise<CpuStart> {
  if (recoveryLoader) return recoveryLoader;
  recoveryLoader = new Promise<CpuStart>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('/tilawa/compat/cpu.js', window.location.origin).href;
    const timer = setTimeout(() => finish(), 15000);
    function finish(start?: CpuStart) {
      clearTimeout(timer);
      script.remove();
      if (start) resolve(start);
      else reject(new Error('Cannot initialise bundled CPU recovery'));
    }
    script.onload = () => finish((window as Window & {IliRecovery142?: {start: CpuStart}}).IliRecovery142?.start);
    script.onerror = () => finish();
    document.head.appendChild(script);
  }).catch((e) => { recoveryLoader = undefined; throw e; });
  return recoveryLoader;
}
let preferRecovery = false;


/**
 * Warm just the `@tilawa/core/web` JS module (no model download) so
 * `prepareMicrophoneStandalone()` can run synchronously inside a tap
 * later. Call on mount / first interaction; cheap (chunk only — the
 * 25 MB model is NOT downloaded here). `loadEngine()` sets the same
 * cache when it runs.
 */
export async function warmWebModule(): Promise<void> {
  if (webModule) return;
  try {
    webModule = await import('@tilawa/core/web');
  } catch {
    // Module unavailable — loadEngine() will surface the failure.
  }
}

/**
 * IN-TAP MIC BUFFER (2026-11-27, mic perfection — gap 1).
 *
 * The problem: on a cold tap the engine load (~7 s, cached model) +
 * the first session's construction (~7 s, synchronous, blocks the
 * main thread) run between the tap's `prepareMicrophone()` and
 * `listen()`, and nothing captures the reciter's opening words in
 * that window — the fake-audio harness and a real phone agree: the
 * cold-tap TOP take scored 14/29 with the anchor wrongly at 1:3:1.
 * The background warmup fixes the warm tap, not the tap that lands
 * before the warmup finishes.
 *
 * Why a worklet-tap buffer is SAFE here (the earlier investigation
 * stopped at "buffered audio must feed before the live stream or it
 * corrupts tracker order, and draining a backlog at ~0.2x real-time
 * would stall the live take" — both premises are now measured
 * otherwise):
 *  - ORDER: `TilawaSession.pushAudio` calls "run one at a time in
 *    call order". The buffer is pushed (fire-and-forget, never
 *    awaited) BEFORE `listen()` is called, so it is queued strictly
 *    before the first live worklet chunk — in order, nothing lost,
 *    nothing reordered. `listen()` only starts feeding live chunks
 *    after its async worklet setup, which happens after our push.
 *  - DRAIN: measured Node (onnxruntime-node, lite tier, take-top.wav)
 *    drains at 11.8–13.1x real-time, and the warm browser harness
 *    shows the first lock landing ~0.8 s behind the audio it
 *    references — the model keeps up with live audio once warm. A
 *    ≤ 15 s buffer is a bounded, shrinking lag, not a stall; and the
 *    final result never depends on drain speed anyway, because
 *    `stop()` drains the session (session.end()) before the result
 *    is built. The live highlighting may trail the voice by the
 *    buffer length on a cold tap — strictly better than losing the
 *    opening words entirely. The `[tilawa] tracker-lag:` summary
 *    logged at stop measures the real lag per take.
 *  - CAPTURE: a MediaRecorder was tried first (88d2f89) and MEASURED
 *    BROKEN in exactly the window it must cover: with the main
 *    thread saturated by the engine load + session construction,
 *    the recorder emits zero dataavailable events in 4 s (live
 *    harness 2026-11-27: tap-buffer-empty, 0 chunks; isolated
 *    repro: a busy main thread for 3 s → 0 chunks, while the same
 *    recorder idle records 11 chunks / 3.00 s). So the buffer taps
 *    the prepared stream with its OWN AudioWorkletNode — the same
 *    mechanism the live take uses (@tilawa's own `tilawa-tap`
 *    worklet), running on the audio render thread, not the main
 *    thread: its 128-frame blocks are posted to the main thread and
 *    queue reliably while the main thread is busy, so no opening
 *    audio is lost. No encoder, no decode, no mimeType: the blocks
 *    are already PCM at the context's native rate and are pushed
 *    as-is. Two taps on one stream are independent; a second
 *    getUserMedia is never opened.
 *  - FAILURE: any failure (no worklet support, addModule rejects,
 *    no blocks collected) yields null and the take proceeds exactly
 *    as before — the buffer can never break a take.
 */
export interface TapBufferDrain {
  samples: Float32Array;
  sampleRate: number;
  /** Buffered audio length, ms. */
  durationMs: number;
  /** True when the tap ran longer than TAP_BUFFER_MAX_MS and the head was dropped (sliding window, mic round 2). */
  truncated: boolean;
}

interface TapBufferController {
  pipe: ReturnType<typeof capturePipe>;
  /** Wall ms tapped so far (tap/grant → now). */
  elapsedMs(): number;
  /**
   * Copy the buffered PCM WITHOUT stopping the tap (Phase 2, mic
   * upgrade): startMic() feeds the opening audio to the engine from
   * this snapshot while the tap keeps running — the same tap is the
   * take recorder, so stopping it here would lose the rest of the
   * take. Null when nothing is buffered yet.
   */
  sync147?(): Promise<void>;
  finishOpening?(): void;
  snapshot(): TapBufferDrain | null;
  /**
   * Stop the tap and return the whole take as 16 kHz 16-bit PCM
   * (Phase 2) — from the tap's start (the mic prepare) to now, so
   * cold first takes save audio. Null when under
   * TAKE_RECORD_MIN_MS. The engine-feed buffer is separate and
   * unaffected.
   */
  stopTakeRecording(): TakeRecording | null;
  /**
   * Subscribe to the take's 16 kHz Int16 PCM blocks as they arrive
   * (Phase 3, mic upgrade): the SAME audio Tilawa hears, fanned out
   * to the Silero VAD hint (lib/silero-vad.ts) — a copy, never a
   * second capture, and never a gate on the recognition stream.
   * Returns an unsubscribe function. Listeners must not mutate the
   * samples. Safe to call when there is no tap (no-op unsubscribe).
   */
  subscribePcm16(cb: (samples: Int16Array) => void): () => void;
  /** Abandon the tap (take never started / capture released). */
  discard(): void;
}

/** In-tap buffers, keyed by the capture they belong to. Module-level
 * so `startMic()` can drain the buffer `prepareMicrophoneStandalone()`
 * started, without changing the public PreparedMicCapture shape. */
let tapAt147=-Infinity;
const tapBuffers = new WeakMap<PreparedMicCapture, TapBufferController>();

/** The tap worklet: same shape as @tilawa/core's own `tilawa-tap` —
 * copy each 128-frame input block to the main thread. Kept separate
 * (own processor name) so the live take's worklet is untouched. */
// Recording tap batches 40 ms. Flush any remaining samples before acknowledging stop.
const TAP_WORKLET = `registerProcessor("tilawa-tap-buffer", class extends AudioWorkletProcessor {
  constructor(){super();this.size=Math.max(128,Math.round(sampleRate/25));this.buf=new Float32Array(this.size);this.used=0;this.port.onmessage=()=>{if(this.used){this.port.postMessage(this.buf.slice(0,this.used));this.used=0;}this.port.postMessage("ready147");};}
  process(inputs){const c=inputs[0]&&inputs[0][0];if(!c&&this.seen){this.blank=(this.blank||0)+128;if(this.blank>=sampleRate/4&&!this.warned){this.warned=true;this.port.postMessage("lost59")}}if(c){this.seen=true;this.blank=0;for(let j=0;j<c.length;){const n=Math.min(c.length-j,this.size-this.used);this.buf.set(c.subarray(j,j+n),this.used);this.used+=n;j+=n;if(this.used===this.size){this.port.postMessage(this.buf,[this.buf.buffer]);this.buf=new Float32Array(this.size);this.used=0;}}}return true;}
});`;

/** One module load per context: addModule is async, and the tap must
 * start as soon as the stream resolves — re-adding per tap would
 * cost the opening ~50 ms every time. */
const tapWorkletModules = new WeakMap<AudioContext, Promise<void>>();

function startTapBuffer(handle: PreparedMicrophone, context: AudioContext): TapBufferController | null {
  if (typeof AudioWorkletNode === 'undefined' || !context.audioWorklet) return null;
  const pipe=capturePipe(context,()=>handle.release());
  let opening147 = true;
  let ack147:(()=>void)|null=null;
  const blocks: Float32Array[] = [];
  let totalSamples = 0;
  let truncated = false;
  let stopped = false;
  let startedAt: number | null = null;
  let node: AudioWorkletNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  /** C13 (v1.7): the mute gain is owned here so disconnect() can
   *  release it with the tap — one silent node per take used to stay
   *  connected to the destination until the context closed. */
  let mute: GainNode | null = null;
  const maxSamples = Math.floor((TAP_BUFFER_MAX_MS / 1000) * context.sampleRate);
  /**
   * TAKE RECORDER (Phase 2, mic upgrade): the same tap blocks, also
   * downsampled to 16 kHz 16-bit PCM as they arrive — the worklet
   * runs on the audio render thread, so blocks queue reliably while
   * the main thread is saturated by engine load + session
   * construction, which is exactly when the old MediaRecorder
   * emitted zero chunks. Bounded by TAKE_RECORD_MAX_MS; paused time
   * records nothing (a suspended context pulls no frames).
   */
  const downsampler = new Pcm16Downsampler(context.sampleRate, TAKE_SAMPLE_RATE);
  const recordedBlocks: Int16Array[] = [];
  let recordedSamples = 0;
  let recordTruncated = false;
  const maxRecordedSamples = Math.floor((TAKE_RECORD_MAX_MS / 1000) * TAKE_SAMPLE_RATE);
  /** Phase 3 VAD listeners: same 16 kHz PCM Tilawa hears (see subscribePcm16). */
  const pcm16Listeners = new Set<(samples: Int16Array) => void>();
  const subscribePcm16 = (cb: (samples: Int16Array) => void): (() => void) => {
    pcm16Listeners.add(cb);
    return () => {
      pcm16Listeners.delete(cb);
    };
  };
  const disconnect = () => {
    pipe.cleanup();
    if (node) {
      try { node.port.onmessage = null; } catch { /* ignore */ }
      try { node.disconnect(); } catch { /* ignore */ }
    }
    try { source?.disconnect(); } catch { /* ignore */ }
    // C13 (v1.7): disconnect the mute gain too (see above).
    try { mute?.disconnect(); } catch { /* ignore */ }
    node = null;
    source = null;
    mute = null;
  };
  handle.stream.then((stream) => {
    if (stopped) return;
    let module = tapWorkletModules.get(context);
    if (!module) {
      const url = URL.createObjectURL(new Blob([TAP_WORKLET], { type: 'application/javascript' }));
      module = context.audioWorklet.addModule(url).then(() => {
        URL.revokeObjectURL(url);
      }).catch((e) => {
        URL.revokeObjectURL(url);
        throw e;
      });
      tapWorkletModules.set(context, module);
    }
    module.then(() => {
      if (stopped) return;
      try {
        source = context.createMediaStreamSource(stream);
        node = new AudioWorkletNode(context, 'tilawa-tap-buffer');
        node.port.onmessage = (ev: MessageEvent) => {
          if(ev.data==="lost59"){pipe.lost();return;}
          if(ev.data==="ready147"){ack147?.();return;}
          if (stopped) return;
          const data = ev.data as Float32Array;
          if (!data || data.length === 0) return;
          // Take recorder: every block, downsampled — independent of
          // the 15 s engine-feed cap below, so the take is recorded
          // whole (up to TAKE_RECORD_MAX_MS).
          if (recordedSamples < maxRecordedSamples) {
            const rec = downsampler.push(data);
            if (rec.length > 0) {
              const room = maxRecordedSamples - recordedSamples;
              const takeRec = rec.length > room ? rec.subarray(0, room) : rec;
              recordedBlocks.push(Int16Array.from(takeRec));
              recordedSamples += takeRec.length;
              if (takeRec.length < rec.length) recordTruncated = true;
              // Phase 3: the same 16 kHz PCM, fanned out to the Silero
              // VAD hint. A listener throwing must never break the
              // take recorder or the engine feed — each is guarded.
              if (pcm16Listeners.size > 0) {
                for (const cb of pcm16Listeners) {
                  try {
                    cb(rec);
                  } catch {
                    /* a hint listener never breaks the take */
                  }
                }
              }
            }
          } else {
            recordTruncated = true;
          }
          pipe.feed(data);
          if(!opening147)return;
          // SLIDING WINDOW (mic round 2, Job 1): keep the LAST
          // TAP_BUFFER_MAX_MS of audio, not the first. The old code
          // dropped everything past 15 s — exactly the window a
          // >15 s cold start needs the buffer for. Oldest blocks are
          // discarded as new ones arrive; `truncated` still records
          // that audio was dropped (now the head, not the tail).
          while (totalSamples + data.length > maxSamples && blocks.length > 0) {
            const oldest = blocks.shift()!;
            totalSamples -= oldest.length;
            truncated = true;
          }
          if (data.length > maxSamples) {
            // One block larger than the whole window (cannot happen
            // at 128 frames, but stay total): keep only its tail.
            const tail = data.subarray(data.length - maxSamples);
            blocks.push(Float32Array.from(tail));
            totalSamples = tail.length;
            truncated = true;
          } else {
            blocks.push(data);
            totalSamples += data.length;
          }
        };
        // Some browsers only pull a worklet that reaches the
        // destination; a muted gain keeps it silent.
        mute = context.createGain();
        mute.gain.value = 0;
        source.connect(node);
        node.connect(mute);
        mute.connect(context.destination);
        pipe.connected(stream);
        node.onprocessorerror=pipe.lost;
        startedAt = Date.now();
        console.log('[tilawa] tap-buffer-started:', JSON.stringify({ wallMs: Math.round(performance.now()), sampleRate: context.sampleRate }));
      } catch (e) {
        pipe.failed();console.log('[tilawa] tap-buffer-start-failed:', JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
        disconnect();
      }
    }).catch((e) => {
      pipe.failed();console.log('[tilawa] tap-buffer-start-failed:', JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
    });
  }).catch((e) => {
    pipe.failed();console.log('[tilawa] tap-buffer-stream-failed:', JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
  });
  const elapsedMs = (): number => (startedAt === null ? 0 : Date.now() - startedAt);
  const snapshot = (): TapBufferDrain | null => {
    if (totalSamples === 0) return null;
    const samples = new Float32Array(totalSamples);
    let offset = 0;
    for (const b of blocks) {
      samples.set(b, offset);
      offset += b.length;
    }
    const durationMs = Math.round((samples.length / context.sampleRate) * 1000);
    return { samples, sampleRate: context.sampleRate, durationMs, truncated };
  };
  const stopTakeRecording = (): TakeRecording | null => {
    stopped = true;
    disconnect();
    const tail = downsampler.flush();
    if (tail.length > 0 && recordedSamples < maxRecordedSamples) {
      recordedBlocks.push(tail);
      recordedSamples += tail.length;
    }
    const durationMs = Math.round((recordedSamples / TAKE_SAMPLE_RATE) * 1000);
    console.log('[tilawa] tap-buffer-recorded:', JSON.stringify({ ms: durationMs, samples: recordedSamples, truncated: recordTruncated }));
    if (durationMs < TAKE_RECORD_MIN_MS) return null;
    const samples = new Int16Array(recordedSamples);
    let offset = 0;
    for (const b of recordedBlocks) {
      samples.set(b, offset);
      offset += b.length;
    }
    recordedBlocks.length = 0;
    return { samples, sampleRate: TAKE_SAMPLE_RATE, durationMs, truncated: recordTruncated };
  };
  const discard = () => {
    stopped = true;
    disconnect();
    blocks.length = 0;
    totalSamples = 0;
    recordedBlocks.length = 0;
    recordedSamples = 0;
    pcm16Listeners.clear();
  };
  return { pipe, elapsedMs, sync147(){if(!node)return Promise.resolve();return new Promise<void>(resolve=>{const done=()=>{clearTimeout(timer);ack147=null;resolve()};const timer=setTimeout(()=>{pipe.lost();done()},3000);ack147=done;try{node!.port.postMessage("flush147")}catch{pipe.lost();done()}})},finishOpening(){opening147=false;blocks.length=0;totalSamples=0;},
    snapshot, stopTakeRecording, subscribePcm16, discard };
}

/**
 * Subscribe to a prepared capture's 16 kHz take PCM (Phase 3, mic
 * upgrade) — the same audio Tilawa hears, for the Silero VAD hint
 * only. Returns an unsubscribe function; a no-op when the capture
 * has no tap buffer (file-driven session / unsupported worklet).
 * The subscription ends with the take: the tap is discarded when
 * the capture is released or the take stops, so callers must still
 * unsubscribe on stop/abort to drop their VAD instance promptly.
 */
export function subscribeTakePcm16(
  capture: PreparedMicCapture,
  cb: (samples: Int16Array) => void,
): () => void {
  return tapBuffers.get(capture)?.subscribePcm16(cb) ?? (() => undefined);
}

/**
 * MICROPHONE ROUTING (v1.8, item 3): there is no microphone picker.
 * Capture always goes through Tilawa's `prepareMicrophone()`, whose
 * constraints carry no deviceId, so the operating system routes it —
 * the phone microphone, or a connected handsfree/headset when one is
 * attached. A device picked in v1.7 is ignored and cleared on load
 * (progress.ts loadSettings); nothing here can pin a device or
 * surface picker UI.
 */

/**
 * Prepare the microphone synchronously inside the user's tap, WITHOUT
 * waiting for the model: needs only the web module (warmed by
 * `warmWebModule()` or by an earlier `loadEngine()`). Throws when the
 * module is not warm yet — the caller falls back to awaiting the
 * engine first (H5, 2026-11-27: the old path awaited `ensureEngine()`
 * before preparing, so a cold first tap prepared outside the gesture
 * and the AudioContext could stay suspended with zero frames).
 *
 * Also starts the in-tap buffer (see above): an AudioWorklet tap on
 * the prepared stream, snapshotted by `startMic()` before `listen()`
 * — so a tap that lands before the background warmup finishes no
 * longer loses its opening words — and kept running as the take
 * recorder (Phase 2): `stop()` drains its recording, `abort()` /
 * `release()` discard it. It never outlives the capture.
 */
export function prepareMicrophoneStandalone(): PreparedMicCapture {
  if (!webModule) {
    throw new Error('Recitation engine module is not loaded yet.');
  }
  // Job 0: tap wall-time is the origin for the tap → first-sample →
  // first-lock latency splits (see SessionResult.latency).
  const tapWallMs = Math.round(performance.now());
  console.log('[tilawa] tap:', JSON.stringify({ wallMs: tapWallMs }));
  const handle: PreparedMicrophone = webModule.prepareMicrophone();
  const capture: PreparedMicCapture = {
    handle,
    stream: handle.stream,
    context: handle.context,
    tapWallMs,
    release: () => {
      tapBuffers.get(capture)?.discard();
      handle.release();
    },
  };
  // Job 0: stream-grant time — the gap tap → grant is the permission
  // prompt + getUserMedia, before any audio can be captured.
  handle.stream.then(
    (stream) => {
      // v1.30 audio interruption detect + opt-in phone processing (default raw/off).
      try {
        for (const track of stream.getAudioTracks()) {
          track.addEventListener?.('mute', () => console.log('[tilawa] capture-muted'));
          track.addEventListener?.('ended', () => console.log('[tilawa] capture-ended'));
        }
        handle.context.addEventListener?.('statechange', () => {
          if ((handle.context.state as string)==='interrupted'||handle.context.state==='suspended') console.log('[tilawa] context-interrupted', handle.context.state);
        });
        let phone=false;
        try{ phone=JSON.parse(localStorage.getItem('ili_hifz_settings_v1')??'{}')?.mic31?.phoneProcessing===true; }catch{}
        if (phone) {
          for (const track of stream.getAudioTracks()) {
            void track.applyConstraints?.({echoCancellation:true,noiseSuppression:true,autoGainControl:true} as MediaTrackConstraints).catch(()=>undefined);
          }
        }
      } catch {}
      console.log('[tilawa] tap-stream-granted:', JSON.stringify({ wallMs: Math.round(performance.now()), msSinceTap: Math.round(performance.now()) - tapWallMs }));
    },
    () => {
      console.log('[tilawa] tap-stream-denied:', JSON.stringify({ wallMs: Math.round(performance.now()), msSinceTap: Math.round(performance.now()) - tapWallMs }));
    },
  );
  const buffer = startTapBuffer(handle, handle.context);
  if (buffer) { tapAt147=performance.now();tapBuffers.set(capture, buffer); }
  return capture;
}

/**
 * RECOGNITION STORAGE (B-3 / B-4, v1.7): the Cache API store the SDK
 * loads through, owned by the adapter so the app can fix what the SDK
 * cannot — the SDK uses memory storage only when `caches` is
 * undefined, never when a Cache API call throws, and it trusts cache
 * hits on byte length alone.
 *
 *  - SHA-VERIFY ON CACHE HIT: every cached model/reference byte is
 *    checked against the registry SHA-256 (and length) when read. A
 *    corrupt hit — right length, bad bytes — is deleted and reported
 *    as a miss, so the SDK re-downloads it (and re-verifies on the
 *    download path) instead of bricking both tiers forever on a
 *    `JSON.parse` / ORT-parse failure. Keys are the SDK's own:
 *    `<model-id>@<version>/model.onnx` and `reference/ref-v3.json`.
 *    When WebCrypto is unavailable the check degrades to length-only.
 *  - MEMORY FALLBACK: any Cache API throw (quota, SecurityError,
 *    `caches.open` failure) switches this instance permanently to an
 *    in-memory store and marks it degraded — the load proceeds
 *    (download still happens, engine still runs) instead of aborting
 *    after the download was already paid for. Nothing is cached to
 *    disk in that case, so the next launch re-downloads.
 *
 * One instance is created per `loadEngine()` call and passed to both
 * the full attempt and the lite retry, so the retry reuses whatever
 * the first attempt already stored (notably the shared reference).
 */
const KNOWN_RECOGNITION_ASSETS: Record<string, { bytes: number; sha256: string }> = {
  'tilawa-v3-lite-c16-l256-int8@1/model.onnx': {
    bytes: 24869045,
    sha256: '532f6195f75e4801ce4f99797de891debc5dc6bde27d9cfc4d9a8ab87409533a',
  },
  'tilawa-v3-full-c16-l256-int8@1/model.onnx': {
    bytes: 68114094,
    sha256: '411d8e8b2767953c456bb0fe1daa937b7de8631f8e88e8fbed647c3b09c4f6b0',
  },
  'reference/ref-v3.json': {
    bytes: 8517268,
    sha256: '9e9cdfa8e6cf394306b0980d9a0db33040aa187fbb1ad2c797271eaf555ed077',
  },
};

export interface RecognitionStorage extends ModelStorage {
  /** True once a Cache API operation has thrown and this store fell back to memory. */
  isDegraded(): boolean;
  /** 'cache' while the Cache API is serving, 'memory' after fallback (or when there is no Cache API). */
  storageKind(): 'cache' | 'memory';
}

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  // Copy to a fresh ArrayBuffer: the caller's view may sit on a
  // SharedArrayBuffer, which WebCrypto's BufferSource rejects.
  const digest = await subtle.digest('SHA-256', Uint8Array.from(bytes).buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createRecognitionStorage(): RecognitionStorage {
  const mem = new Map<string, Uint8Array>();
  let degraded = false;
  let cacheFailed = false;
  const cacheUrl = (key: string): string => `https://tilawa.models/${key}`;

  async function openCache(): Promise<Cache | null> {
    if (cacheFailed || typeof caches === 'undefined') return null;
    try {
      return await caches.open(TILAWA_CACHE_NAME);
    } catch {
      degraded = true;
      cacheFailed = true;
      return null;
    }
  }

  async function deleteEverywhere(key: string): Promise<void> {
    mem.delete(key);
    const cache = await openCache();
    if (cache) {
      try {
        await cache.delete(cacheUrl(key));
      } catch {
        degraded = true;
        cacheFailed = true;
      }
    }
  }

  /** Length + SHA-256 check on a cache hit; corrupt bytes are deleted and reported as a miss. */
  async function verify(key: string, bytes: Uint8Array | null): Promise<Uint8Array | null> {
    const known = KNOWN_RECOGNITION_ASSETS[key];
    if (!bytes || !known) return bytes;
    if (bytes.length !== known.bytes) {
      console.warn('[tilawa] cached asset has wrong length, re-downloading:', key);
      await deleteEverywhere(key);
      return null;
    }
    let digest: string | null = null;
    try {
      digest = await sha256Hex(bytes);
    } catch {
      digest = null;
    }
    if (digest !== null && digest !== known.sha256) {
      console.warn('[tilawa] cached asset failed SHA-256, re-downloading:', key);
      await deleteEverywhere(key);
      return null;
    }
    return bytes;
  }

  return {
    isDegraded(): boolean {
      return degraded;
    },
    storageKind(): 'cache' | 'memory' {
      return degraded || cacheFailed || typeof caches === 'undefined' ? 'memory' : 'cache';
    },
    async get(key: string): Promise<Uint8Array | null> {
      const cache = await openCache();
      let bytes: Uint8Array | null = null;
      if (cache) {
        try {
          const res = await cache.match(cacheUrl(key));
          bytes = res ? new Uint8Array(await res.arrayBuffer()) : null;
        } catch {
          degraded = true;
          cacheFailed = true;
          bytes = mem.get(key) ?? null;
        }
      } else {
        bytes = mem.get(key) ?? null;
      }
      return verify(key, bytes);
    },
    async put(key: string, bytes: Uint8Array): Promise<void> {
      const cache = await openCache();
      if (cache) {
        try {
          await cache.put(
            cacheUrl(key),
            new Response(Uint8Array.from(bytes), { headers: { 'content-length': String(bytes.length) } }),
          );
          return;
        } catch {
          degraded = true;
          cacheFailed = true;
        }
      }
      mem.set(key, bytes);
    },
    async delete(key: string): Promise<void> {
      await deleteEverywhere(key);
    },
    async keys(): Promise<string[]> {
      const seen = new Set<string>(mem.keys());
      const cache = await openCache();
      if (cache) {
        try {
          const requests = await cache.keys();
          for (const req of requests) seen.add(new URL(req.url).pathname.slice(1));
        } catch {
          degraded = true;
          cacheFailed = true;
        }
      }
      return [...seen];
    },
  };
}

/**
 * SHARED ENGINE (mic round 2, Job 1): ONE Tilawa instance per tier for
 * the whole page, behind a cached promise — Coach, Reader and
 * Diagnostics all point at the same engine. Before this, every screen
 * created its own ONNX session, so navigating screens re-paid the
 * model load + backend creation + first-session construction.
 *
 * UNLOAD SEMANTICS (decided explicitly): the shared engine is NEVER
 * unloaded when an individual screen unmounts or a recording ends —
 * releaseEngine() only drops a refcount. It is unloaded exactly once,
 * on pagehide (the page going away). Keeping it alive across
 * in-app navigation is the point: the next screen's first tap then
 * starts in ~0.16 s instead of ~6.4 s. The cost is one ONNX session
 * held for the page lifetime (the Coach/Diagnostics already leaked
 * theirs; now the leak is shared, counted, and documented).
 */
const sharedEnginePromises = new Map<EngineTier, Promise<RecitationEngine>>();

/** Bookkeeping for one shared load: every caller (the first and any
 * joiner of the cached promise) registers its progress listener and
 * its interest here. A joiner therefore still gets progress (the
 * last event is replayed at once, then live events follow) and its
 * AbortSignal still works — aborting rejects that caller's wait
 * immediately, and the underlying download is cancelled only when
 * the last interested caller walks away, so one screen cancelling
 * never kills a load another screen is still waiting on. */
interface SharedLoad {
  listeners: Set<(p: EngineLoadProgress) => void>;
  lastProgress: EngineLoadProgress | null;
  interested: number;
  internal: AbortController;
  settled: boolean;
}
const sharedLoads = new Map<Promise<RecitationEngine>, SharedLoad>();

function engineAbortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('The engine load was cancelled', 'AbortError')
    : Object.assign(new Error('The engine load was cancelled'), { name: 'AbortError' });
}

function joinSharedLoad(
  p: Promise<RecitationEngine>,
  opts: LoadEngineOptions,
): Promise<RecitationEngine> {
  const shared = sharedLoads.get(p);
  if (!shared) return p;
  shared.interested++;
  const listener = opts.onProgress;
  if (listener) {
    shared.listeners.add(listener);
    if (shared.lastProgress) {
      try { listener(shared.lastProgress); } catch { /* listener's problem */ }
    }
  }
  return new Promise<RecitationEngine>((resolve, reject) => {
    let done = false;
    const cleanup = () => {
      if (listener) shared.listeners.delete(listener);
      shared.interested--;
      opts.signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (done) return;
      done = true;
      cleanup();
      if (!shared.settled && shared.interested <= 0) shared.internal.abort();
      reject(engineAbortError());
    };
    if (opts.signal?.aborted) {
      onAbort();
      return;
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    p.then(
      (eng) => { if (!done) { done = true; cleanup(); resolve(eng); } },
      (err: unknown) => { if (!done) { done = true; cleanup(); reject(err); } },
    );
  });
}
let sharedEngineRefCount = 0;
/** 'idle' | 'warming' (a throwaway session is constructing) | 'warmed' | 'failed'. */
let sharedWarmupState: 'idle' | 'warming' | 'warmed' | 'failed' = 'idle';
/** True when the warm-up finished before any real session was created — i.e. the take used the warmed path. */
let warmupBeatFirstSession = false;
/** Real sessions created so far (createSession calls), for the race log. */
let sessionsCreated = 0;
/** Engines already warmed by warmupSession (idempotence per instance). */
const warmedEngines = new WeakSet<RecitationEngine>();

/** Job 0/Job 1 diagnostics: warm-up state + whether it beat the first real session. */
export function engineWarmupState(): { state: typeof sharedWarmupState; warmupBeatFirstSession: boolean; sessionsCreated: number } {
  return { state: sharedWarmupState, warmupBeatFirstSession, sessionsCreated };
}

/** Drop one refcount on the shared engine. Never unloads it (see above). */
export function releaseEngine(): void {
  if (sharedEngineRefCount > 0) sharedEngineRefCount--;
  console.log('[tilawa] releaseEngine:', JSON.stringify({ refCount: sharedEngineRefCount }));
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    const engines = [...sharedEnginePromises.values()];
    sharedEnginePromises.clear();
    sharedLoads.clear();
    sharedEngineRefCount = 0;
    sharedWarmupState = 'idle';
    for (const p of engines) {
      void p.then((eng) => eng.unload().catch(() => undefined)).catch(() => undefined);
    }
  });
}

/**
 * Load the engine on demand. Dynamic import: `@tilawa/core/web` (and with
 * it `onnxruntime-web`) is fetched only when this function runs — never in
 * the first-paint bundle.
 *
 * Returns the MODULE-LEVEL shared instance for the tier (Job 1): repeat
 * calls — same screen, another screen, after navigation — resolve to
 * the same engine, and the first-session warm-up runs exactly once,
 * chained BEFORE the promise resolves, so "ready" always means
 * "warmed": a tap can no longer race the throwaway warm-up session
 * (the Coach race, 2026-12-02). Trade-off, accepted explicitly: the
 * first load now waits for the ~6 s warm-up once, in the background,
 * instead of the first take paying it mid-tap — but the take itself
 * then starts in ~0.16 s. Progress reports the warm-up as a second
 * 'warmup' stage (0 → 1) with a paint yield before the synchronous
 * construction, so the status line actually paints.
 */
export async function loadEngine(opts: LoadEngineOptions = {}): Promise<RecitationEngine> {
  const tier: EngineTier = opts.tier ?? readEngineTierChoice();
  const cached = sharedEnginePromises.get(tier);
  if (cached) {
    sharedEngineRefCount++;
    // Joining a load another caller started: progress + cancel for
    // this caller too, not the first caller's alone.
    return joinSharedLoad(cached, opts);
  }
  sharedEngineRefCount++;
  const shared: SharedLoad = {
    listeners: new Set(),
    lastProgress: null,
    interested: 0,
    internal: new AbortController(),
    settled: false,
  };
  const p = (async (): Promise<RecitationEngine> => {
    // Dynamic import — the only place the engine enters the bundle.
    const web = await import('@tilawa/core/web');
    webModule = web;
    // One-time v1 → v2 cache migration (Tilawa 2.0.1 migration guide):
    // the SDK downloads v2 model files into the same `tilawa-models`
    // Cache API cache but never deletes the cached 1.0 files, so clear
    // it once per device before the first v2 download. A failure here
    // must never break the load — log it and retry on the next load
    // (the flag is only set after a successful delete, or when the
    // Cache API is unavailable).
    if (typeof localStorage !== 'undefined' && !localStorage.getItem('ili_tilawa_v2_migrated')) {
      try {
        if (typeof caches !== 'undefined') {
          await caches.delete('tilawa-models');
        }
        localStorage.setItem('ili_tilawa_v2_migrated', '1');
      } catch (err) {
        console.warn('[tilawa] v1 cache clear failed, will retry next load:', err);
      }
    }
    // One-time v2 → v3 cache migration (same pattern as the v1 → v2
    // migration above): the SDK downloads v3 model files into the same
    // `tilawa-models` Cache API cache but never deletes the cached v2
    // files, so clear it once per device before the first v3 download.
    // Not strictly required — the v3 model key differs from the v2 key
    // and the cached reference self-heals via its byte-length check —
    // but it frees the dead ~25 MB v2 lite model. A failure here must
    // never break the load — log it and retry on the next load.
    if (typeof localStorage !== 'undefined' && !localStorage.getItem('ili_tilawa_v3_migrated')) {
      try {
        if (typeof caches !== 'undefined') {
          await caches.delete('tilawa-models');
        }
        localStorage.setItem('ili_tilawa_v3_migrated', '1');
      } catch (err) {
        console.warn('[tilawa] v2 cache clear failed, will retry next load:', err);
      }
    }
    let usedRecovery = false;
    const packaged = typeof document !== 'undefined' && typeof window !== 'undefined' &&
      (window.location.origin === 'https://localhost' || !!(window as Window & {Capacitor?: unknown}).Capacitor);
    const createTilawa: CpuStart = async (options) => {
      if (!preferRecovery) {
        try {
          // Packaged app: even Full uses local runtime files; only the
          // model tier changes. Website: SDK defaults (CDN runtime).
          return packaged
            ? await web.createTilawa({ ...options, threads: 1, providers: ['wasm'],
                wasmPaths: new URL('/tilawa/v2/runtime/ort/1.30.0/', window.location.origin).href })
            : await web.createTilawa(options);
        } catch (error) {
          if (options?.signal?.aborted || isEngineAbortError(error)) throw error;
          if (classifyLoadError(error, 'model').kind !== 'provider') throw error;
          console.warn('[tilawa] Primary backend unavailable. Retrying with local CPU runtime.');
        }
      }
      try {
        // CPU compatibility recovery (checker-load fix). v2.0 gates
        // this to the packaged app; the website keeps it too — a
        // provider failure in a phone browser must not brick the mic.
        // On the website the recovery loads the LITE tier (the old
        // website behaviour), never the 68 MB full model on CPU.
        const start = await loadRecovery();
        if (options?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        const engine = await start(packaged ? options : {
          ...options, tier: 'lite', assetBase: resolveTilawaAssetBase('lite'),
        });
        preferRecovery = usedRecovery = true;
        console.info('[tilawa] Compatibility CPU runtime active');
        return engine;
      } catch (error) {
        if (!isEngineAbortError(error)) recoveryLoader = undefined;
        throw error;
      }
    };
    // B-3: name a broken Cache API BEFORE the download starts — the
    // probe opens the cache and round-trips a test put/delete. A
    // failed probe does not block the load: the storage below falls
    // back to memory and the engine reports `storageDegraded`.
    const storageProbe = await probeRecognitionStorage();
    if (!storageProbe.ok) {
      console.warn('[tilawa] recognition storage probe failed, load will use in-memory storage:', storageProbe.reason);
    }
    // One storage instance for the whole load (both attempts): the
    // SDK's Cache API store, SHA-verified on cache hits, with an
    // in-memory fallback when the Cache API throws (B-3/B-4).
    const storage = createRecognitionStorage();
    // Per-stage progress (B-7): the SDK loads model + reference
    // concurrently and reports each stage separately, so the overall
    // fraction is byte-weighted (model + reference = 0..0.9, warmup =
    // 0.9..1.0) and clamped so it NEVER decreases — including across
    // a lite-fallback retry, which resets the per-stage fractions.
    const MODEL_BYTES: Record<'full' | 'lite', number> = { full: 68114094, lite: 24869045 };
    const REFERENCE_BYTES = 8517268;
    type ProgressStage = 'model' | 'reference' | 'warmup';
    const stageFractions: Record<ProgressStage, number> = { model: 0, reference: 0, warmup: 0 };
    let lastOverall = 0;
    let currentLoadTier: EngineTier = tier;
    let downgradedFlag = false;
    const emitProgress = (
      stage: ProgressStage,
      stageFraction: number,
      fromCache: boolean,
      loaded: number,
      total: number,
    ): void => {
      stageFractions[stage] = Math.max(0, Math.min(1, stageFraction));
      const modelBytes = MODEL_BYTES[currentLoadTier === 'full' ? 'full' : 'lite'];
      const modelWeight = (modelBytes / (modelBytes + REFERENCE_BYTES)) * 0.9;
      const refWeight = 0.9 - modelWeight;
      let overall =
        stageFractions.model * modelWeight + stageFractions.reference * refWeight + stageFractions.warmup * 0.1;
      if (overall < lastOverall) overall = lastOverall;
      else lastOverall = overall;
      const progress: EngineLoadProgress = {
        stage,
        fraction: stageFractions[stage],
        stageFraction: stageFractions[stage],
        overallFraction: overall,
        loaded,
        total,
        fromCache,
        tier: currentLoadTier,
        tierLabel: tierLabel(currentLoadTier),
        ...(downgradedFlag ? { downgraded: true } : {}),
      };
      shared.lastProgress = progress;
      for (const listener of [...shared.listeners]) {
        try { listener(progress); } catch { /* listener's problem */ }
      }
    };
    // Load one tier through the SDK. Extracted so a failed full-tier
    // load can retry with the bundled lite tier (see below).
    const loadTier = (loadTier: EngineTier): Promise<Tilawa> => {
      currentLoadTier = loadTier;
      return createTilawa({
        tier: loadTier,
        // v3 models, pinned explicitly (2.4.0 defaults to "v3"; the pin
        // survives any future default change).
        models: 'v3',
        // TELEMETRY OFF, always (2.3.0+): Tilawa sends anonymous usage
        // counts + error stacks to tilawa.dev BY DEFAULT from 2.3.0.
        // Our privacy promise (and the Play data-safety declaration)
        // is that usage stays on the phone, so this must never be
        // removed. `false` returns a no-op before any store/fetch is
        // touched (dist/telemetry.js createTelemetry). Guarded by
        // tests/tilawa-engine-guard.test.mjs + the asset gate.
        telemetry: false,
        // B-1: the asset base is resolved lazily per tier (see
        // resolveTilawaAssetBase): full always from the Tilawa CDN
        // (68 MB, not bundled), lite from the bundled
        // https://localhost/tilawa/v2/ copy in the Capacitor app.
        assetBase: resolveTilawaAssetBase(loadTier),
        // B-3/B-4: the SHA-verifying, memory-fallback store (above).
        storage,
        signal: shared.internal.signal,
        // Always report, even when the first caller asked for no
        // progress: a later joiner may be listening (shared.listeners).
        onProgress: (p) => {
              // The SDK's 'warmup' events inside a tier load are ORT
              // session construction — part of the model stage, not
              // the app-level warmup below, which owns the 'warmup'
              // label. Map them onto 'model' (fraction is 1 by then:
              // the model bytes have already arrived).
              if (p.stage === 'warmup') {
                emitProgress('model', 1, p.fromCache, p.loaded, p.total);
              } else if (p.stage === 'model' || p.stage === 'reference') {
                emitProgress(p.stage, p.fraction, p.fromCache, p.loaded, p.total);
              }
            },
      });
    };
    let tilawa: Tilawa;
    let effectiveTier: EngineTier = tier;
    try {
      tilawa = await loadTier(tier);
    } catch (err) {
      // LITE FALLBACK: full is only ever requested when the user
      // explicitly chose it in Settings (lite is the default since
      // 2026-12-14). If its 68 MB download fails (no network, CDN
      // error), fall back to the lite model bundled in the app —
      // same scores (v3 A/B) — so the mic is never bricked by a
      // failed optional download. The failure is logged loudly and
      // the engine reports its real tier + downgraded flag, so the
      // fallback is observable, never silent; the downgrade notice
      // therefore only ever shows to a user who chose full. No
      // retry on abort: a cancelled load stays cancelled.
      // Note: the lite retry loads everything from the bundled
      // localhost assetBase, so it does not need the CDN — but if the
      // retry itself fails (e.g. a damaged bundle), the load rejects
      // as before.
      const aborted = shared.internal.signal.aborted || isEngineAbortError(err);
      if (aborted) throw err;
      if (tier !== 'full') throw classifyLoadError(err, 'model');
      console.error('[tilawa] full-tier load failed, falling back to bundled lite tier:', err);
      effectiveTier = 'lite';
      downgradedFlag = true;
      // The retry starts its own stage fractions; the overall
      // fraction stays clamped at its high-water mark (see above).
      stageFractions.model = 0;
      stageFractions.reference = 0;
      stageFractions.warmup = 0;
      try {
        tilawa = await loadTier('lite');
      } catch (retryErr) {
        if (shared.internal.signal.aborted || isEngineAbortError(retryErr)) throw retryErr;
        throw classifyLoadError(retryErr, 'model');
      }
      console.warn('[tilawa] lite fallback active: engine tier is lite, not full');
    }
    if (usedRecovery && !packaged) {
      effectiveTier = 'lite';
      downgradedFlag = tier !== 'lite';
    }
    // Permanent diagnostic: the adapter never reads backend/fallbacks —
    // log them once per load so live verification can report the actual
    // backend selected and any failed backend fallbacks. Console only.
    console.log('[tilawa] model-info:', JSON.stringify({
      id: tilawa.model.id,
      version: tilawa.model.version,
      tier: tilawa.model.tier,
      backend: tilawa.model.backend,
      fallbacks: tilawa.model.fallbacks,
    }));

    const engine: RecitationEngine = {
      tier: tilawa.model.tier ?? effectiveTier,
      effectiveTier,
      downgraded: effectiveTier !== tier,
      storageDegraded: storage.isDegraded(),
      modelId: tilawa.model.id,
      modelVersion: tilawa.model.version,
      backend: tilawa.model.backend,
      fallbacks: [...(tilawa.model.fallbacks ?? []), ...(usedRecovery ? ['Local CPU compatibility runtime 1.22.0'] : [])],
      prepareMicrophone(): PreparedMicCapture {
        return prepareMicrophoneStandalone();
      },
      startSession(sessionOpts: StartSessionOptions): RecitationSession {
        return createSession(tilawa, sessionOpts);
      },
      startFreeSearch(): FreeSearchSession {
        const session = tilawa.startFreeRecitation();
        let mic: Microphone | null = null;
        let latest: FreeSearchCandidate[] = [];
        let cb: ((c: FreeSearchCandidate[]) => void) | null = null;
        const unsub = session.subscribe((ev) => {
          if (ev.type !== 'position') return;
          const pos = ev as PositionEvent;
          const list = (pos.observed ?? []).map((o) => ({
            surah: o.word.surah,
            ayah: o.word.ayah,
            word: o.word.word,
            startSurah: o.span.start.surah,
            startAyah: o.span.start.ayah,
            confidence: o.confidence,
            state: pos.state,
          }));
          if (list.length > 0) {
            latest = list;
            cb?.(list);
          }
        });
        return {
          onCandidates(fn) { cb = fn; },
          async startMic(prepared?: PreparedMicCapture) {
            mic = await tilawa.listen(session, {
              vad: false,
              ...(prepared ? { prepared: prepared.handle } : {}),
            });
          },
          async stop() {
            try { await mic?.stop(); } catch { /* already stopped */ }
            mic = null;
            try { await session.end(); } catch { /* ended */ }
            unsub();
            return latest;
          },
          dispose() {
            unsub();
            try { session.dispose(); } catch { /* disposed */ }
          },
        };
      },
      async unload() {
        await tilawa.dispose();
      },
    };
    // Warm the first-session construction BEFORE resolving: the
    // caller sees 'ready' only once a real session starts fast.
    // A paint yield first, so the "Preparing recognition engine…"
    // status the caller shows from the progress callback below
    // actually paints before the main thread blocks.
    // B-9: a load cancelled while the model was downloading stays
    // cancelled — do not pay the ~6 s warm-up for a caller that
    // already walked away.
    if (shared.internal.signal.aborted) {
      throw engineAbortError();
    }
    if (!warmedEngines.has(engine)) {
      sharedWarmupState = 'warming';
      emitProgress('warmup', 0, true, 0, 1);
      await new Promise((r) => setTimeout(r, 0));
      const beforeWarm=sessionsCreated;
      setTimeout(()=>{
        if(!warmedEngines.has(engine)){
          if(sessionsCreated===beforeWarm){if(performance.now()-tapAt147>120000)warmupSession(engine);else sharedWarmupState="idle";}
          else {warmedEngines.add(engine);sharedWarmupState='warmed';}
        }
      },1500);
      emitProgress('warmup', 1, true, 1, 1);
    }
    // Terminal progress event: the load is done (warmed), overall 1.
    const doneProgress: EngineLoadProgress = {
      stage: 'done',
      fraction: 1,
      stageFraction: 1,
      overallFraction: 1,
      loaded: 1,
      total: 1,
      fromCache: true,
      tier: effectiveTier,
      tierLabel: tierLabel(effectiveTier),
      ...(effectiveTier !== tier ? { downgraded: true } : {}),
    };
    shared.lastProgress = doneProgress;
    for (const listener of [...shared.listeners]) {
      try { listener(doneProgress); } catch { /* listener's problem */ }
    }
    return engine;
  })();
  // B-5: cache the shared promise under the EFFECTIVE tier, not the
  // requested one — a fallbacked lite engine must not be cached
  // under 'full', or every later full request would silently get
  // lite for the page lifetime without re-attempting full. The move
  // is guarded: a concurrent explicit lite load that already owns
  // the 'lite' key keeps it (two live engines is the rarer evil
  // than evicting the newer load from the map).
  p.then((engine) => {
    if (engine.effectiveTier !== tier) {
      if (sharedEnginePromises.get(tier) === p) sharedEnginePromises.delete(tier);
      if (!sharedEnginePromises.has(engine.effectiveTier)) sharedEnginePromises.set(engine.effectiveTier, p);
    }
    // The derived promise must never reject unhandled: a failed load
    // is already handled by the p.catch below.
  }).catch(() => undefined);
  // A failed load must not poison the cache: drop it so a retry
  // re-runs the download instead of re-throwing the same rejection.
  sharedEnginePromises.set(tier, p);
  sharedLoads.set(p, shared);
  // Registered before any joiner handler, so `settled` is already
  // true when a joiner's cleanup runs.
  p.then(
    () => { shared.settled = true; },
    () => { shared.settled = true; sharedLoads.delete(p); },
  );
  p.catch(() => {
    if (sharedEnginePromises.get(tier) === p) sharedEnginePromises.delete(tier);
  });
  return joinSharedLoad(p, opts);
}

/**
 * Warm the first-session construction cost so the first real mic tap
 * starts listening at once. Measured 2026-11-27 (live, same page):
 * the first `startSession` of the page takes 6.4 s (tracker/checker
 * construction + JIT in `startMemorization`), the second 0.16 s.
 * Nothing buffers between the tap's `prepareMicrophone()` and
 * `listen()`, so every second of that gap is opening audio that never
 * reaches the model — the reciter's first words are lost before the
 * tracker can even acquire. Call once, in the background, after the
 * engine is ready (the reader's background engine warm, the coach's
 * `loadEngineNow`); the passage is arbitrary — any valid passage
 * warms the same construction — so a fixed 1:1 is used and no caller
 * has to thread its passage in. Creates and immediately disposes a
 * throwaway session: no mic, no audio, no subscribers, nothing
 * observed. Best-effort: a failed warmup must never break the real
 * tap, which creates its own session and surfaces errors.
 */
export function warmupSession(engine: RecitationEngine): void {
  if (warmedEngines.has(engine)) return;
  warmedEngines.add(engine);
  sharedWarmupState = 'warming';
  const startWallMs = Math.round(performance.now());
  console.log('[tilawa] warmup-start:', JSON.stringify({ wallMs: startWallMs, sessionsCreated }));
  try {
    const session = engine.startSession({
      surah: 1,
      fromAyah: 1,
      toAyah: 1,
      expected: [{ surah: 1, ayah: 1, text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ' }],
    });
    session.dispose();
    sharedWarmupState = 'warmed';
    // The race log (Job 0): did the warm-up beat the first real
    // session, or did a tap win? sessionsCreated is still 0 only
    // when no real session has been built yet.
    warmupBeatFirstSession = sessionsCreated === 0;
    console.log('[tilawa] warmup-done:', JSON.stringify({
      wallMs: Math.round(performance.now()),
      ms: Math.round(performance.now()) - startWallMs,
      beatFirstSession: warmupBeatFirstSession,
    }));
  } catch (err) {
    sharedWarmupState = 'failed';
    console.log('[tilawa] warmup-failed:', JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    // Best-effort warmup; the real tap creates its own session.
  }
}

function wordKey(ref: WordRef): string {
  return `${ref.surah}:${ref.ayah}:${ref.word}`;
}

/**
 * Test seam (Phase 1, mic upgrade): the session factory, exported so the
 * Node proof harness (tools/mic-phase1-verify.mjs) can drive the REAL
 * adapter — position/checker handling, anchor, graces, buildResult —
 * against the real engine + real recitation audio. Not used by app code
 * (app code goes through loadEngine()).
 */
export function createSession(tilawa: Tilawa, opts: StartSessionOptions): RecitationSession {
  sessionsCreated++;
  // Mic-lag diagnostics (2026-11-27): session-creation wall time on
  // the same performance.now() clock as the first-event logs. The
  // session is created in the mic tap (after the engine-ready await),
  // so with the harness-side tap reading this brackets the tap →
  // listen wait. One line per session; console only. Job 0: the
  // warm-up state at creation says which ran first — the throwaway
  // warm-up session or this real one.
  console.log('[tilawa] session-created:', JSON.stringify({ wallMs: Math.round(performance.now()), warmup: sharedWarmupState, warmupBeatFirstSession }));
  const coachMode: CoachMode = opts.coachMode ?? 'memory';
  // ONE MIC ONLY: the web Tilawa mic, always graded with the best
  // logic (evidence ledger, deferred live green, omission spans,
  // final classification, selective second pass). Any legacy
  // opts.micVariant value is ignored — there is no variant to pick.
  const micVariant: MicVariant = 'original';
  const session: TilawaSession = tilawa.startMemorization(
    { surah: opts.surah, fromAyah: opts.fromAyah, toAyah: opts.toAyah },
    {
      confirm: { after: 'next-word' },
      // Pronunciation beta: ONLY on explicit Pronunciation mode,
      // never on the second pass. Notes stay separate (below).
      ...(coachMode === 'pronunciation' && !opts.secondPass ? { pronunciation: true } : {}),
    } as Parameters<Tilawa['startMemorization']>[1],
  );
  const pronunciationNotes = new Map<string, PronunciationNote>();
  const lagSamples: number[] = [];
  let deliveredMs = 0;
  let lastLockedIndex = -1;
  let repeatCount = 0;
  // Diagnostic (mic-lag investigation): the gap between
  // session-created and session-ready is the tracker/checker
  // construction + JIT on the first session of the page; later
  // sessions are ~10x faster. If this gap is seconds, the take's
  // opening audio is lost before listen() starts (nothing buffers
  // between the tap's prepare and listen()).
  console.log('[tilawa] session-ready:', JSON.stringify({ wallMs: Math.round(performance.now()) }));

  // Expected words, indexed by "surah:ayah:word" (word 1-based in ayah).
  // WORD NUMBERING (2026-11-30 fix): keys are REF numbers — Uthmani
  // SPOKEN words, pause marks excluded. The list is built from
  // splitSpokenWords(uthmaniText), never from splitWords(display
  // text): the old raw split counted pause-mark tokens, so every
  // result word after a pause mark was numbered one (or two) too
  // high and the stored wordIndex named a neighbour. Non-spoken
  // tokens are excluded here, so buildResult never emits a
  // "mistake" for a pause mark itself.
  const expectedByKey = new Map<string, { ayah: ExpectedAyah; refWord: ReturnType<typeof splitSpokenWords>[number] }>();
  // REF -> display alignment, per ayah: the display list is the
  // caller's text (Indo-Pak in the coach), the REF list is Uthmani.
  // WordEvents carry displayIndex from this map.
  const refToDisplayByAyah = new Map<string, WordAlignment>();
  for (const ayah of opts.expected) {
    const uthmaniText = ayah.uthmaniText ?? ayah.text;
    const refWords = splitSpokenWords(uthmaniText);
    const displayWords = splitSpokenWords(ayah.text);
    refToDisplayByAyah.set(`${ayah.surah}:${ayah.ayah}`, alignWordLists(refWords, displayWords));
    for (const w of refWords) {
      expectedByKey.set(`${ayah.surah}:${ayah.ayah}:${w.index + 1}`, { ayah, refWord: w });
    }
  }
  /** Display (caller-text) rank for a REF word, or null on a split/merge with no 1:1 partner. */
  const displayIndexFor = (surah: number, ayah: number, refWordNum: number): number | null => {
    const alignment = refToDisplayByAyah.get(`${surah}:${ayah}`);
    if (!alignment) return null;
    return alignment.refToSpoken.get(refWordNum - 1) ?? null;
  };
  // Passage order: ayahs in range order, words in index order.
  const orderedKeys = [...expectedByKey.keys()].sort((a, b) => {
    const [sa, aa, wa] = a.split(':').map(Number);
    const [sb, ab, wb] = b.split(':').map(Number);
    return sa - sb || aa - ab || wa - wb;
  });
  const orderedIndex = new Map(orderedKeys.map((k, i) => [k, i]));
  // Ayah structure, for the boundary grace in buildResult().
  const ayahKeys = [...new Set(orderedKeys.map((k) => k.split(':').slice(0, 2).join(':')))];
  const ayahFirstWord = new Map<string, string>();
  const ayahLastWord = new Map<string, string>();
  for (const k of orderedKeys) {
    const ak = k.split(':').slice(0, 2).join(':');
    if (!ayahFirstWord.has(ak)) ayahFirstWord.set(ak, k);
    ayahLastWord.set(ak, k);
  }
  /* Alias horizons (whole-Quran harness): normalised sequence +
   * ayah key per passage index, and the precomputed hazards a
   * pending green must clear (2:68/69/70 share a 7-word head
   * prefix — a lock on the skipped ayah's prefix is really the
   * next ayah being recited). Pure precompute, passage-bounded. */
  const normalisedWords = orderedKeys.map(
    (k) => expectedByKey.get(k)!.refWord.normalised,
  );
  const ayahKeyByIndex = orderedKeys.map((k) => k.split(':').slice(0, 2).join(':'));
  const aliasHorizons = computeAliasHorizons(normalisedWords, ayahKeyByIndex);
  const precise=opts.positionGuard===true;
  const sequence=precise ? new PositionGuard(normalisedWords) : null;
  const exactOmissions=new Map<string,number>();
  const suspectEnds=new Map<string,number>();
  const resumeStarts=new Set<number>();
  const restarts = new ResumeEvidence();
  const boundaryReview = new Map<string,number[]>();
  const protectedBoundary=(i:number)=>{
    for(const indices of boundaryReview.values()) if(indices.includes(i))return true;
    return false;
  };
  const resumeConfirmed=new Set<number>();
  const ambiguousSkips=new Map<string,number[]>();
  const unresolvedEcho=new Set<number>();

  // Live state, updated from position + checker events.
  // H2 (2026-11-27): ONLY locked observations count as "reached".
  // `observed` is written ONLY in the locked branch of the position
  // handler below — an `ambiguous` acquisition guess never enters
  // it, so it can never turn an unobserved word into a definite
  // result. Ambiguous observations feed nothing except the anchor
  // tracker's ignore-list, the first-observed log value, and the
  // pre-lock ambiguous cover (head certification + short-ayah
  // fallback) — the only two places ambiguous evidence is trusted,
  // and only as a run.
  const observed = new Map<string, { confidence: number; timeMs: number; state: string }>();
  /* v1.35 evidence ledger (improved variant; recorded in both so a
   * result always says WHY a word is green, but only improved
   * classification/merge act on it): direct = tracker locked on
   * this exact word conf>=0.5; directWeak = locked conf<0.5;
   * spanEvidence = span/cover membership only (weak), upgraded to
   * 'span-clean' only under the near-zero absolute error budget. */
  const opening150=qalam150();
  const directLocks = new Map<string, { confidence: number; timeMs: number }[]>();
  const spanEvidence = new Map<string, 'span' | 'span-clean'>();
  const resolvedPending = new Map<string, {
    ev: CheckerEvent; suspectedTimeMs: number | null;
  }>();
  /** Words already lit live green by flushPendingGreen: a later
   * lock/resolution must never downgrade them to blue tracking. */
  const liveGreenKeys = new Set<string>();
  const resolvedCredited = new Set<string>();
  /* WS7 capture-loss: words due while level callbacks stopped
   * flowing (>2.5s gap while recording) — never missed. */
  const captureLossKeys = new Set<string>();
  /* WS1/WS3 live-green deferral + whole-Quran harness contiguity:
   * a direct lock (or a span-clean word, below) lights BLUE
   * immediately; green waits for pendingGreenGate — a supporting
   * direct lock within idx+1..idx+4, frontier within idx+8, the
   * 1.6 s checker-suspicion window elapsed, anchor landed, no
   * unresolved suspected omission covering it, no live alias
   * hazard. The old gate (any lock >=2 later, flushed only from
   * lock events, no timer) both greened skipped-ayah aliases and
   * stranded genuine tail/boundary words blue forever. A timer
   * now re-attempts the flush when the only blocker was time, so
   * a word whose support already landed greens even if no further
   * lock event arrives; it never emits after stop/dispose, and
   * the final classification still decides every word at stop. */
  const pendingGreen = new Map<string, {
    idx: number; confidence: number; timeMs: number;
    kind: 'direct' | 'span-clean';
  }>();
  const pendingSpans=new PendingSpans();
  const passageCheck=new PassageCheck();
  /** Audio time each checker id was first suspected (resolved
   * omission credit must postdate it — see resolvedCreditLock). */
  const suspectedTimeById = new Map<string, number>();
  const suspectedKeys = pendingSpans.keys;
  /** Unresolved suspected omissions by checker id -> passage idx. */
  const suspectedOmissionById = new Map<string, number>();
  /** Latest session-audio clock seen on any engine event. */
  let lastEventTimeMs = 0;
  /** Max passage index with a direct (conf>=0.5) lock, or -1. */
  let directFrontierIdx = -1;
  let pendingGreenTimer: ReturnType<typeof setTimeout> | null = null;
  // Maintain the support index incrementally. A long take no longer scans
  // all prior locks for every live callback. Withdrawals remove the index.
  const strongIndices = new Set<number>();
  const directIndicesSet = () => strongIndices;
  const addPendingGreen = (
    key: string, idx: number, confidence: number, timeMs: number,
    kind: 'direct' | 'span-clean',
  ) => {
    const prev = pendingGreen.get(key);
    pendingGreen.set(key, {
      idx,
      confidence: Math.max(confidence, prev?.confidence ?? 0),
      // Earliest evidence time stands: a later direct lock on a
      // span-clean word must not restart the suspicion window.
      timeMs: Math.min(timeMs, prev?.timeMs ?? Number.POSITIVE_INFINITY),
      kind: prev?.kind === 'direct' ? 'direct' : kind,
    });
  };
  let nextPendingAt=Infinity;
  const flushPendingGreen = (uptoIdx: number, nowMs = lastEventTimeMs) => {
    if (!pendingGreen.size || stopped) return;
    const frontierIdx = Math.max(uptoIdx, directFrontierIdx);
    const directIndices = directIndicesSet();
    const suspectedOmissions = [...suspectedOmissionById.values()];

    const blocked=(i:number) => {
      if(!precise) return suspectedOmissions;
      // A confirmed local sequence beyond the gap has independent evidence.
      // Keep the disputed positions protected, release the following run.
      for (const [id,start] of suspectedOmissionById) {
        if (i<start) continue;
        const end=suspectEnds.get(id) ?? start;
        if (i<=end) return [i];
        let resumed=false;
        for(let d=Math.max(end+1,i-3);d<=i;d++){
          if(directIndices.has(d) && !suspectedKeys.has(orderedKeys[d])) { resumed=true;break; }
        }
        if(!resumed && !resumeConfirmed.has(i)) return [i];
      }
      return [];
    };
    let earliestTimeHoldMs = Number.POSITIVE_INFINITY;
    for (const [k, pg] of [...pendingGreen]) {
      if (flagged.has(k) || uncertainFlags.has(k) || suspectedKeys.has(k)) {
        pendingGreen.delete(k);
        continue;
      }
      // A leap across a word can be followed by a checker event in
      // the same audio tick. Never let that leap certify the previous
      // candidate. Give the checker its full window around gaps.
      const contiguous=directIndices.has(pg.idx+1);
      const delay=precise && (resumeConfirmed.has(pg.idx) || (contiguous && directIndices.has(pg.idx+2)))
        ? (pg.confidence>=.8 && contiguous && directIndices.has(pg.idx+2) && !aliasHorizons.has(pg.idx) ? 350 : 700) : PENDING_GREEN_MIN_DELAY_MS;
      if(precise && (protectedBoundary(pg.idx) || unresolvedEcho.has(pg.idx) || withdrawnKeys.has(k) || captureLossKeys.has(k) || checkerUncertainKeys.has(k))){pendingGreen.delete(k);continue;}
      const decision = pendingGreenGate({
        idx: pg.idx, timeMs: pg.timeMs, nowMs: nowMs + PENDING_GREEN_MIN_DELAY_MS - delay, frontierIdx,
        directIndices, anchorIndex, scoringFloorIndex,
        aliasHazards: aliasHorizons.get(pg.idx),
        suspectedOmissionIndices: blocked(pg.idx),
      });
      if (decision === 'drop') { pendingGreen.delete(k); continue; }
      if (decision === 'hold') {
        // Only a pure time hold gets a timer: alias/suspected/
        // support holds are released by the next engine event,
        // and a timer must not spin against them.
        const timeOnly = pendingGreenGate({
          idx: pg.idx, timeMs: pg.timeMs,
          nowMs: Number.POSITIVE_INFINITY, frontierIdx,
          directIndices, anchorIndex, scoringFloorIndex,
          aliasHazards: aliasHorizons.get(pg.idx),
          suspectedOmissionIndices: blocked(pg.idx),
        }) === 'flush';
        if (timeOnly) {
          earliestTimeHoldMs = Math.min(
            earliestTimeHoldMs, pg.timeMs + delay,
          );
        }
        continue;
      }
      pendingGreen.delete(k);
      liveGreenKeys.add(k);
      const [ss, aa, ww] = k.split(':').map(Number);
      emitWord({ surah: ss, ayah: aa, word: ww },
        selfCorrected.has(k) ? 'self-corrected' : 'correct', pg.confidence);
    }
    // Never delay a newly eligible word behind a timer for a different
    // candidate. Re-evaluate all safety checks and the session clock on fire.
    if(precise && pendingGreenTimer!==null&&earliestTimeHoldMs<nextPendingAt){
      clearTimeout(pendingGreenTimer);pendingGreenTimer=null;
    }
    if (Number.isFinite(earliestTimeHoldMs) && !stopped
      && pendingGreenTimer === null) {
      nextPendingAt=earliestTimeHoldMs;
      // Wall delay approximates the remaining audio-time window
      // (realtime mic). The callback re-runs the full gate with
      // the latest known session clock — in a faster-than-realtime
      // harness that clock has advanced past the window by then,
      // and after stop it emits nothing at all.
      // +500 ms grace for engine drain lag: the checker suspicion
      // this window waits for is timestamped in audio time and
      // must have had wall time to be emitted.
      const delayMs = Math.max(50, earliestTimeHoldMs - nowMs) + (precise ? 30 : 500);
      pendingGreenTimer = setTimeout(() => {
        pendingGreenTimer = null;nextPendingAt=Infinity;
        if (stopped) return;
        if (paused) {
          // No audio is flowing; wait for resume + its events.
          pendingGreenTimer = setTimeout(() => {
            pendingGreenTimer = null;
            if (!stopped && !paused) {
              flushPendingGreen(directFrontierIdx, lastEventTimeMs);
            }
          }, 500);
          (pendingGreenTimer as { unref?: () => void }).unref?.();
          return;
        }
        // The wall window has elapsed with no checker suspicion
        // arriving on the audio already delivered.
        flushPendingGreen(
          directFrontierIdx,
          Math.max(lastEventTimeMs, earliestTimeHoldMs),
        );
      }, delayMs);
      (pendingGreenTimer as { unref?: () => void }).unref?.();
    }
  };
  let lastLevelWallMs = 0;
  const evidenceFor = (key: string): WordEvidence => {
    if (resolvedCredited.has(key)) return 'resolved';
    const locks = directLocks.get(key);
    if (locks?.some((l) => l.confidence >= ANCHOR_MIN_CONFIDENCE)) return 'direct';
    if (spanEvidence.has(key)) return spanEvidence.get(key)!;
    if (locks?.length) return 'direct-weak';
    if (flagged.has(key)) return 'checker';
    return 'none';
  };
  const flagged = new Map<string, CheckerEvent>();
  /**
   * Words the checker flagged and then doubted (`resolved` /
   * `uncertain` state), or flagged before the anchor where the
   * alignment is too weak to trust (Phase 1, mic upgrade): kept and
   * reported as "uncertain" (neutral), never a definite error, never
   * in the mistake log. A later confirmed flag for the same word
   * promotes it back to `flagged` (definite beats uncertain).
   */
  const uncertainFlags = new Map<string, CheckerEvent>();
  /* Improved: every checker 'uncertain' verdict is remembered as
   * evidence against weak-lock credit, even on observed words
   * (husary/sudais 79:3: wrong_word uncertain on the omitted word
   * was previously discarded as checker noise). */
  const checkerUncertainKeys = new Set<string>();
  /**
   * Words the checker flagged and the reciter then corrected
   * (`resolved`, v1.17): genuinely recited right — counts as correct,
   * never uncertain, never outstanding. A later CONFIRMED flag for the
   * same word (a repeat gone wrong) still beats it in buildResult.
   */
  const selfCorrected = new Map<string, CheckerEvent>();
  /**
   * Live `due` suspected omissions (v1.17): provisional "still owed"
   * flags, keyed by word. Taken down when the same checker id ends
   * resolved/uncertain/confirmed. Never in the final result.
   */
  const provisionalFlags = new Map<string, CheckerEvent>();
  const withdrawnKeys = new Set<string>(); // v1.30 check-gap excludes withdrawn
  /**
   * Last live status emitted per word (v1.17 latency/churn): the
   * tracker re-emits a locked word on every position event, and each
   * emit used to drive a React setState in both screens. Identical
   * repeats are suppressed here; any status CHANGE still emits, so
   * live lights can never go stale.
   */
  const lastEmittedStatus = new Map<string, CoachWordStatus>();
  /** Final checker state per mistake id (v1.17): the mistake log
   *  keeps only ids whose FINAL state is confirmed — an id that
   *  ended resolved/uncertain is never logged, whatever
   *  session.mistakes() returns. */
  const checkerFinalState = new Map<string, string>();
  const orderOfKey = new Map<string, number>();
  let order = 0;
  let trackerState = 'acquiring';
  /** Passage index of the first expected word the tracker observed, or null.
   * ANY state, logging only — since 2026-11-27 (H3) it NEVER feeds the
   * stop-time anchor fallback: an `ambiguous` acquisition guess must
   * not become the anchor. */
  let firstObservedIndex: number | null = null;
  /** Passage index of the first expected word observed while LOCKED at
   * or after the anchor floor, or null. The stop-time anchor fallback. */
  let firstLockedIndex: number | null = null;
  /**
   * ANCHOR FLOOR (H1, 2026-11-27): the anchor may not land before the
   * first word of the ayah BEFORE the reciter's start ayah (one ayah
   * of slack for a half-visible ayah above the recorded topmost one).
   * 0 when no start ayah was given (coach) or the start ayah is the
   * passage head. A lock onto the passage head can then never become
   * the anchor — the failure mode that silently defeated the first
   * anchor fix — while a genuine start one ayah early still can.
   */
  let anchorFloorIndex = 0;
  /* v1.35 improved: scoring floor = first word of the explicit
   * start ayah. Words before it are not-reached, never missed —
   * even when the declared passage carries one slack ayah before
   * it for acquisition context. Original: floor is that slack
   * ayah's first word (one ayah of slack), as before. */
  let scoringFloorIndex = 0;
  /** True only when an explicit start ayah was given AND found in
   * the passage (provisional-anchor gate). */
  let explicitStart = false;
  if (opts.startAyah) {
    const startAyahKey = `${opts.startAyah.surah}:${opts.startAyah.ayah}`;
    const startPos = ayahKeys.indexOf(startAyahKey);
    if (startPos < 0) {
      // v1.35: never silently fall back to the whole passage — the
      // caller must rebuild the range around the start ayah. Log
      // loudly; scoring proceeds from the passage head only because
      // no better declaration exists in this session.
      console.log('[tilawa] start-ayah-not-in-passage:', JSON.stringify({
        startAyah: startAyahKey, passage: `${ayahKeys[0]}..${ayahKeys[ayahKeys.length - 1]}`,
      }));
    } else {
      scoringFloorIndex = orderedIndex.get(ayahFirstWord.get(startAyahKey)!) ?? 0;
      anchorFloorIndex = scoringFloorIndex;
      explicitStart = true;
    }
  }
  /**
   * START ANCHOR (Mehran, 2026-11-26 — mid-page starts marked from the
   * top). The passage is always declared from its first ayah, so the
   * tracker starts expecting word 1 even when the reciter starts
   * mid-page. The anchor is where he ACTUALLY started: the first word
   * of the first run of >= 3 consecutive LOCKED observations (see
   * lib/recitation-anchor.ts). Words before it were never attempted:
   * they are `not-reached`, never flagged live or at stop — the anchor
   * grace BEATS checker flags (a deliberate change to the old grace (A)
   * below, which a confirmed flag defeated). From-the-top start: the
   * anchor is passage index 0, so nothing is suppressed.
   *
   * FIRST-WORD FIX (Mehran, 2026-11-27 — the mic could not capture the
   * first words): the first lock's committed span covers the
   * acquisition audio the tracker consumed as context, so once the
   * 3-run confirms the take, the anchor moves to the span's start
   * (clamped to the floor) and the span's words count as observed —
   * but ONLY when the span is clean (confidence >= 0.5, per <= 0.1):
   * a span covering a skipped word runs per 0.207 and is not trusted
   * at all. Head words the phrase cutter drops before any lock (the
   * 1:1 basmala) are certified instead by the pre-lock ambiguous run
   * that followed them (>= 2 events, per <= 0.05, cost <= 0.01,
   * covering the head contiguously from the floor — see
   * ambiguousPrefixCover; the controls show no 1:1 ambiguous event
   * at all when 1:1 was skipped). The same cover decides a take that
   * never locks (short-ayah fallback, see buildResult). Words
   * between a certified head and the lock's span start — an ayah
   * skipped inside the acquisition window — are the acquisition gap:
   * not-reached unless the checker confirms a skip for one of them.
   * A take that never locks AND has no clean ambiguous cover still
   * has no anchor and reports `unclear`.
   *
   * Until the anchor is known, checker events are BUFFERED (never
   * emitted, never recorded): a flag fired while the tracker is still
   * finding where he started may be about words he never attempted.
   * Once the anchor is known the buffer is flushed — flags at/after it
   * are applied, flags before it are dropped — EXCEPT a confirmed
   * skip the tracker demonstrably passed over (see
   * preAnchorFlagStands()). At stop() the anchor is resolved with its
   * fallback and any still-buffered events are flushed silently
   * (recorded for buildResult, not re-emitted live).
   *
   * HARDENED 2026-11-27 (H1/H3): the run ignores locks below the
   * floor, locks the tracker is less than half-sure of, and locks in
   * the first 500 ms (see lib/recitation-anchor.ts); the stop-time
   * fallback is the first locked word at/after the floor, never an
   * ambiguous guess — a take that never locks has NO anchor and
   * reports `unclear` unless the short-ayah fallback fires. The
   * anchor index is logged when it lands (and returned in
   * SessionResult), so the next phone test can prove where it landed.
   */
  const anchorTracker = new AnchorTracker({ floorIndex: anchorFloorIndex, mode: 'weighted' });
  /** Passage index of the anchor once known live, else null. */
  let anchorIndex: number | null = null;
  /** Checker events received before the anchor was known. */
  const pendingCheckerEvents: CheckerEvent[] = [];
  /** True once any position event arrived with state 'locked'. */
  let everLocked = false;
  /** Position events received, any state (see AudioHealth). */
  let positionEvents = 0;
  /**
   * First-event timing diagnostics (mic-lag investigation, 2026-11-27):
   * wall-clock (performance.now()) + session-audio ms of the first
   * position event, first lock (with its committed span + basmala
   * prefix), and first mic level callback — logged once per take so a
   * harness (or a phone console) can split the lag into capture vs
   * decode vs acquisition. Console only; no behaviour change.
   */
  let firstPositionLogged = false;
  let firstLockLogged = false;
  let firstLevelLogged = false;
  /** Wall ms of the first position / first lock / first level events (Job 3 latency splits). */
  let firstPositionWallMs: number | null = null;
  let firstLockWallMs: number | null = null;
  let firstLevelWallMs: number | null = null;
  /** Wall ms of the tap that prepared this take's capture (0 = file-driven / unknown). */
  let tapWallMsRef = 0;
  /**
   * First-lock detail for the result (Job 0/Job 3): span per/conf +
   * words before the first locked word. Set once, at the first lock.
   */
  let firstLockDetail: SessionResult['firstLock'] = null;
  /**
   * Misfit-hold tracking (Job 0/Job 2): the tracker re-emits the old
   * locked anchor with `hold: 'start'` while it re-acquires — the
   * adapter used to discard that field entirely. `holding` is true
   * from a hold-start until a later event without `hold` (a fresh
   * lock elsewhere, or a lock that is not a hold).
   */
  let holding = false;
  let holdStartTimeMs: number | null = null;
  /** Last locked position event's wall ms (re-anchor trigger signal). */
  let lastLockedWallMs: number | null = null;
  /**
   * Tracker-lag diagnostics (2026-11-27, mic perfection): wall ms of
   * listen-start + audio ms already delivered before it (the tap
   * buffer), so each position event's lag behind real time is
   * (wall − listenStartWall + preListenAudioMs − timeMs). A lag that
   * stays flat means the model drains at/above real time; a lag that
   * grows through the take means it drains slower and the live
   * highlighting trails the voice. Logged as a summary at stop.
   */
  let listenStartWallMs: number | null = null;
  let preListenAudioMsRef = 0;
  let firstLockLagMs: number | null = null;
  let lastLagMs: number | null = null;
  let maxLagMs = 0;
  /**
   * First-lock span (mic first-word fix, 2026-11-27): the committed
   * match of the take's first lock, as passage indices — set only when
   * the span is clean (confidence >= 0.5, per <=
   * FIRST_LOCK_SPAN_MAX_PER). Its words are the acquisition context
   * the lock consumed; they were recited, so they count as observed
   * and the anchor starts at the span start (clamped to the floor).
   * Null when the first lock's span is dirty or absent: no span word
   * is trusted and the anchor falls back to the run as before. Only
   * the FIRST lock ever sets this — later (local) events' spans are
   * whole local runs, which a mid-run skip would also span.
   */
  let firstLockSpan: { startIndex: number; endIndex: number } | null = null;
  /**
   * First-lock span start, whether the span is clean or dirty
   * (2026-11-27, mic perfection): the span's start is where the
   * tracker's committed match began even when the match itself is
   * dirty. Used for the acquisition-gap grace (words between the
   * certified head and the span start sat inside the acquisition
   * window — unproven, never missed unless the checker confirms
   * them). Raw passage index (not floor-clamped); only the FIRST
   * lock ever sets it.
   */
  let firstLockSpanStartIndex: number | null = null;
  /** First-lock span end + per/cost, clean or dirty (round 2):
   * the muqattaat head-certification span leg judges the span's
   * start/end/dirtiness as positive evidence — see
   * headCertFirstLockSpanDecision in recitation-anchor.ts. */
  let firstLockSpanEndIndex: number | null = null;
  let firstLockSpanPer: number | null = null;
  let firstLockSpanCost: number | null = null;
  /** Last head-certification evaluation (either leg), for the
   * stop-time diagnostics log: which gate fired or refused. */
  let headCertDiag: Record<string, unknown> | null = null;
  /**
   * First-lock span when it FAILS the clean gate (2026-11-27): a
   * dirty span is trusted for no word — but its dirt is itself
   * evidence (a span covering a skipped word runs per ~0.2). Its
   * words are graced (not-reached, never missed via the went-past
   * rule) UNLESS the checker confirms a skip for one of them — see
   * preAnchorFlagStands(). Null when the first lock's span is clean
   * or absent.
   */
  let firstLockSpanDirty: { startIndex: number; endIndex: number } | null = null;
  /**
   * Pre-lock ambiguous observations of expected words (2026-11-27,
   * mic perfection — generalises the old basmala-only list). Each
   * entry is the observation's committed span as passage indices,
   * with the tracker's own per/cost/confidence. Recorded only while
   * the take has never locked: after the first lock the take is
   * following, and later ambiguous events are re-acquisition, not
   * head evidence. Judged only as a run (see
   * ambiguousPrefixCover): a single stray guess proves nothing.
   * Capped — a take's acquisition is seconds, not minutes.
   */
  const preLockAmbiguous: { spanStartIdx: number; spanEndIdx: number; confidence: number; per: number; cost: number }[] = [];
  /** True once the head-certification rule has fired for this take. */
  let headCertified = false;
  /** Certified head range [start, end] (passage indices), or null. */
  let headCertifiedRange: { startIndex: number; endIndex: number } | null = null;
  /**
   * Acquisition-gap grace range (2026-11-27): words between the
   * certified head's end and the first lock's span start — inside
   * the acquisition window, unproven either way. Not-reached unless
   * the checker confirms a skip for one of them. Null when there is
   * no gap (the span follows the head immediately, the normal TOP
   * case) or the head was never certified.
   */
  let acquisitionGap: { startIndex: number; endIndex: number } | null = null;
  /** Mic-capture health, from Tilawa's onLevel callbacks (raw worklet
   * frames, before resampling/tracking). Silence reports about -120 dBFS. */
  let levelCallbacks = 0;
  let maxLevelDb = -120;
  let audibleCallbacks = 0;
  const getAudioHealth = (): AudioHealth => ({
    levelCallbacks,
    maxLevelDb,
    audibleCallbacks,
    everAudible: audibleCallbacks >= AUDIBLE_CALLBACKS_MIN,
    silentInput: levelCallbacks >= SILENT_CALLBACKS_MIN && maxLevelDb <= SILENT_DBFS,
    positionEvents,
    everLocked,
  });
  /** Record one onLevel sample, then forward it to the UI meter. */
  const recordLevel = (db: number) => {
    const nowWall = performance.now();
    if (lastLevelWallMs > 0 && nowWall - lastLevelWallMs > 2500 && !paused) {
      // Capture interrupted: the word the tracker was on (and the
      // next few due) cannot be judged missed.
      if (lastLockedIndex >= 0) {
        for (let k = lastLockedIndex; k <= Math.min(orderedKeys.length - 1, lastLockedIndex + 3); k++) {
          captureLossKeys.add(orderedKeys[k]);
        }
      }
      console.log('[tilawa] capture-loss:', JSON.stringify({ gapMs: Math.round(nowWall - lastLevelWallMs) }));
    }
    lastLevelWallMs = nowWall;
    levelCallbacks++;
    if (!firstLevelLogged) {
      firstLevelLogged = true;
      firstLevelWallMs = Math.round(performance.now());
      console.log('[tilawa] first-level:', JSON.stringify({ wallMs: firstLevelWallMs }));
    }
    if (db > maxLevelDb) maxLevelDb = db;
    if (db > AUDIBLE_DBFS) audibleCallbacks++;
    opts.onLevel?.(db);
  };
  let mic: Microphone | null = null;
  /**
   * The take's tap buffer (Phase 2): set in startMic() from the
   * prepared capture. stop() drains its take recording; abort() /
   * dispose() discard it. Null for file-driven sessions (no mic
   * capture → no recording, honestly null in the result).
   */
  let takeTap: TapBufferController | null = null;
  let continuous: TapBufferController['pipe'] | null = null;
  /** The take recording drained by stop(), attached to the result by buildResult(). */
  let takeRecording: TakeRecording | null = null;
  /** The AudioContext behind the prepared mic capture (set in
   * startMic). Suspending it is how pause() stops audio reaching the
   * tracker — Tilawa exposes no pause of its own. Null for file-driven
   * sessions, where pause() is a no-op. */
  let preparedContext: AudioContext | null = null;
  /** True while the take is paused (see pause()/resume()). */
  let paused = false;
  let stopped = false;
  let stopPromise: Promise<SessionResult> | null = null;
  let abortPromise: Promise<void> | null = null;
  /** True once endSegment() has run (Job 2 restart). */
  let segmentEnded = false;
  let endSegmentPromise: Promise<SessionResult> | null = null;

  const emitWord = (ref: WordRef, status: CoachWordStatus, confidence?: number, feedbackGroup?: string) => {
    const entry = expectedByKey.get(wordKey(ref));
    if (!entry) {
      // A missed lookup for a word INSIDE the declared passage is a
      // genuine anomaly now (numbering mismatch used to make it
      // routine); a word outside the passage is the tracker's
      // off-passage following and stays silent.
      if (ayahFirstWord.has(`${ref.surah}:${ref.ayah}`)) {
        console.log('[tilawa] emitWord: no expected word for', wordKey(ref));
      }
      return;
    }
    if (!opts.onWord) return;
    const key = wordKey(ref);
    if (lastEmittedStatus.get(key) === status) return;
    lastEmittedStatus.set(key, status);
    opts.onWord({
      // REF 0-based rank (refWord.index is the spoken rank now that
      // expectedByKey is built from splitSpokenWords), Uthmani
      // display, plus the aligned display rank for the caller's text.
      wordIndex: entry.refWord.index,
      surah: ref.surah,
      ayah: ref.ayah,
      word: ref.word,
      status,
      confidence,
      display: entry.refWord.display,
      displayIndex: displayIndexFor(ref.surah, ref.ayah, ref.word),
      provisional: true,
      feedbackGroup,
    });
  };

  /**
   * Mark every expected word in a passage range as observed (locked),
   * in passage order, and light it live — the shared half of the
   * first-lock span and head-certification rules. A checker flag still beats
   * `seen` at stop (buildResult checks flags before `seen`); live, a
   * flagged word is never lit, and a flag arriving later un-lights it
   * via applyCheckerEvent. The UI dedupes repeat 'correct' events by
   * key, so the range's end word being re-emitted by the handler's own
   * live-light below is a no-op.
   */
  const markRangeObserved = (
    startIdx: number, endIdx: number, confidence: number, timeMs: number,
    spanPer?: number,
    opts2?: { forceClean?: boolean; emitLive?: boolean },
  ) => {
    // Span membership is WEAK evidence, recorded as such
    // (span-clean only under the near-zero absolute error budget,
    // or forceClean from head-certification v2's own gates) and
    // lights BLUE tracking live. Span-clean words now also enter
    // pendingGreen (span-live): they may light green live under
    // exactly the same gate as a direct lock — support lock,
    // frontier, suspicion window, alias, anchor — instead of
    // staying blue until stop while the final result calls them
    // correct (page-603-604: final green after the boundary, no
    // live green at all). Weak span words never enter pending.
    const clean = opts2?.forceClean === true
      || (spanPer !== undefined && spanIsClean(spanPer, endIdx - startIdx + 1));
    for (let i = startIdx; i <= endIdx; i++) {
      const k = orderedKeys[i];
      // Record span evidence even when a WEAK direct lock exists
      // (round 2, 36:1: the head itself locked weak at conf 0.12,
      // so the old directLocks guard suppressed the head-cert
      // span-clean credit and the word graded direct-weak /
      // not-reached despite live green). evidenceFor() still
      // prefers a strong direct lock over span evidence.
      const prevEv = spanEvidence.get(k);
      if (prevEv !== 'span-clean') spanEvidence.set(k, clean ? 'span-clean' : 'span');
      if (clean && confidence >= ANCHOR_MIN_CONFIDENCE
        && !flagged.has(k) && !uncertainFlags.has(k) && !suspectedKeys.has(k)) {
        addPendingGreen(k, i, confidence, timeMs, 'span-clean');
      }
      // A resolved-credited word in the range greens live only
      // through the same pending gate (support/frontier/alias/
      // re-suspicion) — checker resolutions can flip-flop, so no
      // live green bypasses the gate (jump2 6:18:1 shape).
      if (resolvedCredited.has(k)
        && !flagged.has(k) && !uncertainFlags.has(k) && !suspectedKeys.has(k)) {
        addPendingGreen(k, i, confidence, timeMs, 'direct');
      }
      if (observed.has(k)) continue;
      observed.set(k, { confidence, timeMs, state: 'span' });
      orderOfKey.set(k, order++);
      // Phase 1: an uncertain word (checker flagged, then doubted)
      // never lights green — like a flagged word, it stays amber.
      // Blue tracking now; green only via flushPendingGreen below.
      if (opts2?.emitLive !== false && !flagged.has(k) && !uncertainFlags.has(k)
        && !liveGreenKeys.has(k)) {
        const [s, a, w] = k.split(':').map(Number);
        emitWord({ surah: s, ayah: a, word: w }, 'tracking', confidence);
      }
    }
    if (opts2?.emitLive !== false) flushPendingGreen(directFrontierIdx, timeMs);
  };

  /**
   * The ambiguous-prefix cover (2026-11-27, mic perfection): the
   * longest passage range [start..end] the pre-lock ambiguous
   * evidence covers contiguously from its earliest span start, using
   * only trustworthy observations (confidence >= 0.5 — the anchor
   * floor; per <= `maxPer`, cost <= `maxCost` — the basmala bar by
   * default, measured per-0 on clean audio). Spans are the tracker's
   * committed matches, so a span [s..e] covers every word in it, not
   * just its observed end-word. Requires >= 2 qualifying events and
   * >= `minWords` covered words: a single stray guess proves nothing.
   * The start is clamped to the anchor floor — nothing below the floor
   * is ever certified (H1). Null when no such cover exists. Pure: safe
   * to call at the first lock (head certification) and at stop (the
   * short-ayah fallback). The fallback passes the relaxed Phase 1
   * ceilings and `minWords = min(2, passage length)` so a 1-word
   * passage can still be certified; head certification keeps the
   * strict defaults.
   */
  const ambiguousPrefixCover = (
    maxPer: number = HEAD_AMBIGUOUS_MAX_PER,
    maxCost: number = HEAD_AMBIGUOUS_MAX_COST,
    minWords: number = 2,
    // Head-certification v2 only: a muqattaat head may produce a
    // single ambiguous event. Every other caller keeps >= 2.
    minEvents: number = 2,
  ): {
    startIndex: number; endIndex: number; maxPer: number;
    rawStartIndex: number; events: number;
  } | null => {
    const qualifying = preLockAmbiguous.filter(
      (a) =>
        a.confidence >= ANCHOR_MIN_CONFIDENCE &&
        a.per <= maxPer &&
        a.cost <= maxCost,
    );
    if (qualifying.length < minEvents) return null;
    const rawStartIndex = Math.min(...qualifying.map((a) => a.spanStartIdx));
    const start = Math.max(rawStartIndex, anchorFloorIndex);
    const covered = new Set<number>();
    for (const a of qualifying) {
      for (let i = Math.max(a.spanStartIdx, start); i <= a.spanEndIdx; i++) covered.add(i);
    }
    let end = start - 1;
    while (covered.has(end + 1)) end++;
    if (end - start + 1 < minWords) return null;
    return {
      startIndex: start, endIndex: end,
      maxPer: Math.max(...qualifying.map((a) => a.per)),
      rawStartIndex, events: qualifying.length,
    };
  };

  /**
   * Whether a checker flag for word `idx` stands even though the word
   * sits before the anchor (2026-11-27, mic perfection — gap 2). The
   * anchor grace exists because the checker can flag words the
   * reciter never attempted — but a CONFIRMED skip the tracker
   * demonstrably passed over is a real skip, not an un-attempted head
   * word. The MID control proves the distinction: on a clean
   * mid-page start the checker confirms NOTHING for the head words
   * (its suspected flags resolve); a confirmed omitted/skipped flag
   * fires only when the tracker's committed path jumps over the word.
   * Two shapes qualify:
   *  (i) the word lies inside the first lock's DIRTY span — the
   *      span's dirt IS the skip (a span covering a skipped word
   *      runs per ~0.2), so the flag names the skipped word;
   *  (ii) the word lies at/after the first word the tracker
   *      demonstrably followed (first lock's span start, else first
   *      locked word) — the take reached past it, so it was skipped,
   *      not un-attempted.
   * Only confirmed missed-class flags qualify: a wrong_word before
   * the anchor stays dropped (the alignment there is too weak to say
   * WHICH word was wrong).
   */
  const preAnchorFlagStands = (ev: CheckerEvent, idx: number): boolean => {
    // v1.35 improved: nothing before the explicit start ayah is
    // ever missed — those words were not attempted in this take.
    if (idx < scoringFloorIndex) return false;
    if (ev.state !== 'confirmed') return false;
    if (ev.errorClass !== 'omitted_word' && ev.errorClass !== 'skipped_passage') return false;
    if (
      firstLockSpanDirty !== null &&
      idx >= firstLockSpanDirty.startIndex &&
      idx <= firstLockSpanDirty.endIndex
    ) {
      return true;
    }
    const firstFollowed = firstLockSpan !== null ? firstLockSpan.startIndex : firstLockedIndex;
    if (firstFollowed !== null && idx >= firstFollowed) return true;
    return false;
  };

  /**
   * Apply one checker event.
   *
   * Checker lifecycle (Tilawa SDK): a mistake is `suspected` first,
   * then ends in exactly one final state — `confirmed`, `resolved`
   * (the reader corrected themselves, or a skip was recovered) or
   * `uncertain` (too unclear to judge). A suspected omission read
   * past may be re-sent with `due: true` (provisional, "still owed").
   *
   * v1.17 state model — the states are mutually exclusive per word:
   *  - `due` suspected: provisional live flag only; never counted,
   *    never saved, taken down by its final state.
   *  - `confirmed` at/after the anchor (or a standing pre-anchor
   *    skip): definite mistake (wrong/missed/extra).
   *  - `confirmed` before the anchor that does not stand: weak
   *    alignment evidence — uncertain, never definite.
   *  - `resolved`: self-corrected. The word was genuinely said
   *    right, so it counts as correct and is no longer outstanding —
   *    it must NEVER fall back to uncertain (the v1.16 defect: both
   *    states were funnelled into uncertainFlags, and only when a
   *    confirmed flag with the same id existed, which the SDK's
   *    final-state rule makes unreachable in the normal
   *    suspected -> resolved path, so corrections were lost).
   *  - `uncertain`: too unclear to judge — amber, never a definite
   *    error, never in the mistake log. It does not override a word
   *    the tracker locked and no flag ever confirmed unless the
   *    uncertain event is the final state of a flag we applied
   *    (confirmed/provisional with the same id) or the word was
   *    never observed: a suspected-then-uncertain blip on a cleanly
   *    locked word is checker noise, not evidence against the word.
   * `emitLive` false records state for buildResult() without
   * re-emitting (stop-time flush).
   */
  const applyCheckerEvent = (ev: CheckerEvent, emitLive = true) => {
    lastEventTimeMs = Math.max(lastEventTimeMs, ev.timeMs ?? 0);
    let suspectedTimeMs: number | null = null;
    if (ev.state !== 'suspected') {
      checkerFinalState.set(ev.id, ev.state);
      pendingSpans.replace(ev.id,[]);
      suspectedTimeMs = suspectedTimeById.get(ev.id) ?? null;
      suspectedTimeById.delete(ev.id);
      suspectedOmissionById.delete(ev.id);
      suspectEnds.delete(ev.id);
    }
    const key = wordKey(ev.location);
    const idx = orderedIndex.get(key);
    const beforeAnchor = idx !== undefined && anchorIndex !== null && idx < anchorIndex;
    const exact = precise && idx!==undefined && (ev.errorClass==='omitted_word'||ev.errorClass==='skipped_passage')
      ? omissionLength(orderedKeys,idx,ev.expected) : null;
    if(precise && (ev.state==='resolved'||ev.state==='uncertain')) boundaryReview.delete(ev.id);
    if (ev.state === 'suspected') {
      if(exact && idx!==undefined && idx>0 && exact===1 && !directLocks.has(key)){
        // Rapid re-anchor at a weak single-word start can put the boundary
        // one word off. Do not give the neighbour credit on this alone.
        const ahead=directLocks.get(orderedKeys[idx+1])?.[0];
        const prev=directLocks.get(orderedKeys[idx-1])?.at(-1);
        if(ahead && prev && ahead.confidence<ANCHOR_MIN_CONFIDENCE &&
            ahead.timeMs>prev.timeMs && ahead.timeMs-prev.timeMs<=1050 &&
            Math.abs(ahead.timeMs-ev.timeMs)<=160 && !liveGreenKeys.has(orderedKeys[idx-1])){
          boundaryReview.set(ev.id,[idx-1,idx]);
          pendingGreen.delete(orderedKeys[idx-1]);
        }
      }
      // The same ID may move or change from a suspected omission to
      // another error. Retire its previous range without clearing another ID.
      pendingSpans.replace(ev.id,idx!==undefined&&exact?orderedKeys.slice(idx,idx+exact):[key]);
      suspectEnds.delete(ev.id);
      suspectedOmissionById.delete(ev.id);
      if(precise&&idx!==undefined)passageCheck.observe(idx,ev.errorClass,ev.state,ev.confidence,ev.observed,exact,ev.timeMs);
      if (!suspectedTimeById.has(ev.id)) suspectedTimeById.set(ev.id, ev.timeMs);

      pendingGreen.delete(key);
      if (idx !== undefined
        && (ev.errorClass === 'omitted_word' || ev.errorClass === 'skipped_passage')) {
        // Suspected omission: pending greens the tracker claimed
        // between the suspected word and the frontier lock that
        // resumed tracking are deleted (stay blue), and the gate
        // holds every later pending green the suspicion covers
        // until this checker id finalises.
        suspectedOmissionById.set(ev.id, idx);
        if(precise) {
          const end=idx+(exact??1)-1;
          suspectEnds.set(ev.id,end);
          if(exact) resumeStarts.add(end+1);
          for(let d=idx;d<=end;d++){
            const k=orderedKeys[d];
            pendingGreen.delete(k);
            if(liveGreenKeys.delete(k) && emitLive){
              const [surah,ayah,word]=k.split(':').map(Number);
              emitWord({surah,ayah,word},'withdrawn');
            }
          }
        } else {
        const doomed = new Set(suspectedPendingDeletion(
          idx,
          [...pendingGreen.values()].map((pg) => pg.idx),
          directIndicesSet(),
        ));
        for (const [pk, pg] of [...pendingGreen]) {
          if (doomed.has(pg.idx)) pendingGreen.delete(pk);
        }
        }
      }
      // Not for display — except `due` omissions, shown provisionally
      // as a word still owed and taken down at their final state.
      if (ev.due && !beforeAnchor && idx !== undefined && !flagged.has(key)) {
        provisionalFlags.set(key, ev);
        if (emitLive) emitWord(ev.location, 'provisional', ev.confidence);
      }
      return;
    }
    if (ev.state === 'confirmed') {
      provisionalFlags.delete(key);
      // A confirmed skip the tracker demonstrably passed over stands
      // even before the anchor; every other pre-anchor confirmed flag
      // is weak-alignment evidence — uncertain, never definite.
      if (beforeAnchor && !preAnchorFlagStands(ev, idx)) {
        uncertainFlags.set(key, ev);
        flagged.delete(key);
        if (emitLive) emitWord(ev.location, 'uncertain', ev.confidence);
        return;
      }
      flagged.set(key, ev);
      uncertainFlags.delete(key);
      // v1.30 omission span per-word (only when engine supplies endLocation;
      // our SDK CheckerEvent has none, so this is guarded/no-op otherwise).
      const endLoc = (ev as unknown as {endLocation?: WordRef}).endLocation;
      // WS2 improved: expand omission to each missing word once,
      // bounded by the next direct lock (cursor gap), phonetic
      // plausibility checked in omissionSpanWords.
      const nextDirect = idx === undefined ? undefined
        : (() => {for(let j=idx+1;j<orderedKeys.length;j++)if(directLocks.has(orderedKeys[j]))return j;})();
      if (exact && idx!==undefined) {
        // A B A C heard as A C has two equivalent alignments. Never
        // accuse either occurrence of A unless later evidence resolves it.
        if(normalisedWords[idx] && normalisedWords[idx]===normalisedWords[idx+exact]
           && !(directLocks.has(key) && directLocks.has(orderedKeys[idx+exact]))) {
          ambiguousSkips.set(ev.id,[idx,idx+exact]);
        }
        exactOmissions.set(ev.id,exact);
        resumeStarts.add(idx+exact);
      }
      let spanKeys = exact && idx!==undefined ? orderedKeys.slice(idx,idx+exact)
        : (ev.errorClass==='omitted_word'||ev.errorClass==='skipped_passage')
        ? omissionSpanWords({
            orderedKeys, startKey: key,
            endKey: endLoc ? wordKey(endLoc) : null,
            nextDirectIndex: nextDirect,
            normLens: orderedKeys.map((k) => expectedByKey.get(k)!.refWord.normalised.length),
          })
        : [key];
      if(precise && exact && idx!==undefined && ev.confidence>=0.70 && idx>0 &&
          directLocks.has(orderedKeys[idx-1]) && idx+exact+1<orderedKeys.length &&
          !directLocks.has(orderedKeys[idx+exact]) && !captureLossKeys.has(orderedKeys[idx+exact]) &&
          !withdrawnKeys.has(orderedKeys[idx+exact]) && !unresolvedEcho.has(idx+exact) &&
          !aliasHorizons.has(idx+exact) && !uncertainFlags.has(orderedKeys[idx+exact]) &&
          !checkerUncertainKeys.has(orderedKeys[idx+exact]) && !flagged.has(orderedKeys[idx+exact]) &&
          (restarts.cleanRestart(idx+exact+1) || (exact===2 && restarts.startsWithCleanWord(idx+exact+1))) && !restarts.cleanRestart(idx+exact)){
        // A clean restart after an adjacent unobserved token, bounded by
        // the checker and uninterrupted audio. Never extend an open tail.
        if(exact===1 && !directLocks.has(key) && !aliasHorizons.has(idx)){
          spanKeys.push(orderedKeys[idx+exact]);
          exactOmissions.set(ev.id,exact+1);
        } else if(exact===2 &&
          (directLocks.get(key)?.[0]?.confidence??0)>=ANCHOR_MIN_CONFIDENCE &&
          (normalisedWords[idx]===normalisedWords[idx+exact] || (normalisedWords[idx].length>=4 && normalisedWords[idx+exact]==="و"+normalisedWords[idx]))){
          // A B A C with evidence at first A and a clean restart at C.
          spanKeys=orderedKeys.slice(idx+1,idx+exact+1);
          flagged.delete(key); ambiguousSkips.delete(ev.id);
          resumeConfirmed.add(idx);
          if(emitLive)addPendingGreen(key,idx,directLocks.get(key)![0].confidence,directLocks.get(key)![0].timeMs,'direct');
        }
      }
      for (const sk of spanKeys) {
        liveGreenKeys.delete(sk);
        pendingGreen.delete(sk);
        if (sk!==key) { flagged.set(sk, ev); uncertainFlags.delete(sk); }
        if (emitLive) {
          const [ss,aa,ww]=sk.split(':').map(Number);
          emitWord({surah:ss,ayah:aa,word:ww},
            protectedBoundary(orderedIndex.get(sk)!) || ambiguousSkips.get(ev.id)?.includes(orderedIndex.get(sk)!) ? 'uncertain' :
              ev.errorClass === 'wrong_word' ? 'wrong' : ev.errorClass === 'added_word' ? 'extra' : 'missed',
            ev.confidence, spanKeys.length>1?ev.id:undefined);
        }
      }
      return;
    }
    if (ev.state === 'resolved') {
      // Self-correction / recovered skip: genuinely correct now.
      const wasProvisional = provisionalFlags.get(key)?.id === ev.id;
      provisionalFlags.delete(key);
      // Only the SAME checker id can retire a confirmed/uncertain
      // flag; a different id is a different occurrence (a repeat),
      // whose confirmed flag still stands.
      if(precise){
        for(const [k,event] of flagged) if(event.id===ev.id && k!==key){
          flagged.delete(k);
          if(emitLive){const [surah,ayah,word]=k.split(':').map(Number);emitWord({surah,ayah,word},'withdrawn');}
        }
        exactOmissions.delete(ev.id); ambiguousSkips.delete(ev.id);
      }
      if (flagged.get(key)?.id === ev.id) flagged.delete(key);
      if (uncertainFlags.get(key)?.id === ev.id) uncertainFlags.delete(key);
      // Before the anchor and never observed: the word was not
      // attempted in this take — a resolution there proves nothing
      // about this take and must not credit it.
      if (beforeAnchor && !observed.has(key)) return;
      {
        // v1.35: resolved alone never credits. Credit needs a
        // locked observation of this word (already seen, or
        // arriving later — see position handler); for an omission
        // resolution that lock must postdate the suspicion, never
        // be the disputed pre-suspicion lock itself
        // (resolvedCreditLock — jump2 6:18:1 live false green).
        const locks = directLocks.get(key) ?? [];
        const credited = resolvedCreditLock({
          errorClass: ev.errorClass,
          suspectedTimeMs,
          resolvedTimeMs: ev.timeMs,
          directLockTimesMs: locks.map((l) => l.timeMs),
        });
        if (!credited) {
          resolvedPending.set(key, { ev, suspectedTimeMs });
          const strong = locks.filter(
            (l) => l.confidence >= ANCHOR_MIN_CONFIDENCE,
          );
          if (strong.length && idx !== undefined) {
            // Checker noise on a directly locked word (or the
            // disputed false lock): no resolved credit and no
            // uncertain demotion — the direct lock greens live
            // only through the pending gate (support/frontier/
            // alias/re-suspicion), which the suspected handler
            // had cleared. A later lock can still credit the
            // resolution via resolvedPending above.
            if (emitLive && !flagged.has(key) && !uncertainFlags.has(key)
              && !suspectedKeys.has(key)) {
              addPendingGreen(
                key, idx,
                Math.max(...strong.map((l) => l.confidence)),
                Math.min(...strong.map((l) => l.timeMs)),
                'direct',
              );
            }
          } else {
            uncertainFlags.set(key, ev);
          }
          if (emitLive && !flagged.has(key)) {
            if (liveGreenKeys.has(key)) {
              // Already green; a due provisional may have
              // overridden the light — restore it (deduped if not).
              emitWord(ev.location,
                selfCorrected.has(key) ? 'self-corrected' : 'correct',
                ev.confidence);
            } else {
              emitWord(ev.location, 'tracking', ev.confidence);
            }
          }
          return;
        }
        resolvedCredited.add(key);
      }
      selfCorrected.set(key, ev);
      // The correction is itself evidence the word was recited.
      if (!observed.has(key)) {
        observed.set(key, { confidence: ev.confidence, timeMs: ev.timeMs, state: 'locked' });
        orderOfKey.set(key, order++);
      }
      if (emitLive && !flagged.has(key)) {
        // Live green only through the pending gate, like every
        // other word: checker resolutions flip-flop (suspected ->
        // resolved -> re-suspected 40 ms later in the jump2
        // trace), so an instant self-corrected light can green a
        // jumped-over word. Evidence time is the suspicion: the
        // checker has already spoken, and support/frontier/alias/
        // re-suspicion gates still decide at flush. Final
        // classification credits the correction regardless.
        if (liveGreenKeys.has(key)) {
          emitWord(ev.location, 'self-corrected', ev.confidence);
        } else if (idx !== undefined) {
          addPendingGreen(
            key, idx, ev.confidence,
            suspectedTimeMs ?? ev.timeMs, 'direct',
          );
          emitWord(ev.location, 'tracking', ev.confidence);
        }
      } else if (emitLive && wasProvisional) {
        // Provisional taken down, confirmed flag (other occurrence)
        // still stands — re-emit it so the live light stays honest.
        const flag = flagged.get(key)!;
        lastEmittedStatus.delete(key);
        emitWord(
          ev.location,
          flag.errorClass === 'wrong_word' ? 'wrong' : flag.errorClass === 'added_word' ? 'extra' : 'missed',
          flag.confidence,
        );
      }
      return;
    }
    if (ev.state === 'uncertain') {
      checkerUncertainKeys.add(key);
      const wasProvisional = provisionalFlags.get(key)?.id === ev.id;
      provisionalFlags.delete(key);
      if (flagged.get(key)?.id === ev.id) {
        // A flag we applied as definite, now doubted: uncertain.
        flagged.delete(key);
        uncertainFlags.set(key, ev);
        if (emitLive) emitWord(ev.location, 'uncertain', ev.confidence);
        return;
      }
      if (selfCorrected.has(key) || flagged.has(key)) return;
      if (wasProvisional || !observed.has(key)) {
        // A due omission that ends unclear, or a word never observed:
        // honestly uncertain (amber), never a definite mistake.
        if (!beforeAnchor) {
          uncertainFlags.set(key, ev);
          if (emitLive) emitWord(ev.location, 'uncertain', ev.confidence);
        }
      }
      // Observed + locked with no applied flag: checker noise on a
      // clean word — the green stands, final stays correct.
    }
  };

  /** Flush buffered checker events now the anchor is known. */
  const flushPendingCheckerEvents = (emitLive = true) => {
    if (anchorIndex === null) return;
    const pending = pendingCheckerEvents.splice(0);
    for (const ev of pending) applyCheckerEvent(ev, emitLive);
  };

  /**
   * Land the anchor (3-run, provisional span, or stop fallback
   * shapes share this): release buffered checker events first —
   * suspected omissions delete/hold pending greens — then queue
   * already-directly-locked words and attempt the live flush.
   * Span-clean pending words queued earlier flush under the same
   * gate; nothing greens on anchor landing alone.
   */
  const landAnchor = (index: number, nowMs: number) => {
    if (anchorIndex !== null) return;
    anchorIndex = index;
    console.log('[tilawa] anchor:', {
      wallMs: Math.round(performance.now()),
      anchorIndex,
      anchorKey: orderedKeys[anchorIndex],
      floorIndex: anchorFloorIndex,
      firstLockedIndex,
      firstObservedIndex,
      firstLockSpan:
        firstLockSpan !== null
          ? `${orderedKeys[firstLockSpan.startIndex]}..${orderedKeys[firstLockSpan.endIndex]}`
          : null,
      firstLockSpanDirty:
        firstLockSpanDirty !== null
          ? `${orderedKeys[firstLockSpanDirty.startIndex]}..${orderedKeys[firstLockSpanDirty.endIndex]}`
          : null,
      headCertified,
      headCertifiedRange:
        headCertifiedRange !== null
          ? `${orderedKeys[headCertifiedRange.startIndex]}..${orderedKeys[headCertifiedRange.endIndex]}`
          : null,
      acquisitionGap:
        acquisitionGap !== null
          ? `${orderedKeys[acquisitionGap.startIndex]}..${orderedKeys[acquisitionGap.endIndex]}`
          : null,
    });
    flushPendingCheckerEvents();
    for (const [k, locks] of directLocks) {
      const ki = orderedIndex.get(k);
      if (ki === undefined || ki < anchorIndex) continue;
      const strong = locks.filter((l) => l.confidence >= ANCHOR_MIN_CONFIDENCE);
      if (!strong.length) continue;
      if (flagged.has(k) || uncertainFlags.has(k)) continue;
      addPendingGreen(
        k, ki,
        Math.max(...strong.map((l) => l.confidence)),
        Math.min(...strong.map((l) => l.timeMs)),
        'direct',
      );
    }
    flushPendingGreen(directFrontierIdx, nowMs);
  };

  /* Head certification v2 (muqattaat): evaluated at the first
   * lock, on later locks (the confirming direct lock may arrive
   * after the first), and at stop. Two legs, either credits:
   *  (i) relaxed ambiguous cover (headCertV2Decision) — the
   *      relaxed cover is computed once, pre-lock ambiguous
   *      evidence is frozen after the first lock;
   *  (ii) first-lock-span start (headCertFirstLockSpanDecision,
   *      round 2) — measured lite: clean muqattaat starts emit
   *      zero ambiguous events, but the first lock's span starts
   *      exactly at the head word; skip-head / basmala-then-skip /
   *      wrong-muqattaat controls start the span at :2:1.
   * No leg firing = no credit. Every evaluation records its
   * reason in headCertDiag for the stop-time diagnostics log, so
   * a harness run proves which gate fired or refused. */
  let headCertV2Cover: ReturnType<typeof ambiguousPrefixCover> | undefined;
  const tryHeadCertV2 = (confidence: number, timeMs: number, emitLive = true): boolean => {
    if (headCertified) return false;
    if (headCertV2Cover === undefined) {
      headCertV2Cover = ambiguousPrefixCover(
        SHORT_AYAH_AMBIGUOUS_MAX_PER, SHORT_AYAH_AMBIGUOUS_MAX_COST, 1, 1,
      );
    }
    const cover = headCertV2Cover;
    const headAyahEndIndex = orderedIndex.get(
      ayahLastWord.get(ayahKeyByIndex[anchorFloorIndex]) ?? '',
    ) ?? anchorFloorIndex;
    // Buffered checker events judged by final state per id: a
    // suspected-then-resolved blip on the head is clean; a
    // confirmed/uncertain/unresolved one is not.
    const checkerCleanRange = (startIdx: number, endIdx: number): boolean => {
      const pendingFinalState = new Map<string, string>();
      for (const ev of pendingCheckerEvents) pendingFinalState.set(ev.id, ev.state);
      return orderedKeys.slice(startIdx, endIdx + 1).every((k) => !flagged.has(k)
        && !uncertainFlags.has(k) && !suspectedKeys.has(k))
        && !pendingCheckerEvents.some((ev) => {
          const ki = orderedIndex.get(wordKey(ev.location));
          return ki !== undefined
            && ki >= startIdx && ki <= endIdx
            && pendingFinalState.get(ev.id) !== 'resolved';
        });
    };
    const directIndices = directIndicesSet();
    const coverDecision = headCertV2Decision({
      cover, floorIndex: anchorFloorIndex,
      spanStartIndex: firstLockSpanStartIndex,
      checkerClean: cover !== null
        && checkerCleanRange(cover.startIndex, cover.endIndex),
      directIndices, headAyahEndIndex,
    });
    const spanDecision = coverDecision.credit
      ? null
      : headCertFirstLockSpanDecision({
        floorIndex: anchorFloorIndex, headAyahEndIndex,
        spanStartIndex: firstLockSpanStartIndex,
        spanEndIndex: firstLockSpanEndIndex,
        spanPer: firstLockSpanPer, spanCost: firstLockSpanCost,
        checkerClean: checkerCleanRange(anchorFloorIndex, anchorFloorIndex),
        directIndices,
      });
    const decision = coverDecision.credit ? coverDecision : spanDecision!;
    headCertDiag = {
      cover: cover === null ? null
        : `${orderedKeys[cover.startIndex]}..${orderedKeys[cover.endIndex]}`,
      coverEvents: cover?.events ?? 0,
      coverReason: coverDecision.reason,
      span: firstLockSpanStartIndex !== null && firstLockSpanEndIndex !== null
        ? `${orderedKeys[firstLockSpanStartIndex]}..${orderedKeys[firstLockSpanEndIndex]}`
        : null,
      spanPer: firstLockSpanPer,
      spanCost: firstLockSpanCost,
      spanReason: spanDecision?.reason ?? null,
      credited: decision.credit
        ? `${orderedKeys[anchorFloorIndex]}..${orderedKeys[decision.creditEndIndex]}`
        : null,
      reason: decision.reason,
    };
    if (!decision.credit) return false;
    headCertified = true;
    headCertifiedRange = {
      startIndex: anchorFloorIndex, endIndex: decision.creditEndIndex,
    };
    if (firstLockSpanStartIndex !== null
      && firstLockSpanStartIndex > decision.creditEndIndex + 1
      && acquisitionGap === null) {
      acquisitionGap = {
        startIndex: decision.creditEndIndex + 1,
        endIndex: firstLockSpanStartIndex - 1,
      };
    }
    if (anchorIndex !== null && anchorIndex > anchorFloorIndex) {
      anchorIndex = anchorFloorIndex;
    }
    console.log('[tilawa] head-cert-v2:', JSON.stringify(headCertDiag));
    markRangeObserved(
      anchorFloorIndex, decision.creditEndIndex,
      Math.max(confidence, ANCHOR_MIN_CONFIDENCE), timeMs,
      coverDecision.credit ? cover?.maxPer : (firstLockSpanPer ?? undefined),
      { forceClean: true, emitLive },
    );
    return true;
  };

  session.subscribe((event: EngineEvent) => {
    if (event.type === 'position') {
      const ev = event as PositionEvent;
      positionEvents++;
      lastEventTimeMs = Math.max(lastEventTimeMs, ev.timeMs ?? 0);
      // Tracker lag (mic perfection, 2026-11-27): how far behind real
      // time the tracker is running. The session clock counts audio
      // delivered, including any tap buffer fed before listen(), so
      // the buffer's length is added back to the wall clock.
      if (listenStartWallMs !== null) {
        const lag = Math.round(performance.now() - listenStartWallMs + preListenAudioMsRef - ev.timeMs);
        if (firstLockLagMs === null && ev.state === 'locked') firstLockLagMs = lag;
        if (ev.state === 'locked') { lagSamples.push(Math.max(0, lag)); if (lagSamples.length > 512) lagSamples.shift(); }
        lastLagMs = lag;
        if (lag > maxLagMs) maxLagMs = lag;
      }
      if (!firstPositionLogged) {
        firstPositionLogged = true;
        firstPositionWallMs = Math.round(performance.now());
        console.log('[tilawa] first-position:', JSON.stringify({
          wallMs: firstPositionWallMs, timeMs: ev.timeMs, state: ev.state,
        }));
      }
      // MISFIT HOLD (Job 0/Job 2): the tracker re-emits the OLD
      // locked anchor with hold === 'start' while it re-acquires —
      // state stays 'locked', so without this the take looks alive
      // while frozen. Surface it as a 'holding' tracker state AND
      // via onTrackerHold, and log the transition with timeMs.
      // `relocated` (a slot-differing span resolved to the other
      // copy) is logged too — it used to be discarded at this
      // boundary like `hold` was.
      if (ev.hold === 'start' && !holding) {
        holding = true;
        holdStartTimeMs = ev.timeMs;
        console.log('[tilawa] tracker-hold-start:', JSON.stringify({ wallMs: Math.round(performance.now()), timeMs: ev.timeMs, key: ev.observed[0] ? wordKey(ev.observed[0].word) : null }));
        opts.onTrackerHold?.(true, ev.timeMs);
        opts.onTrackerState?.('holding');
      } else if (ev.hold !== 'start' && holding) {
        holding = false;
        console.log('[tilawa] tracker-hold-end:', JSON.stringify({ wallMs: Math.round(performance.now()), timeMs: ev.timeMs, heldMs: holdStartTimeMs !== null ? ev.timeMs - holdStartTimeMs : null }));
        opts.onTrackerHold?.(false, ev.timeMs);
        holdStartTimeMs = null;
        // The hold is over: report the tracker's real state again.
        if (ev.state !== trackerState) {
          trackerState = ev.state;
          opts.onTrackerState?.(ev.state);
        }
      }
      // WITHDRAWN (v1.17): the tracker took back words it had shown
      // (the take's start moved to the ayah actually recited). Those
      // words were said as another place — un-observe them so the
      // final result cannot credit them, and tell the UI to un-light
      // them live. A later locked event covering one re-observes it
      // through the normal path below.
      if (ev.withdrawn && ev.withdrawn.length > 0) {
        for (const ref of ev.withdrawn) {
          const wk = wordKey(ref);
          if (!orderedIndex.has(wk)) continue;
          withdrawnKeys.add(wk);
          sequence?.reset();

          resumeConfirmed.delete(orderedIndex.get(wk)!);
          directLocks.delete(wk);
          strongIndices.delete(orderedIndex.get(wk)!);
          restarts.reset();
          resumeConfirmed.clear();
          pendingGreen.delete(wk);
          liveGreenKeys.delete(wk);
          spanEvidence.delete(wk);
          resolvedCredited.delete(wk);
          const wasObserved = observed.delete(wk);
          if (wasObserved || lastEmittedStatus.get(wk) === 'correct' || lastEmittedStatus.get(wk) === 'self-corrected') {
            emitWord(ref, 'withdrawn', undefined);
          }
        }
        directFrontierIdx = Math.max(-1, ...directIndicesSet());
        console.log('[tilawa] tracker-withdrawn:', JSON.stringify({ wallMs: Math.round(performance.now()), timeMs: ev.timeMs, keys: ev.withdrawn.map(wordKey) }));
      }
      if (ev.relocated) {
        console.log('[tilawa] tracker-relocated:', JSON.stringify({ wallMs: Math.round(performance.now()), timeMs: ev.timeMs, from: wordKey(ev.relocated.from), to: wordKey(ev.relocated.to) }));
      }
      if (ev.state === 'lost' && trackerState !== 'lost') {
        console.log('[tilawa] tracker-lost:', JSON.stringify({ wallMs: Math.round(performance.now()), timeMs: ev.timeMs }));
      }
      if (!holding && ev.state !== trackerState) {
        trackerState = ev.state;
        opts.onTrackerState?.(ev.state);
      }
      if (ev.state === 'locked') {
        lastLockedWallMs = Math.round(performance.now());
      }
      const best = ev.observed[0];
      if (!best) return;
      const key = wordKey(best.word);
      const idx = orderedIndex.get(key);
      if (sequence && ev.state==='locked' && idx!==undefined) {
        if(!Number.isFinite(ev.timeMs)||sequence.isStale(ev.timeMs))return;
        if (!sequence.accept(idx,ev.timeMs)) {
          if(!directLocks.has(key)) unresolvedEcho.add(idx);
          return;
        }
        unresolvedEcho.delete(idx);
      }
      // AMBIGUOUS EVIDENCE (mic perfection, 2026-11-27 — generalises
      // the old basmala-only list): before the first lock, an
      // `ambiguous` observation's committed span is the only witness
      // for words the tracker's phrase cutter drops before any lock
      // can commit (the 1:1 basmala) and for words on a take that
      // never locks at all (a single short ayah). Recorded here,
      // judged only as a run at the first lock / at stop (see
      // ambiguousPrefixCover); a single stray guess proves nothing.
      // H2 still stands everywhere else: ambiguous observations
      // never enter `observed` directly.
      if (!everLocked && ev.state === 'ambiguous' && best.span) {
        const spanStartIdx = orderedIndex.get(wordKey(best.span.start));
        const spanEndIdx = orderedIndex.get(wordKey(best.span.end));
        if (spanStartIdx !== undefined && spanEndIdx !== undefined && preLockAmbiguous.length < 500) {
          preLockAmbiguous.push({ spanStartIdx, spanEndIdx, confidence: best.confidence, per: best.per, cost: best.cost });
        }
      }

      if(orderedKeys[0]==='68:1:1')opening150.observe(ev,best,emitWord);
      // v1.30 blue tracking pending: sub-anchor/ambiguous evidence shows
      // blue only. It never enters observed, never counts correct/mastery,
      // and green still requires locked >=0.5 (below).
      if (idx !== undefined && shouldShowTracking({state: ev.state, confidence: best.confidence, observed: observed.has(key), flagged: flagged.has(key), uncertain: uncertainFlags.has(key), idx, floorIdx: anchorFloorIndex, anchorIdx: anchorIndex})) {
        emitWord(best.word, 'tracking', best.confidence);
      } else if (
        idx !== undefined && ev.state === 'locked' &&
        anchorIndex === null && idx >= anchorFloorIndex &&
        !flagged.has(key) && !uncertainFlags.has(key)
      ) {
        // Direct lock before the anchor lands: blue, not green.
        emitWord(best.word, 'tracking', best.confidence);
      }
      // Feed the start anchor: locked observations only — an `ambiguous`
      // observation never starts or breaks the run (see
      // lib/recitation-anchor.ts). The moment the anchor is known,
      // release the buffered checker events (flags at/after it only).
      // The anchor index is logged: without it, no phone test can
      // prove whether the anchor landed on his start word or on the
      // passage head (H1 — the first anchor fix was unverifiable).
      if (idx !== undefined) anchorTracker.observe(idx, ev.state, best.confidence, ev.timeMs);
      if (anchorIndex === null && anchorTracker.anchor !== null) {
        // The anchor is where the recitation began: the certified
        // head's start when the pre-lock ambiguous run proves the
        // take started there (the basmala case, generalised), the
        // first lock's clean span start (the match's own start —
        // always at/before the run's first end-word), else the run's
        // start as before.
        landAnchor(
          headCertified && headCertifiedRange !== null
            ? headCertifiedRange.startIndex
            : firstLockSpan !== null
              ? Math.max(firstLockSpan.startIndex, anchorFloorIndex)
              : anchorTracker.anchor,
          ev.timeMs,
        );
      }
      if (ev.state === 'locked') {
        // ON-PASSAGE locks only (2026-12-01): a wrong-passage lock
        // during acquisition (idx undefined — the word is not in the
        // declared passage) must not disable the short-ayah fallback.
        if (idx !== undefined) everLocked = true;
        // Job 2: the re-anchor trigger's "last locked ayah" signal.
        if (idx !== undefined) opts.onLockedPosition?.(key, ev.timeMs);
        if (!firstLockLogged) {
          firstLockLogged = true;
          firstLockWallMs = Math.round(performance.now());
          // Job 3: first-lock detail for the result + Diagnostics.
          firstLockDetail = {
            timeMs: ev.timeMs,
            wallMs: firstLockWallMs,
            spanPer: best.per ?? null,
            spanConf: best.confidence ?? null,
            span: best.span ? `${wordKey(best.span.start)}..${wordKey(best.span.end)}` : null,
            wordsBefore: idx ?? null,
          };
          // `span` is the tracker's committed match ("words covered by
          // the evidence so far") — the acquisition context the lock
          // consumed; `prefix: 'basmala'` certifies a leading basmala
          // was heard before the span. Logged so first-word capture
          // can be measured, not assumed.
          console.log('[tilawa] first-lock:', JSON.stringify({
            wallMs: Math.round(performance.now()),
            timeMs: ev.timeMs,
            key,
            spanStart: best.span ? wordKey(best.span.start) : null,
            spanEnd: best.span ? wordKey(best.span.end) : null,
            prefix: best.prefix ?? null,
            confidence: best.confidence,
            per: best.per,
            cost: best.cost,
          }));
          // FIRST-LOCK SPAN (mic first-word fix, 2026-11-27): the
          // lock's committed match covers the acquisition audio — the
          // words the tracker consumed as context before it could
          // lock. When the alignment is clean (confidence + per gates
          // — a span covering a skipped word runs per 0.207, conf
          // 0.155), those words WERE recited: mark them observed and
          // remember the span start for the anchor. A dirty span is
          // not trusted at all — but its start is still recorded
          // (the acquisition gap) and its range is remembered (the
          // checker may still name a skip inside it). Only the first
          // lock ever does this.
          const spanStartIdx = orderedIndex.get(wordKey(best.span.start));
          const spanEndIdx = orderedIndex.get(wordKey(best.span.end));
          const spanClean =
            best.confidence >= ANCHOR_MIN_CONFIDENCE && best.per <= FIRST_LOCK_SPAN_MAX_PER;
          if (spanStartIdx !== undefined && spanEndIdx !== undefined) {
            firstLockSpanStartIndex = spanStartIdx;
            firstLockSpanEndIndex = spanEndIdx;
            firstLockSpanPer = best.per ?? null;
            firstLockSpanCost = best.cost ?? null;
            if (spanClean) {
              const start = Math.max(spanStartIdx, anchorFloorIndex);
              if (start <= spanEndIdx) {
                firstLockSpan = { startIndex: start, endIndex: spanEndIdx };
                markRangeObserved(start, spanEndIdx, best.confidence, ev.timeMs, best.per);
              }
            } else {
              firstLockSpanDirty = { startIndex: spanStartIdx, endIndex: spanEndIdx };
            }
          }
          // HEAD CERTIFICATION (2026-11-27 — generalises the basmala
          // rule to any passage head): the pre-lock ambiguous run is
          // the only witness for head words the tracker's phrase
          // cutter drops before any lock can commit (the 1:1 basmala:
          // spans growing 1:1:1..2, ..3, ..4 at per 0, cost 0 on the
          // TOP take). The lock itself can never certify those words
          // and the checker never flags a skipped 1:1 — so the run is
          // required to be a RUN (>= 2 events, per <= 0.05, cost <=
          // 0.01) covering the head contiguously from the floor (see
          // ambiguousPrefixCover). The controls prove the
          // discriminator: skipping 1:1 (recite 1:2-7, or start at
          // 1:3) produces NO 1:1 ambiguous event at all. Unlike the
          // old rule, the lock's span need not start immediately
          // after the head: when an ayah is skipped between the head
          // and the lock (skip 1:2: the lock's span starts at 1:3:1),
          // the words in between are the acquisition gap — graced,
          // never missed unless the checker confirms them.
          const cover = ambiguousPrefixCover();
          if (cover !== null && cover.startIndex === anchorFloorIndex) {
            headCertified = true;
            headCertifiedRange = cover;
            markRangeObserved(cover.startIndex, cover.endIndex, best.confidence, ev.timeMs, cover.maxPer);
            if (firstLockSpanStartIndex !== null && firstLockSpanStartIndex > cover.endIndex + 1) {
              acquisitionGap = { startIndex: cover.endIndex + 1, endIndex: firstLockSpanStartIndex - 1 };
            }
          } else {
            // Head-certification v2 (muqattaat): relaxed/single-
            // event cover, every other gate strict. The direct
            // lock it needs may not be recorded yet — later locks
            // and stop re-evaluate.
            tryHeadCertV2(best.confidence, ev.timeMs);
          }
          // Provisional anchor (span-live): explicit start + clean
          // first-lock span starting exactly at the scoring floor
          // anchors now, instead of waiting for 3 direct locks a
          // short ayah may never produce. Green still needs the
          // full pending gate.
          const provisional = provisionalAnchorIndex({
            explicitStart, scoringFloorIndex,
            spanStartIndex: spanStartIdx ?? null,
            spanPer: best.per,
            spanWords: spanStartIdx !== undefined && spanEndIdx !== undefined
              ? spanEndIdx - spanStartIdx + 1 : 0,
            spanConfidence: best.confidence,
          });
          if (provisional !== null) landAnchor(provisional, ev.timeMs);
        }
        // H1/H3: the stop-time fallback anchor is the first lock at or
        // after the floor — a lock onto the passage head never counts.
        if (firstLockedIndex === null && idx !== undefined && idx >= anchorFloorIndex) {
          firstLockedIndex = idx;
        }
      }
      if (firstObservedIndex === null && idx !== undefined) firstObservedIndex = idx;
      // H2: only a LOCKED observation counts as reached. An `ambiguous`
      // guess is recorded nowhere here — it cannot advance the reached
      // frontier or turn an unobserved word into a definite result
      // (Phase 1: no unconfirmed inference ever makes a word `missed`).
      if (ev.state === 'locked' && idx !== undefined) {
        if (lastLockedIndex >= 0 && Math.abs(idx - lastLockedIndex) > 3) {
          // WS3 multi-hypothesis recovery: locked != correct; the
          // explanation must win by margin or words stay uncertain
          // via classification (gap rules), never auto-green.
          const hyps = rankRecoveryHypotheses({
            lastDirectIndex: lastLockedIndex, candidateIndex: idx,
            candidateConfidence: best.confidence,
            checkerOmissionBetween: [...flagged.keys()].some((k) => {
              const fi = orderedIndex.get(k) ?? -1;
              return fi > Math.min(lastLockedIndex, idx) && fi < Math.max(lastLockedIndex, idx);
            }),
            gapMs: ev.timeMs,
          });
          console.log('[tilawa] recovery:', JSON.stringify({
            from: orderedKeys[lastLockedIndex], to: key,
            winner: recoveryWinner(hyps)?.kind ?? 'none',
            hyps: hyps.map((h) => `${h.kind}:${h.score.toFixed(2)}`),
          }));
        }
        if (idx < lastLockedIndex) repeatCount++;
        if (idx > lastLockedIndex) lastLockedIndex = idx;
      }
      if (ev.state === 'locked' && idx !== undefined) {
        // v1.35 evidence ledger: a lock ON this exact word.
        const locks = directLocks.get(key) ?? [];
        locks.push({ confidence: best.confidence, timeMs: ev.timeMs });
        directLocks.set(key, locks);
        if(best.confidence>=ANCHOR_MIN_CONFIDENCE)strongIndices.add(idx);
        if(precise && best.span && best.per!==undefined){
          const start=orderedIndex.get(wordKey(best.span.start));
          const end=orderedIndex.get(wordKey(best.span.end));
          if(start!==undefined && end===idx && start<=idx && idx-start<=7){
            restarts.push({start,end:idx,per:best.per,confidence:best.confidence,ms:ev.timeMs});
            if((resumeStarts.has(start)||resumeStarts.has(start-1)) && restarts.anchored(start,idx)){
              // Consecutive expanding spans with a shared post-gap start.
              // Require an observed lock for every interior word.
              for(let j=start;j<=idx;j++){
                const k=orderedKeys[j];
                if((j>start&&!directLocks.has(k))||flagged.has(k)||uncertainFlags.has(k)||
                  suspectedKeys.has(k)||withdrawnKeys.has(k)||unresolvedEcho.has(j)||
                  captureLossKeys.has(k)||checkerUncertainKeys.has(k)||aliasHorizons.has(j)||protectedBoundary(j))continue;
                resumeConfirmed.add(j);
                if(!liveGreenKeys.has(k))addPendingGreen(k,j,best.confidence,observed.get(k)?.timeMs??observed.get(orderedKeys[j+1])?.timeMs??ev.timeMs,'span-clean');
              }
            }
          }
        }
        if(precise && best.span && best.per!==undefined && best.per<=0.06 && best.confidence>=0.5){
          const start=orderedIndex.get(wordKey(best.span.start));
          if(start!==undefined && start<idx && idx-start<=5 && resumeStarts.has(start)){
            // A clean phrase anchored at the resumed word can include an
            // initial word the tracker never emitted as a standalone event.
            for(let j=start;j<idx;j++) {
              const k=orderedKeys[j];
              if(flagged.has(k)||uncertainFlags.has(k)||suspectedKeys.has(k)||withdrawnKeys.has(k)||unresolvedEcho.has(j)||captureLossKeys.has(k)) continue;
              if(j!==start && !directLocks.has(k))continue;
              if(j===start && idx===j+1 && best.per!==0)continue;
              resumeConfirmed.add(j);
              if(!liveGreenKeys.has(k)) addPendingGreen(k,j,best.confidence,ev.timeMs,'span-clean');
            }
          }
        }
        if (best.confidence >= ANCHOR_MIN_CONFIDENCE && idx > directFrontierIdx) {
          directFrontierIdx = idx;
        }
        // Head-cert v2 may only become provable once this direct
        // lock (within 2 after the cover) is recorded.
        if (!headCertified && firstLockSpanStartIndex !== null) {
          tryHeadCertV2(best.confidence, ev.timeMs);
        }
        // A pending checker resolution credits now that the word
        // itself has been locked on (improved rule; an omission
        // resolution still needs the lock to postdate its
        // suspicion — resolvedCreditLock).
        const pending = resolvedPending.get(key);
        if (pending && resolvedCreditLock({
          errorClass: pending.ev.errorClass,
          suspectedTimeMs: pending.suspectedTimeMs,
          resolvedTimeMs: pending.ev.timeMs,
          directLockTimesMs: [ev.timeMs],
        })) {
          resolvedPending.delete(key);
          resolvedCredited.add(key);
          selfCorrected.set(key, pending.ev);
          if (uncertainFlags.get(key)?.id === pending.ev.id) uncertainFlags.delete(key);
          // Seed the pending green at the suspicion time (the
          // checker already spoke); the gate's support/frontier/
          // alias/re-suspicion legs still decide the live light.
          if (idx !== undefined && !flagged.has(key)
            && !uncertainFlags.has(key) && !suspectedKeys.has(key)) {
            addPendingGreen(
              key, idx, best.confidence,
              pending.suspectedTimeMs ?? pending.ev.timeMs, 'direct',
            );
          }
        }
      }
      if (ev.state === 'locked' && (!observed.has(key) || observed.get(key)?.state === 'span')) {
        withdrawnKeys.delete(key);
        if (!observed.has(key)) orderOfKey.set(key, order++);
        observed.set(key, { confidence: best.confidence, timeMs: ev.timeMs, state: ev.state });
      }
      // A word the tracker is locked on, with no checker flag, is correct
      // so far. Live highlight only; the final result is decided at stop().
      // Once the anchor is known, a locked word BEFORE it is never lit:
      // the reciter never attempted it. H4 (2026-11-27): before the
      // anchor is known, a lock alone is NOT enough to light a word —
      // during acquisition the tracker emits wrong positions, and the
      // old comment claiming a pre-anchor lock "cannot be one of the
      // un-recited head words" did not follow. A word lights live only
      // when the tracker is at least half-sure of it (confidence >=
      // 0.5; measured genuine locks run 0.68–1.00 on clean audio) AND
      // it sits at or after the start floor — a head word can never
      // light, with or without an anchor yet.
      if (
        !flagged.has(key) &&
        // Phase 1: an uncertain word (checker flagged, then doubted)
        // never re-lights green on a later lock — the final result
        // keeps it uncertain, so the live lights must agree.
        !uncertainFlags.has(key) &&
        ev.state === 'locked' &&
        best.confidence >= ANCHOR_MIN_CONFIDENCE &&
        (idx === undefined || idx >= anchorFloorIndex) &&
        // v1.35 improved: live green only after the anchor has
        // landed AND this word is directly locked at/after it.
        // Before that, evidence shows as blue tracking (above).
        (anchorIndex !== null && idx !== undefined && idx >= anchorIndex)
      ) {
        // A locked word is no longer merely "still owed".
        provisionalFlags.delete(key);
        // Self-corrected words take the same pending gate as
        // direct locks — no instant-green bypass (a flip-flopping
        // resolution on a jumped-over word lit live green that
        // way). flushPendingGreen labels the flush
        // 'self-corrected' when selfCorrected has the word. A
        // word already live green is never downgraded to blue.
        if (liveGreenKeys.has(key)) {
          emitWord(best.word,
            selfCorrected.has(key) ? 'self-corrected' : 'correct',
            best.confidence);
        } else {
          addPendingGreen(key, idx, best.confidence, ev.timeMs, 'direct');
          emitWord(best.word, 'tracking', best.confidence);
        }
      }
      if(precise && idx!==undefined && ev.state==='locked' && anchorIndex!==null && idx>=anchorIndex) {
        // Immediately follow the actual position in blue. Promote a weak
        // lock only after its ordered neighbours support it, never from
        // distance travelled or silence alone.
        if(best.confidence>=0.18 && best.confidence<ANCHOR_MIN_CONFIDENCE
           && !flagged.has(key) && !uncertainFlags.has(key) && !suspectedKeys.has(key) && !liveGreenKeys.has(key))
          emitWord(best.word,'tracking',best.confidence);
        if(best.confidence>=ANCHOR_MIN_CONFIDENCE){
          for(let j=Math.max(anchorIndex,idx-4);j<idx;j++){
            const k=orderedKeys[j], obs=observed.get(k);
            if(!obs || obs.state!=='locked' || obs.confidence<0.25 || obs.confidence>=ANCHOR_MIN_CONFIDENCE
              || liveGreenKeys.has(k)||flagged.has(k)||uncertainFlags.has(k)||suspectedKeys.has(k)||captureLossKeys.has(k)
              || withdrawnKeys.has(k)||checkerUncertainKeys.has(k)||unresolvedEcho.has(j)||j===0) continue;
            const prev=observed.get(orderedKeys[j-1]);
            if(!prev || prev.state!=='locked'||prev.timeMs>=obs.timeMs||obs.timeMs>=ev.timeMs || prev.confidence<0.25) continue;
            if(!directLocks.has(orderedKeys[j+1]) || aliasHorizons.has(j)) continue;

            addPendingGreen(k,j,obs.confidence,obs.timeMs,'direct');
          }
        }
      }
      // Every position event re-attempts the flush: a non-lock
      // event still advances the session clock past the suspicion
      // window for words whose support already landed (tail /
      // boundary words with no later lock).
      flushPendingGreen(directFrontierIdx, ev.timeMs);
    } else if (event.type === 'checker') {
      const ev = event as CheckerEvent;
      // v1.29 routing: Follow never marks word mistakes;
      // pronunciation classes become separate beta notes only.
      const route = routeCheckerEvent(coachMode, ev);
      if (route === 'drop') return;
      if (route === 'pronunciation') {
        if (ev.state === 'confirmed' && ev.location) {
          pronunciationNotes.set(ev.id, {
            id: ev.id, errorClass: ev.errorClass,
            location: { surah: ev.location.surah, ayah: ev.location.ayah, word: ev.location.word },
            timeMs: ev.timeMs,
          });
        } else {
          pronunciationNotes.delete(ev.id);
        }
        return;
      }
      if (anchorIndex === null) {
        // Anchor not known yet — buffer. A flag fired now may be about
        // words the reciter never attempted (the tracker is still
        // finding where he started). Flushed once the anchor is known,
        // or silently at stop() with the fallback anchor.
        pendingCheckerEvents.push(ev);
        return;
      }
      applyCheckerEvent(ev);
      // A checker final state releases suspected-omission holds.
      flushPendingGreen(directFrontierIdx, ev.timeMs);
    }
  });

  const buildResult = (): SessionResult => {
    // Resolve the start anchor (3-run, else first-locked fallback —
    // NEVER an ambiguous first-observed word, H3), then the short-ayah
    // fallback, then flush any checker events still buffered —
    // silently: the take is over, the per-word result below is
    // authoritative. When the take never locked and no clean ambiguous
    // cover exists, the anchor stays null, no buffered flag is ever
    // applied, and the take reports `unclear` instead of being
    // anchored on an acquisition guess.
    // Head-certification v2 gets its last evaluation with every
    // direct lock known (silent: no live emit at stop). No cover
    // or any gate failing = no credit, as live.
    if (!headCertified && everLocked) {
      tryHeadCertV2(ANCHOR_MIN_CONFIDENCE, lastEventTimeMs, false);
    }
    if (anchorIndex === null) {
      // No 3-run by stop: the anchor is the first lock's clean span
      // start when there is one (a committed match — the lock itself
      // was the trust gate), the certified head's start when the
      // head rule fired, else the first-locked fallback as before.
      anchorIndex = headCertified && headCertifiedRange !== null
        ? headCertifiedRange.startIndex
        : firstLockSpan !== null
          ? Math.max(firstLockSpan.startIndex, anchorFloorIndex)
          : anchorTracker.resolveAtStop(firstLockedIndex);
    }
    // SHORT-AYAH FALLBACK (2026-11-27, mic perfection — gap 3;
    // relaxed Phase 1, mic upgrade): a take that NEVER locked has no
    // anchor — but the model can follow a 4-word ayah cleanly in
    // `ambiguous` (per 0, conf 0.5, sequential spans covering every
    // word) without ever promoting to locked: locking needs more
    // context than a short ayah provides (a hard model limit on
    // LOCKING, not on following — measured Node: 1:1 alone, 4
    // ambiguous events, 0 locks). When the pre-lock ambiguous cover
    // is clean for a prefix of the passage, that prefix WAS recited:
    // anchor at its start, its words count as observed, and the take
    // is scored per-word. The cover uses the RELAXED Phase 1 ceilings
    // (per <= 0.1, cost <= 0.05 — one slightly-noisy event no longer
    // kills a clean short recitation) and `minWords = min(2, passage
    // length)`; the >= 2 qualifying events + contiguous cover
    // requirement is unchanged — it is the discriminator (skipping
    // the ayah produces no ambiguous event for it at all). A flagged
    // take still takes this path: a confirmed flag is a definite
    // mistake for its own word (the status loop lets flags beat
    // `seen`), not a reason to discard the whole take.
    // The fallback runs BEFORE the pending-checker flush below, so
    // buffered flags now have an anchor to be judged against — before
    // Phase 1 the flush ran first, saw a null anchor, returned early,
    // and the buffered events were silently lost.
    let ambiguousFallback = false;
    if (anchorIndex === null && !everLocked) {
      const cover = ambiguousPrefixCover(
        SHORT_AYAH_AMBIGUOUS_MAX_PER,
        SHORT_AYAH_AMBIGUOUS_MAX_COST,
        Math.min(2, orderedKeys.length),
      );
      if (cover !== null) {
        ambiguousFallback = true;
        anchorIndex = cover.startIndex;
        for (let i = cover.startIndex; i <= cover.endIndex; i++) {
          const k = orderedKeys[i];
          // v1.35: ambiguous cover is span evidence; green at stop
          // only under the near-zero budget (clean short ayah
          // measured per 0; the relaxed fallback ceiling per 0.1
          // alone is not enough to credit in the improved variant).
          if (!directLocks.has(k) && spanEvidence.get(k) !== 'span-clean') {
            spanEvidence.set(k, spanIsClean(cover.maxPer, cover.endIndex - cover.startIndex + 1) ? 'span-clean' : 'span');
          }
          if (!observed.has(k)) {
            observed.set(k, { confidence: ANCHOR_MIN_CONFIDENCE, timeMs: 0, state: 'ambiguous' });
            orderOfKey.set(k, order++);
          }
        }
      }
    }
    // A certified head (strict or v2) is where the take began:
    // a later anchor must not strand its span-clean words before
    // the anchor as not-reached.
    if (headCertified && headCertifiedRange !== null
      && anchorIndex !== null && anchorIndex > headCertifiedRange.startIndex) {
      anchorIndex = headCertifiedRange.startIndex;
    }
    flushPendingCheckerEvents(false);
    // Words the reciter reached, in passage order — counting ONLY expected
    // words. (FIX 2026-11-21: the tracker can follow words outside the
    // declared passage, e.g. a different ayah; those keys are not in
    // orderedKeys, so using them as "last reached" made indexOf() return -1
    // and every expected word came out "not-reached" instead of the attempt
    // being recognised as off-passage.)
    const reachedKeys = [...observed.keys()]
      .filter((k) => expectedByKey.has(k))
      .sort((a, b) => (orderOfKey.get(a) ?? 0) - (orderOfKey.get(b) ?? 0));
    const trackedElsewhere = observed.size > 0 && reachedKeys.length === 0;
    const noSpeech = observed.size === 0;
    const observedSet = new Set(reachedKeys);

    // FALSE-FLAG GRACES (measured 2026-11-21, tools/test-tilawa.mjs +
    // tools/tilawa-diag.mjs; lite AND full tiers identical). On clean
    // professional recitation the checker confirms NOTHING — every false
    // flag is a word the tracker never observed while later words were.
    // The tracker has three systematic blind spots, and a word in one of
    // them is "not reached yet" (neutral, never in the mistake log), not
    // "missed". Phase 1 (mic upgrade): with per-word confidence gating,
    // EVERY unobserved unflagged word is "not reached" — the graces
    // below now coincide with the default, but they are KEPT as the
    // documented list of tracker blind spots (and they still decide
    // the anchor grace (A), which a confirmed standing skip can beat).
    // They are also documented in the UI copy now (coach grace note),
    // instead of silently swallowing words as before. The ANCHOR grace
    // (A) BEATS a checker flag — the word was never attempted (Mehran,
    // 2026-11-26) — with ONE exception: a confirmed skip the tracker
    // demonstrably passed over stands even before the anchor (see
    // preAnchorFlagStands(), gap 2, 2026-11-27).
    // Graces (B) and (C) are still beaten by a checker-CONFIRMED flag,
    // as before.
    // (A) TAKE-START / MID-PAGE START — the anchor (see
    //     lib/recitation-anchor.ts): the tracker spends the first ~1-3 s
    //     in `ambiguous` state, emitting positions for WRONG passages
    //     (e.g. 7:54:29, 25:1:2) before it locks onto the declared
    //     passage — at the word the reciter actually started on, which
    //     on a mid-page start is NOT word 1. Words before the anchor
    //     were never listened to, not skipped. The boundary is the
    //     anchor when a 3-run was detected; the fallback is the first
    //     LOCKED observation at/after the start floor when the take
    //     locks at all (an `ambiguous` observation of an early word
    //     does not prove the tracker was following — it may be a
    //     wrong-passage guess, and using it as the boundary exposed
    //     1:2:2 in testing); on a single short ayah the tracker may
    //     NEVER lock at all (it follows the words in `ambiguous` at
    //     conf ~0.5 for the whole take — measured 2026-11-27: 1:1
    //     alone, 6 ambiguous events, 0 locks) — that take is now
    //     decided by the short-ayah fallback (clean ambiguous cover,
    //     no confirmed flags) instead of reporting `unclear`, and a
    //     take with no clean cover still reports `unclear` rather
    //     than being anchored on a guess (H3).
    // (B) AYAH-BOUNDARY JUMP: at an ayah boundary the tracker sometimes
    //     jumps from the previous ayah's penultimate word straight to the
    //     next ayah's first word, skipping the boundary word (e.g. 67:2:12
    //     ٱلْغَفُورُ). A last word of an ayah whose next ayah's first word
    //     WAS observed is a tracker jump, not a reciter skip.
    // (C) SHORT PARTICLE / SANDWICH: a word sandwiched between two
    //     tracked neighbours is routinely merged with them by the tracker
    //     — e.g. مِن between two observed words, or ٱللَّهِ inside the
    //     Basmala ("bismillah" runs together). On takes where the tracker
    //     DID lock, the grace is limited to 1-2 letter particles (longer
    //     words are reliable evidence when locked); on takes where it
    //     NEVER locked, any sandwiched word is graced, because ambiguous
    //     tracking is too weak to call a mid-take omission. Genuine skips
    //     of such a word are the least important words to flag, and the
    //     checker can still confirm one.
    const graced = new Set<string>();
    // (A) boundary is the resolved start anchor (3-run, else the
    // first-locked fallback, else null — see buildResult() head).
    const lockBoundary = anchorIndex;
    if (lockBoundary !== null) {
      for (let i = 0; i < lockBoundary; i++) graced.add(orderedKeys[i]);
    }
    // (D) ACQUISITION WINDOW — the first lock's dirty span, and the gap
    // between a certified head and the span start (2026-11-27, mic
    // perfection, gap 2): words the tracker consumed as acquisition
    // context without trusting them. Unproven either way — not-reached,
    // never missed via the went-past rule — unless the checker confirms
    // a skip for one of them (a flag still beats a grace, as in (B)/(C);
    // the anchor-suppression exception in the status loop below is what
    // lets such a flag through when the word also sits before the anchor).
    if (firstLockSpanDirty !== null) {
      for (let i = firstLockSpanDirty.startIndex; i <= firstLockSpanDirty.endIndex; i++) graced.add(orderedKeys[i]);
    }
    if (acquisitionGap !== null) {
      for (let i = acquisitionGap.startIndex; i <= acquisitionGap.endIndex; i++) graced.add(orderedKeys[i]);
    }
    for (let ai = 0; ai < ayahKeys.length - 1; ai++) {
      const last = ayahLastWord.get(ayahKeys[ai])!;
      const nextFirst = ayahFirstWord.get(ayahKeys[ai + 1])!;
      if (!observedSet.has(last) && observedSet.has(nextFirst)) graced.add(last);
    }
    // (C) needs the (A)/(B) graces settled first, and can chain across two
    // adjacent short words — iterate to a fixpoint (bounded, tiny).
    const maxGraceLen = everLocked ? 2 : Infinity;
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (let i = 0; i < orderedKeys.length; i++) {
        const key = orderedKeys[i];
        if (observedSet.has(key) || graced.has(key)) continue;
        const normLen = expectedByKey.get(key)!.refWord.normalised.length;
        if (normLen > maxGraceLen) continue;
        const prevOk = i === 0 || observedSet.has(orderedKeys[i - 1]) || graced.has(orderedKeys[i - 1]);
        const nextOk =
          i === orderedKeys.length - 1 ||
          observedSet.has(orderedKeys[i + 1]) || graced.has(orderedKeys[i + 1]);
        if (prevOk && nextOk) {
          graced.add(key);
          changed = true;
        }
      }
      if (!changed) break;
    }

    const words: SessionWordResult[] = [];
    let prevClipMs = 0;
    let correctCount = 0;
    let missedCount = 0;
    let extraCount = 0;
    let reachedCount = 0;
    let uncertainCount = 0;
    let selfCorrectedCount = 0;

    for (const key of orderedKeys) {
      const entry = expectedByKey.get(key)!;
      const [surah, ayah, word] = key.split(':').map(Number);
      const flag = flagged.get(key);
      const seen = observed.has(key);
      const keyIdx = orderedIndex.get(key) ?? 0;
      const beforeAnchor = anchorIndex !== null && keyIdx < anchorIndex;
      // A confirmed skip the tracker demonstrably passed over stands
      // even before the anchor (see preAnchorFlagStands()).
      const flagApplies = flag !== undefined && (!beforeAnchor || preAnchorFlagStands(flag, keyIdx));
      // ANCHOR DEMOTION FIX (Phase 1, mic upgrade): a word the tracker
      // locked and lit green live must count at stop even when it sits
      // before the anchor — the anchor is where the 3-run started, not
      // a retroactive eraser. Only TRUSTED locks count: confidence >=
      // 0.5 (the live-lighting bar) and at/after the anchor floor (a
      // head lock below the floor is acquisition noise on a mid-page
      // start, H1 — it never lit live either).
      const preAnchorObserved =
        beforeAnchor &&
        keyIdx >= anchorFloorIndex &&
        (observed.get(key)?.confidence ?? 0) >= ANCHOR_MIN_CONFIDENCE;
      let status: CoachWordStatus;
      if (flag && flagApplies) {
        // A definite, confirmed error beats everything — including a
        // green light the word had live.
        status = flag.errorClass === 'wrong_word' ? 'wrong' : flag.errorClass === 'added_word' ? 'extra' : 'missed';
      } else if (beforeAnchor) {
        // Never attempted — the anchor grace BEATS a checker flag — with
        // two Phase 1 exceptions: a trusted lock observed before the
        // anchor counts (see preAnchorObserved above), and a flag the
        // checker doubted is reported as uncertain, never dropped.
        if (preAnchorObserved && selfCorrected.has(key)) status = 'self-corrected';
        else if (preAnchorObserved) status = 'correct';
        else if (uncertainFlags.has(key)) status = 'uncertain';
        else status = 'not-reached';
      } else if (selfCorrected.has(key)) {
        // Flagged, then genuinely corrected/recovered (v1.17): counts
        // as correct, never uncertain, no longer outstanding. A
        // confirmed flag (handled above) still beats it.
        status = 'self-corrected';
      } else if (uncertainFlags.has(key)) {
        // The checker flagged this word and then doubted it
        // (`uncertain`), or flagged it where the alignment is too
        // weak to trust: neutral, never a definite error.
        status = 'uncertain';
      } else if (seen) {
        status = 'correct';
      } else if (graced.has(key)) {
        // One of the tracker blind spots above: do not call it a mistake.
        status = 'not-reached';
      } else {
        // Not observed and unflagged: the reciter may have skipped it,
        // stopped before it, or the tracker may simply never have
        // locked onto it — without a confirmed checker flag there is
        // no evidence to call it a definite miss (Phase 1: the old
        // "went past" rule marked every unobserved word before the
        // last reached word `missed` on inference alone, so one skip
        // cascaded into a failed take). Neutral, never "missed".
        status = 'not-reached';
      }
      if (status !== 'not-reached') reachedCount++;
      if (status === 'correct' || status === 'self-corrected') correctCount++;
      if (status === 'self-corrected') selfCorrectedCount++;
      if (status === 'missed') missedCount++;
      if (status === 'extra') extraCount++;
      if (status === 'uncertain') uncertainCount++;
      const markMs = observed.get(key)?.timeMs;
      const clip = Number.isFinite(markMs) && status !== 'missed'
        ? { clipStartMs: Math.max(0, (prevClipMs < markMs! ? Math.max(prevClipMs, markMs! - 1800) : Math.max(0, markMs! - 650)) - 220), clipEndMs: markMs! + 240 }
        : {};
      if (Number.isFinite(markMs)) prevClipMs = markMs!;
      words.push({
        ...clip,
        evidence: evidenceFor(key),
        helped: opts.helpKeys?.has(key) ?? false,
        wordIndex: entry.refWord.index,
        surah,
        ayah,
        word,
        status,
        confidence: observed.get(key)?.confidence ?? flag?.confidence,
        display: entry.refWord.display,
        displayIndex: displayIndexFor(surah, ayah, word),
        // No `heard` word: Tilawa tracks positions, it does not transcribe
        // words — the checker reports phonemes, not a heard word. Never
        // invent one for the mistake log (spec §8.2).
      });
    }

    // THE STOP VERDICT (Phase 1, mic upgrade — fixes §3.1): per-word,
    // never a passage-global discard. The old gate failed a take when
    // under half the passage was locked (`coverage < 0.5`) or under
    // 40% of reached words were correct (`quality < 0.4`) — so words
    // that lit green live were thrown away as one "could not follow"
    // banner. The new rule: "could not follow" fires ONLY when
    // genuinely nothing was heard — zero locked observations AND zero
    // ambiguous cover (`noSpeech` in the strict sense, after the
    // short-ayah fallback has had its chance to populate `observed`)
    // — or when the tracker followed a different passage
    // (`trackedElsewhere`). A partial take, a take with confirmed
    // mistakes, and a take with uncertain words are all reported
    // per-word instead: the live lights and the final result agree.
    // v1.30 interior gap honesty: bounded not-reached between correct
    // neighbours (excluding graced blind spots) -> uncertain+checkGap.
    // Never correct/missed by inference; reanalysis cannot upgrade it.
    {
      const exclude=new Set<number>();
      orderedKeys.forEach((k,ix)=>{ if(graced.has(k)||flagged.has(k)||uncertainFlags.has(k)||withdrawnKeys.has(k)) exclude.add(ix); if(anchorIndex!==null&&ix<anchorIndex) exclude.add(ix); });
      for(const ix of checkGapIndices(words.map(w=>w.status),exclude)){
        words[ix]={...words[ix],status:'uncertain',checkGap:true};
        uncertainCount++; reachedCount++;
      }
    }
    let gradingFallback = false;
    {
     try {
      // v1.35 final classification: no false green, whole-run
      // missed on cursor-gap + checker evidence, single particle/
      // boundary uncertain, pre-anchor/tail not-reached. Counts
      // recomputed from the classified words.
      const directIndices = new Set<number>();
      const directLockTimesMs = new Map<number, number[]>();
      for (const [k, locks] of directLocks) {
        const ki = orderedIndex.get(k);
        if (ki === undefined) continue;
        const strong = locks.filter((l) => l.confidence >= ANCHOR_MIN_CONFIDENCE);
        if (!strong.length) continue;
        directIndices.add(ki);
        directLockTimesMs.set(ki, strong.map((l) => l.timeMs));
      }
      const resolvedIndices = new Set<number>();
      for (const k of resolvedCredited) {
        const ki = orderedIndex.get(k);
        if (ki !== undefined) resolvedIndices.add(ki);
      }
      const classified = classifyImproved(
        words.map((w, i) => {
          const k = orderedKeys[i];
          const ak = k.split(':').slice(0, 2).join(':');
          return {
            status: w.status,
            evidence: evidenceFor(k),
            normLen: expectedByKey.get(k)!.refWord.normalised.length,
            boundary: ayahFirstWord.get(ak) === k || ayahLastWord.get(ak) === k,
            checkerClass: flagged.get(k)?.errorClass,
            checkerUncertain: uncertainFlags.has(k) || checkerUncertainKeys.has(k),
            confidence: Math.max(0, ...(directLocks.get(k) ?? []).map((l) => l.confidence)),
            captureLost: captureLossKeys.has(k),
          };
        }),
        {
          anchorIndex, scoringFloorIndex, directIndices,
          directLockTimesMs, resolvedIndices,
          aliasNormalised: normalisedWords, aliasAyahKeys: ayahKeyByIndex,
        },
      );
      if (precise && !noSpeech && anchorIndex!==null) {
        const ambiguous=new Set([...ambiguousSkips.values()].flat());
        for (let i=Math.max(anchorIndex,scoringFloorIndex);i<words.length;i++) {
          const k=orderedKeys[i], flag=flagged.get(k);
          if(withdrawnKeys.has(k)||captureLossKeys.has(k)||selfCorrected.has(k)||resolvedCredited.has(k)) continue;
          if (protectedBoundary(i)) { classified[i]='uncertain'; } else if (ambiguous.has(i) && (!flag || ambiguousSkips.has(flag.id))) {
            classified[i]='uncertain';
          } else if (flag && exactOmissions.has(flag.id) && (flag.confidence>=0.8 || (flag.confidence>=0.7 && (exactOmissions.get(flag.id)??0)>1 && restarts.cleanRestart((orderedIndex.get(wordKey(flag.location))??-100)+(exactOmissions.get(flag.id)??0)))) && !checkerUncertainKeys.has(k)
             && i<directFrontierIdx && flag.state==='confirmed') {
            classified[i]='missed';
          } else if (!flag && !uncertainFlags.has(k) && !checkerUncertainKeys.has(k) && !suspectedKeys.has(k)) {
            if(unresolvedEcho.has(i) && classified[i]==='correct') classified[i]='uncertain';
            else if(resumeConfirmed.has(i) && !aliasHorizons.has(i) && !unresolvedEcho.has(i)
                  && i<directFrontierIdx && (classified[i]==='uncertain'||classified[i]==='not-reached')) {
              classified[i]='correct'; spanEvidence.set(k,'span-clean');
            }
          }
        }
        passageCheck.apply(orderedKeys,classified,phoneRows,directLocks,flagged,(i:number)=>i<Math.max(anchorIndex??0,scoringFloorIndex)||protectedBoundary(i)||unresolvedEcho.has(i)||ambiguous.has(i)||[withdrawnKeys,captureLossKeys,selfCorrected,resolvedCredited,checkerUncertainKeys,uncertainFlags,suspectedKeys].some(set=>set.has(orderedKeys[i])));
        reconcile147(orderedKeys,classified,flagged,directLocks,phoneRows,(j:number)=>j<Math.max(anchorIndex??0,scoringFloorIndex)||protectedBoundary(j)||[withdrawnKeys,captureLossKeys,selfCorrected,resolvedCredited,checkerUncertainKeys].some(set=>set.has(orderedKeys[j])),ambiguousSkips,exactOmissions);
      }
      if(precise)for(const k of suspectedKeys){
        const i=orderedIndex.get(k);
        if(i!==undefined&&classified[i]==='correct'&&!resolvedCredited.has(k))classified[i]='uncertain';
      }
      if(opening150.recover(orderedKeys,classified,(j:number)=>j<scoringFloorIndex||[flagged,uncertainFlags,withdrawnKeys,captureLossKeys,selfCorrected,resolvedCredited,checkerUncertainKeys,suspectedKeys].some(set=>set.has(orderedKeys[j])),spanEvidence))anchorIndex=0;
      correctCount = 0; missedCount = 0; extraCount = 0;
      reachedCount = 0; uncertainCount = 0; selfCorrectedCount = 0;
      words.forEach((w, i) => {
        w.status = classified[i] as CoachWordStatus;
        w.evidence = evidenceFor(orderedKeys[i]);
        // Gap-uncertain words stay upgradeable by a direct second
        // pass under mergeDecisionImproved; checkGap would block it.
        if (w.checkGap) delete w.checkGap;
        if(precise && w.status==='uncertain' && (protectedBoundary(i) || unresolvedEcho.has(i) || [...ambiguousSkips.values()].some(a=>a.includes(i)))) w.checkGap=true;
        if (w.status !== 'not-reached') reachedCount++;
        if (w.status === 'correct' || w.status === 'self-corrected') correctCount++;
        if (w.status === 'self-corrected') selfCorrectedCount++;
        if (w.status === 'missed') missedCount++;
        if (w.status === 'extra') extraCount++;
        if (w.status === 'uncertain') uncertainCount++;
      });
     } catch (err) {
      // Safe fallback: Original classification stands for this
      // take; never lose a result to an Improved failure.
      gradingFallback = true;
      console.log('[tilawa] grading-fallback:', JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
     }
    }
    const unclear = noSpeech || trackedElsewhere;
    const audioHealth = getAudioHealth();

    // Diagnostics (mic perfection, 2026-11-27): the ambiguous evidence
    // behind the head/short-ayah decisions, and the tracker's lag
    // behind real time through the take — console only, so a harness
    // (or a phone console) can prove what the adapter decided and
    // whether the model drained at real time. Logged once, at stop.
    const cover = ambiguousPrefixCover();
    console.log('[tilawa] ambiguous-summary:', JSON.stringify({
      preLockAmbiguous: preLockAmbiguous.length,
      // Bounded event dump (round 2): the actual ambiguous
      // evidence behind head decisions, so "no evidence" is a
      // measured fact in the log, not an inference.
      preLockAmbiguousEvents: preLockAmbiguous.slice(0, 16).map((a) => ({
        span: `${orderedKeys[a.spanStartIdx]}..${orderedKeys[a.spanEndIdx]}`,
        conf: +a.confidence.toFixed(3),
        per: +a.per.toFixed(3),
        cost: +a.cost.toFixed(3),
      })),
      cover: cover !== null
        ? `${orderedKeys[cover.startIndex]}..${orderedKeys[cover.endIndex]}`
        : null,
      headCertified,
      // Last head-certification evaluation: cover/span evidence
      // and the exact gate that fired or refused.
      headCert: headCertDiag,
      acquisitionGap: acquisitionGap !== null
        ? `${orderedKeys[acquisitionGap.startIndex]}..${orderedKeys[acquisitionGap.endIndex]}`
        : null,
      firstLockSpanDirty: firstLockSpanDirty !== null
        ? `${orderedKeys[firstLockSpanDirty.startIndex]}..${orderedKeys[firstLockSpanDirty.endIndex]}`
        : null,
      ambiguousFallback,
      // Bounded checker-flag dump: where omissions were actually
      // flagged (alias/omission-island diagnosis).
      checkerFlagCount: flagged.size,
      checkerFlags: [...flagged.entries()].slice(0, 32)
        .map(([k, ev]) => `${k}:${ev.errorClass}`),
    }));
    console.log('[tilawa] tracker-lag:', JSON.stringify({
      firstLockLagMs,
      lastLagMs,
      maxLagMs,
      positionEvents,
      preListenAudioMs: preListenAudioMsRef,
    }));
    // Latency splits (mic round 2, Job 3): tap → first captured
    // sample (first level callback) → first position event → first
    // lock, per take. firstSample is the first level callback — the
    // first audio the worklet delivered. Null = the event never
    // happened on this take.
    const latency: NonNullable<SessionResult['latency']> = {
      tapToFirstSampleMs:
        tapWallMsRef > 0 && firstLevelWallMs !== null ? firstLevelWallMs - tapWallMsRef : null,
      firstSampleToFirstPositionMs:
        firstLevelWallMs !== null && firstPositionWallMs !== null
          ? firstPositionWallMs - firstLevelWallMs
          : null,
      firstSampleToFirstLockMs:
        firstLevelWallMs !== null && firstLockWallMs !== null ? firstLockWallMs - firstLevelWallMs : null,
      tapToFirstLockMs:
        tapWallMsRef > 0 && firstLockWallMs !== null ? firstLockWallMs - tapWallMsRef : null,
      tapToListenMs:
        tapWallMsRef > 0 && listenStartWallMs !== null ? listenStartWallMs - tapWallMsRef : null,
    };
    console.log('[tilawa] latency-summary:', JSON.stringify({
      ...latency,
      firstLock: firstLockDetail,
      anchorIndex,
      anchorKey: anchorIndex !== null ? orderedKeys[anchorIndex] : null,
      warmup: sharedWarmupState,
    }));

    return {
      words,
      correctCount,
      reachedCount,
      missedCount,
      extraCount,
      uncertainCount,
      selfCorrectedCount,
      unclear,
      anchorIndex,
      anchorKey: anchorIndex !== null ? orderedKeys[anchorIndex] : null,
      noSpeech,
      micHeardAudio: audioHealth.everAudible,
      audioHealth,
      trackedElsewhere,
      // Pre-anchor confirmed mistakes were never attempted: drop them
      // from the log (the coach's by-type counts and confirmed flags
      // read this array) — EXCEPT a confirmed skip the tracker
      // demonstrably passed over (see preAnchorFlagStands()). Off-passage
      // locations have no passage index and are kept — the anchor
      // cannot judge them.
      mistakes: coachMode === 'follow' ? [] : session.mistakes().filter((m) => {
        if (routeCheckerEvent(coachMode, m) !== 'word') return false;
        // v1.17: only CONFIRMED mistakes are ever logged — a resolved
        // (self-corrected) or uncertain event is not outstanding,
        // whatever the engine's mistakes() policy returns.
        if (m.state !== 'confirmed') return false;
        const finalState = checkerFinalState.get(m.id);
        if (finalState !== undefined && finalState !== 'confirmed') return false;
        const idx = orderedIndex.get(wordKey(m.location));
        if (idx !== undefined) {
          // Log only what the classified result actually calls a
          // mistake (pre-anchor/tail omissions are not-reached).
          const st = words[idx]?.status;
          return st === 'missed' || st === 'wrong' || st === 'extra';
        }
        return idx === undefined || anchorIndex === null || idx >= anchorIndex || (idx !== undefined && preAnchorFlagStands(m, idx));
      }),
      durationMs: session.now(),
      takeRecording,
      firstLock: firstLockDetail,
      latency,
      coachMode,
      followOnly: coachMode === 'follow',
      pronunciationNotes: [...pronunciationNotes.values()],
      lagMs: lagSamples.slice(),
      diagnostics: lagDiagnostics(lagSamples, getAudioHealth().maxLevelDb, anchorIndex!==null?orderedKeys[anchorIndex]:null),
      repeats: repeatCount,
      micVariant,
      gradingFallback,
      captureLossKeys: [...captureLossKeys],
    };
  };

  /**
   * POST-STOP RE-ANALYSIS (mic fix, 2026-12-07): after the live
   * result is built, re-analyse the take's recorded audio with a
   * fresh session and merge any recovered words into the final
   * result (see runPostStopReanalysis / mergeReanalysisResult). The
   * live result is returned unchanged whenever there is no recording
   * (file-driven session), nothing left to recover (already
   * complete), or the pass fails / times out — a failed second
   * listen must never lose the first one. Runs only here, in
   * stop(): endSegment() is mid-take, and its recording is not
   * drained until the final stop().
   */
  const applyPostStopReanalysis = async (
    live: SessionResult,
    stopOpts?: StopOptions,
  ): Promise<SessionResult> => {
    const report: ReanalysisReport = {
      ran: false,
      upgradedKeys: [],
      reanalysisCorrectCount: 0,
      reanalysisUnclear: false,
      durationMs: 0,
      // D-01 (v1.7): honest coverage — the pass feeds at most the
      // first 60 s; see the ReanalysisReport note.
      totalMs: takeRecording?.durationMs ?? 0,
      coverageMs: takeRecording ? Math.min(takeRecording.durationMs, REANALYSIS_MAX_MS) : 0, // updated for segmented >60s below
    };
    const withReport = (r: SessionResult): SessionResult => ({ ...r, reanalysis: report });
    /* v1.35: a windowed second pass redeclares the ayah range its
     * audio covers (window start ayah as startAyah), instead of
     * redeclaring the passage head for a mid-passage window — the
     * old declaration made the checker expect head words the window
     * never contained. Full-take feeds keep the original opts. */
    const windowOpts = (startMs: number, endMs: number): StartSessionOptions => {
      const wordAyahs = orderedKeys.map((k) => Number(k.split(':')[1]));
      let firstIdx = -1; let lastIdx = -1;
      live.words.forEach((w, i) => {
        const t = w.clipStartMs ?? w.clipEndMs;
        if (t !== undefined && t >= startMs - 2000 && t <= endMs + 2000) {
          if (firstIdx < 0) firstIdx = i;
          lastIdx = i;
        }
      });
      if (firstIdx < 0) {
        // No timed words in the window: estimate by proportion.
        const total = Math.max(1, takeRecording?.durationMs ?? endMs);
        firstIdx = Math.floor((startMs / total) * Math.max(0, wordAyahs.length - 1));
        lastIdx = Math.ceil((endMs / total) * Math.max(0, wordAyahs.length - 1));
      }
      const range = reanalysisWindowRange(wordAyahs, firstIdx, lastIdx);
      if (!range) return { ...opts, secondPass: true };
      const expected = opts.expected.filter((a) => a.ayah >= range.fromAyah && a.ayah <= range.toAyah);
      if (!expected.length) return { ...opts, secondPass: true };
      console.log('[tilawa] reanalysis-window-declared:', JSON.stringify({
        startMs, endMs, fromAyah: range.fromAyah, toAyah: range.toAyah, startAyah: range.startAyah,
      }));
      return {
        ...opts, secondPass: true, expected,
        fromAyah: range.fromAyah, toAyah: range.toAyah,
        startAyah: { surah: opts.surah, ayah: range.startAyah },
      };
    };
    if (!takeRecording || takeRecording.samples.length === 0) {
      report.skippedReason = 'no-recording';
      console.log('[tilawa] reanalysis-skipped:', JSON.stringify({ reason: 'no-recording' }));
      return withReport(live);
    }
    if (opts.verifySecond === false || opts.secondPass || live.followOnly) {
      report.skippedReason = 'disabled';
      return withReport(live);
    }
    // v1.34: check-gap words are never upgraded, so a take whose only
    // uncertain words are check-gap has nothing to refine — skip
    // without flashing the refining stage.
    {
      const sel = needsSecondPass({
        uncertainCount: live.uncertainCount,
        weakCount: live.words.filter((w) => (w.evidence === 'span' || w.evidence === 'direct-weak') && w.status !== 'correct').length,
        correctCount: live.correctCount, totalWords: live.words.length,
        captureLost: (live.captureLossKeys?.length ?? 0) > 0, unclear: live.unclear,
      });
      console.log('[tilawa] second-pass-selective:', JSON.stringify(sel));
      if (!sel.run) {
        report.skippedReason = 'already-complete';
        return withReport(live);
      }
    }
    const upgradable = live.words.some((w) => !w.checkGap && (w.status === 'not-reached' || w.status === 'uncertain'));
    if (!upgradable) {
      report.skippedReason = 'already-complete';
      console.log('[tilawa] reanalysis-skipped:', JSON.stringify({ reason: 'already-complete', correct: live.correctCount, total: live.words.length }));
      return withReport(live);
    }
    // D-01/D-03 (v1.7): the pass is cancellable and its loser dies.
    // The old code raced a 45 s Promise.race whose loser kept
    // inferring in the background with no AbortSignal and no Cancel
    // UI. Now one AbortSignal drives the feed loop (checked per
    // chunk in runPostStopReanalysis): the user's Cancel and the
    // 45 s budget both abort it, the re-session is disposed in the
    // finally, and the live result stands.
    if (stopOpts?.signal?.aborted) {
      report.skippedReason = 'cancelled';
      console.log('[tilawa] reanalysis-skipped:', JSON.stringify({ reason: 'cancelled' }));
      return withReport(live);
    }
    stopOpts?.onStage?.('refining');
    const startedMs = Math.round(performance.now());
    const timeoutCtrl = new AbortController();
    // Budget only the optional refinement, never truncate the live audio drain.
    const refineBudget=precise?Math.min(REANALYSIS_TIMEOUT_MS,Math.max(6000,Math.ceil(live.durationMs*0.45))):REANALYSIS_TIMEOUT_MS;
    const timeoutId = setTimeout(() => timeoutCtrl.abort(), refineBudget);
    const cancelRefinement=()=>timeoutCtrl.abort();
    stopOpts?.signal?.addEventListener('abort',cancelRefinement,{once:true});
    const signal=timeoutCtrl.signal;
    try {
      // v1.29 segmented second verification: takes over 60s are
      // re-checked in 45s windows around uncertain/not-reached words
      // inside the reached range (never one huge pass, never tail
      // words the reciter did not reach). Upgrades stay additive-only
      // via mergeReanalysisResult, confidence-gated as before.
      let re: SessionResult | null = null;
      const totalSec = takeRecording.samples.length / takeRecording.sampleRate;
      if (totalSec > 60) {
        const windows = planLongReviewWindows({
          totalSec,
          anchorIndex: live.anchorIndex ?? 0,
          words: live.words.map((w) => ({
            status: w.status as never,
            markMs: w.clipEndMs !== undefined ? w.clipEndMs - 240 : undefined,
          })),
        });
        report.coverageMs = Math.round(windowsCoverage(windows) * 1000);
        let merged = live;
        let anyRan = false;
        for (const win of windows) {
          if (signal.aborted) break;
          const slice = takeRecording.samples.subarray(
            Math.floor(win.startSec * takeRecording.sampleRate),
            Math.ceil(win.endSec * takeRecording.sampleRate),
          );
          const pass = await runPostStopReanalysis(tilawa, windowOpts(win.startSec * 1000, win.endSec * 1000), slice, takeRecording.sampleRate, signal);
          if (!pass || pass.unclear || pass.trackedElsewhere) continue;
          anyRan = true;
          const m = mergeReanalysisResult(merged, pass);
          merged = m.result;
          report.upgradedKeys.push(...m.upgradedKeys);
        }
        if (anyRan) {
          report.ran = true;
          report.durationMs = Math.round(performance.now()) - startedMs;
          report.reanalysisCorrectCount = merged.correctCount;
          return { ...merged, reanalysis: report };
        }
        re = null;
      } else {
        // v1.32: feed only the bounded window around upgradable
        // words when safe; skip a tail that was never recited.
        const plan = planReanalysisFeed({
          totalMs: takeRecording.durationMs,
          words: live.words.map((w) => ({ status: w.status, checkGap: w.checkGap, clipStartMs: w.clipStartMs, clipEndMs: w.clipEndMs })),
        });
        console.log('[tilawa] reanalysis-plan:', JSON.stringify(plan));
        if (plan.action === 'skip') {
          report.skippedReason = plan.reason === 'tail-not-recited' ? 'tail-not-recited' : 'already-complete';
          report.durationMs = Math.round(performance.now()) - startedMs;
          return withReport(live);
        }
        if (plan.action === 'windows' && plan.windows?.length) {
          // v1.34: bounded windows around few upgradable words;
          // same additive merge as the long-take branch.
          let merged = live; let anyRan = false;
          report.coverageMs = plan.windows.reduce((s, w) => s + (w.endMs - w.startMs), 0);
          for (const win of plan.windows) {
            if (signal.aborted) break;
            const slice = takeRecording.samples.subarray(
              Math.floor((win.startMs / 1000) * takeRecording.sampleRate),
              Math.ceil((win.endMs / 1000) * takeRecording.sampleRate),
            );
            const pass = await runPostStopReanalysis(tilawa, windowOpts(win.startMs, win.endMs), slice, takeRecording.sampleRate, signal);
            if (!pass || pass.unclear || pass.trackedElsewhere) continue;
            anyRan = true;
            const m = mergeReanalysisResult(merged, pass);
            merged = m.result;
            report.upgradedKeys.push(...m.upgradedKeys);
          }
          report.durationMs = Math.round(performance.now()) - startedMs;
          if (anyRan) {
            report.ran = true;
            report.reanalysisCorrectCount = merged.correctCount;
            console.log('[tilawa] reanalysis:', JSON.stringify({ liveCorrect: live.correctCount, upgraded: report.upgradedKeys, ms: report.durationMs, windows: plan.windows.length }));
            return { ...merged, reanalysis: report };
          }
          report.skippedReason = signal.aborted ? 'cancelled' : 'failed';
          return withReport(live);
        }
        const feed = plan.action === 'window'
          ? takeRecording.samples.subarray(
              Math.floor((plan.startMs / 1000) * takeRecording.sampleRate),
              Math.ceil((plan.endMs / 1000) * takeRecording.sampleRate),
            )
          : takeRecording.samples;
        report.coverageMs = Math.round((feed.length / takeRecording.sampleRate) * 1000);
        re = await runPostStopReanalysis(
          tilawa,
          plan.action === 'window' ? windowOpts(plan.startMs, plan.endMs) : { ...opts, secondPass: true },
          feed,
          takeRecording.sampleRate,
          signal,
        );
      }
      report.durationMs = Math.round(performance.now()) - startedMs;
      if (!re) {
        // Aborted by the user (Cancel) vs the wall-clock budget.
        report.skippedReason = stopOpts?.signal?.aborted ? 'cancelled' : 'timed-out';
        console.log('[tilawa] reanalysis-skipped:', JSON.stringify({ reason: report.skippedReason, ms: report.durationMs }));
        return withReport(live);
      }
      report.reanalysisCorrectCount = re.correctCount;
      report.reanalysisUnclear = re.unclear;
      const { result, upgradedKeys } = mergeReanalysisResult(live, re);
      report.ran = true;
      report.upgradedKeys = upgradedKeys;
      console.log('[tilawa] reanalysis:', JSON.stringify({
        liveCorrect: live.correctCount,
        reCorrect: re.correctCount,
        upgraded: upgradedKeys,
        ms: report.durationMs,
        unclearBefore: live.unclear,
        unclearAfter: result.unclear,
        correctAfter: result.correctCount,
      }));
      return { ...result, reanalysis: report };
    } catch (err) {
      report.durationMs = Math.round(performance.now()) - startedMs;
      report.skippedReason = 'failed';
      report.error = err instanceof Error ? err.message : String(err);
      console.log('[tilawa] reanalysis-failed:', JSON.stringify({ error: report.error, ms: report.durationMs }));
      return withReport(live);
    } finally {
      stopOpts?.signal?.removeEventListener('abort',cancelRefinement);
      clearTimeout(timeoutId);
    }
  };

  return {
    async startMic(prepared?: PreparedMicCapture, startOpts?: { skipTapBufferFeed?: boolean }) {
      // VAD OFF, deliberately and explicitly: Tilawa's energy VAD
      // (DEFAULTS.vad is false) would gate audio before the model, and
      // its floor -60 dBFS + 12 dB margin trigger (-48 dBFS) drops quiet
      // recitation outright. With the VAD off every frame reaches the
      // tracker, and quiet speech still has a chance to lock. Voice
      // detection for the UI lives in app/hifz/lib/vad.ts (AdaptiveVad) —
      // display-only, never a gate on the audio path.
      preparedContext = prepared?.context ?? null;
      // Job 3: the tap's wall time is this take's latency origin.
      tapWallMsRef = prepared?.tapWallMs ?? 0;
      // TAP BUFFER (2026-11-27 — gap 1): feed the opening audio the
      // tap captured while the engine/session was still starting. The
      // push is fire-and-forget and happens BEFORE listen(), so the
      // buffer is queued strictly before the first live chunk (call
      // order — see the buffer note above); listen() then starts
      // immediately, with no await on the snapshot. A short buffer
      // (< TAP_BUFFER_MIN_MS, the warm-tap case) is not fed — the
      // first lock's span already recovers those words — but the tap
      // keeps running as the take recorder (Phase 2). Any snapshot
      // failure leaves the take exactly as it was. On a Job 2
      // restart the buffer is NOT re-fed: the same tap already fed
      // this audio to the previous segment, and re-feeding it would
      // double-hear the opening words (skipTapBufferFeed).
      let preListenAudioMs = 0;
      if (prepared) {
        const tapBuffer = tapBuffers.get(prepared);
        takeTap = tapBuffer ?? null;
        if (tapBuffer) {
          if(await tapBuffer.pipe.ready){
            continuous=tapBuffer.pipe;
            const first=startOpts?.skipTapBufferFeed?null:tapBuffer.snapshot();
            tapBuffer.finishOpening?.();
            listenStartWallMs=Math.round(performance.now());
            preListenAudioMsRef=first?.durationMs??0;
            // Worklet continuity and input track events supersede JS callback timing.
            mic=continuous.attach(session,db=>{lastLevelWallMs=0;recordLevel(db)},first?.samples??null,!!first?.truncated);
            console.log('[tilawa] continuous-start:',preListenAudioMsRef);
            return;
          }
          if(!startOpts?.skipTapBufferFeed)await tapBuffer.sync147?.();
          const elapsedMs = tapBuffer.elapsedMs();
          // Job 0: buffer ms actually snapshotted vs elapsedMs — the
          // gap is audio the worklet had not delivered yet (or that
          // the sliding window dropped from the head).
          const snapPeek = startOpts?.skipTapBufferFeed ? null : tapBuffer.snapshot();
          tapBuffer.finishOpening?.();
          console.log('[tilawa] tap-buffer-decision:', JSON.stringify({
            elapsedMs,
            snapMs: snapPeek ? snapPeek.durationMs : null,
            truncated: snapPeek ? snapPeek.truncated : null,
            skipFeed: startOpts?.skipTapBufferFeed === true,
          }));
          if (startOpts?.skipTapBufferFeed === true) {
            // Restart: the tap keeps running as the take recorder;
            // nothing is fed to the new segment from the buffer.
          } else if (elapsedMs >= TAP_BUFFER_MIN_MS) {
            // Snapshot, not drain (Phase 2): the engine is fed the
            // opening audio from this copy while the tap KEEPS
            // running as the take recorder — draining here would
            // lose the rest of the take.
            const snap = snapPeek;
            if (snap && snap.durationMs >= TAP_BUFFER_MIN_MS) {
              preListenAudioMs = snap.durationMs;
              console.log('[tilawa] tap-buffer:', JSON.stringify({
                ms: snap.durationMs,
                samples: snap.samples.length,
                sampleRate: snap.sampleRate,
                truncated: snap.truncated,
              }));
              // Fire-and-forget: queued before any live chunk.
              void session.pushAudio(snap.samples, snap.sampleRate).catch(() => undefined);
            } else {
              console.log('[tilawa] tap-buffer-snapshot-null:', JSON.stringify({ elapsedMs, snapMs: snap ? snap.durationMs : null }));
            }
          } else {
            // Too short to feed the engine (the live stream already
            // covers such a short opening) — but do NOT discard the
            // tap (Phase 2): it is the take recorder, and discarding
            // it here would lose the whole take's audio.
            console.log('[tilawa] tap-buffer-short-kept:', JSON.stringify({ elapsedMs }));
          }
        } else {
          console.log('[tilawa] tap-buffer-missing:', JSON.stringify({}));
        }
      }
      listenStartWallMs = Math.round(performance.now());
      preListenAudioMsRef = preListenAudioMs;
      console.log('[tilawa] listen-start:', JSON.stringify({ wallMs: Math.round(performance.now()) }));
      mic = await tilawa.listen(session, {
        vad: false,
        onLevel: recordLevel,
        ...(prepared ? { prepared: prepared.handle } : {}),
      });
    },
    async pushAudio(samples: Float32Array, sampleRate: number) {
      await session.pushAudio(samples, sampleRate);
    },
    getAudioHealth,
    async pause() {
      if (paused || stopped) return;
      paused = true;
      if(continuous)return continuous.pause(()=>takeTap?.sync147?.()??Promise.resolve());
      // Suspend the context: the worklet stops pulling frames, so no
      // audio reaches the tracker and the session clock (audio-delivered
      // ms) stops advancing. The tracker itself has no pause call.
      if (preparedContext && preparedContext.state === 'running') {
        await preparedContext.suspend().catch(() => undefined);
      }
    },
    async resume() {
      if (!paused || stopped) return;
      paused = false;
      if(continuous)await continuous.resume();
      else if (preparedContext && preparedContext.state === 'suspended') {
        await preparedContext.resume().catch(() => undefined);
      }
      lastLevelWallMs=0;
      flushPendingGreen(directFrontierIdx,lastEventTimeMs);
    },
    get paused() {
      return paused;
    },
    get segmentEnded() {
      return segmentEnded;
    },
    /**
     * End this segment for a Job 2 restart WITHOUT stopping the mic
     * or draining the take recording: ends the engine session and
     * returns the segment's result; the prepared capture + tap buffer
     * stay alive for the next segment on the same capture. The old
     * mic tap is deliberately NOT stopped (mic.stop() would close
     * the AudioContext and stop the tracks) — it keeps posting to
     * the ended session, whose pushes reject with SessionEndedError,
     * which the engine swallows. stop() after this returns the same
     * segment result; abort()/dispose() release only the engine
     * session and never touch the tap or the mic.
     */
    endSegment(): Promise<SessionResult> {
      if (endSegmentPromise) return endSegmentPromise;
      segmentEnded = true;
      stopped = true;
      endSegmentPromise = (async () => {
        if (paused) {
          paused = false;
          if (preparedContext && preparedContext.state === 'suspended') {
            await preparedContext.resume().catch(() => undefined);
          }
        }
        // Do NOT drain takeTap and do NOT mic.stop(): both belong to
        // the continuing take now. Detach the mic handle so a later
        // stop()/dispose() on this segment cannot close the context
        // out from under the new segment.
        if(continuous)await continuous.detach();
        mic = null;
        // session.end() drains the listener and decides open
        // mistakes; pushes after it reject (SessionEndedError).
        await session.end().catch(() => undefined);
        const result = continuous?.broken()?ungraded(buildResult()):buildResult();
        // C7/C24 (v1.7): dispose the ended Tilawa session now that
        // its result is built — its subscribers/taps are released
        // instead of lingering until the take ends. The SDK worklet
        // itself cannot be detached from here (see the module note
        // above); the count makes the residual visible.
        try {
          session.dispose();
        } catch {
          /* already disposed */
        }
        reanchorOrphanedTaps++;
        // stop() must return this same segment result if called.
        stopPromise = Promise.resolve(result);
        console.log('[tilawa] segment-ended:', JSON.stringify({
          wallMs: Math.round(performance.now()),
          correct: result.correctCount,
          reached: result.reachedCount,
          unclear: result.unclear,
          anchorKey: result.anchorKey,
        }));
        return result;
      })();
      return endSegmentPromise;
    },
    stop(stopOpts?: StopOptions): Promise<SessionResult> {
      if (stopPromise) return stopPromise;
      stopped = true;
      const stopStartWall = performance.now();
      stopPromise = (async () => {
        // D-03 (v1.7): the live drain is the 'flushing' stage — the
        // UI labels it separately from the re-analysis ('refining').
        stopOpts?.onStage?.('flushing');
        if(continuous){
          await continuous.settle();
          if(!paused && preparedContext?.state==='running')await takeTap?.sync147?.();
          else if(!paused)continuous.lost();
          paused=false; // never resume capture just to stop it
        }
        // A paused take must be resumed first so mic.stop() can drain
        // the session cleanly.
        if (paused) {
          paused = false;
          if (preparedContext && preparedContext.state === 'suspended') {
            await preparedContext.resume().catch(() => undefined);
          }
        }
        // Take recording (Phase 2): drain the tap BEFORE mic.stop()
        // closes the context, while the worklet is still alive.
        // Null for file-driven sessions (no tap) or a tap that
        // captured nothing — the result says so honestly.
        if (takeTap) {
          takeRecording = takeTap.stopTakeRecording();
          takeTap = null;
        }
        // D-03 (v1.7): the live drain used to have no timeout at all
        // — a hung ctx.close() or pending pushAudio hung Stop
        // forever. Bound it: on timeout the live result is built
        // from what the session already holds, and the drain keeps
        // running in the background (its session.end() still lands).
        const drain = (async () => {
          if (mic) {
            await mic.stop();
            mic = null;
          } else {
            await session.end();
          }
        })();
        const drained = await withTimeout(drain, LIVE_DRAIN_TIMEOUT_MS);
        if (drained === null) {
          console.log('[tilawa] stop-drain-timed-out:', JSON.stringify({ ms: LIVE_DRAIN_TIMEOUT_MS }));
          void drain.catch(() => undefined);
        }
        const liveResult = drained===null || continuous?.broken()?ungraded(buildResult()):buildResult();
        liveResult.stopTiming = {
          ackMs: null,
          firstResultMs: Math.round(performance.now() - stopStartWall),
          finalMs: null,
        };
        // v1.34: surface the live result now; refining continues
        // behind it instead of blocking the results screen.
        try { stopOpts?.onLiveResult?.(liveResult); } catch { /* UI only */ }
        try {
          const final = liveResult.interrupted ? liveResult : await applyPostStopReanalysis(liveResult, stopOpts);
          final.stopTiming = {
            ackMs: null,
            firstResultMs: liveResult.stopTiming.firstResultMs,
            finalMs: Math.round(performance.now() - stopStartWall),
          };
          console.log('[tilawa] stop-timing:', JSON.stringify(final.stopTiming));
          return final;
        } finally {
          // C24 (v1.7): release the per-take Tilawa session once its
          // result is built — stop() used to never dispose it. The
          // take recording and the result are already materialised,
          // so nothing downstream reads the session after this.
          try {
            session.dispose();
          } catch {
            /* already disposed */
          }
        }
      })();
      return stopPromise;
    },
    abort(): Promise<void> {
      if (abortPromise) return abortPromise;
      // A take already being checked ends with a result; abandoning it
      // mid-drain would corrupt that result — nothing to abort.
      if (stopPromise) return Promise.resolve();
      // A segment already ended by endSegment() owns no mic or tap
      // any more — there is nothing to abandon here.
      if (segmentEnded) return Promise.resolve();
      stopped = true;
      abortPromise = (async () => {
        // An abandoned take records nothing — discard its tap.
        if (takeTap) {
          takeTap.discard();
          takeTap = null;
        }
        // A paused take must be resumed first, like stop() does —
        // mic.stop() on a suspended context can hang.
        if (paused) {
          paused = false;
          if (preparedContext && preparedContext.state === 'suspended') {
            await preparedContext.resume().catch(() => undefined);
          }
        }
        if (mic) {
          // mic.stop() ends the session and closes the AudioContext.
          await mic.stop().catch(() => undefined);
          mic = null;
        } else {
          await session.end().catch(() => undefined);
        }
        session.dispose();
      })();
      return abortPromise;
    },
    dispose() {
      stopped = true;
      // An ended segment's tap + mic belong to the continuing take —
      // never discard/stop them from here.
      if (!segmentEnded) {
        if (takeTap) {
          takeTap.discard();
          takeTap = null;
        }
        if (mic) void mic.stop().catch(() => undefined);
      }
      // C24 (v1.7): dispose is called from several teardown paths
      // (stop's finally, endSegment, unmount) — a second dispose
      // must be a no-op, never a throw.
      try {
        session.dispose();
      } catch {
        /* already disposed */
      }
    },
  };
}

/**
 * POST-STOP RE-ANALYSIS (mic fix, 2026-12-07) — test seam + stop()
 * worker. Feeds recorded take audio (16 kHz mono 16-bit PCM, the
 * same audio the model heard live) to a FRESH engine session for the
 * same passage, with all live callbacks stripped — the pass is
 * silent: it emits no live word events, moves no UI, and touches no
 * take recording. The fresh session acquires on the complete audio
 * from the start, so words the live tracker consumed as acquisition
 * context (or never received, on a cold tap whose buffer was lost)
 * get a second, properly-anchored hearing.
 *
 * Returns the re-analysis session's result, or null when there was
 * too little audio to analyse. Never throws: any engine failure
 * resolves to null and the caller keeps the live result.
 */
export async function runPostStopReanalysis(
  tilawa: Tilawa,
  opts: StartSessionOptions,
  audio: Int16Array,
  sampleRate: number,
  signal?: AbortSignal,
): Promise<SessionResult | null> {
  const feedSamples = Math.min(
    audio.length,
    Math.floor((REANALYSIS_MAX_MS / 1000) * sampleRate),
  );
  if (feedSamples < Math.floor((TAKE_RECORD_MIN_MS / 1000) * sampleRate)) return null;
  // Silent session: same passage, no live callbacks — nothing in this
  // pass may light a word or move the UI; it only produces a result.
  const quietOpts: StartSessionOptions = {
    secondPass: true,
    coachMode: 'memory',
    surah: opts.surah,
    fromAyah: opts.fromAyah,
    toAyah: opts.toAyah,
    expected: opts.expected,
    startAyah: opts.startAyah,
    positionGuard: opts.positionGuard,
    micVariant: opts.micVariant,
  };
  const reSession = createSession(tilawa, quietOpts);
  try {
    const float = new Float32Array(feedSamples);
    for (let i = 0; i < feedSamples; i++) float[i] = audio[i] / 32768;
    // D-01 (v1.7): per-chunk abort check — the feed loop used to run
    // every chunk with no way to stop it. On abort the caller keeps
    // the live result and this session is disposed in the finally.
    // D-01/D-03 (v1.7 repair): yield to the event loop between
    // chunks. Each pushAudio awaits only microtasks, so without a
    // macrotask yield the whole feed is ONE ~13 s main-thread block
    // (measured: rAF/setTimeout gap 13,116/13,141 ms on 2:282) — the
    // Cancel button renders at +334 ms but no tap can be processed
    // until refining ends, when the button is already gone. A
    // setTimeout(0) turn lets pending input (the Cancel tap), rAF
    // and timers run, so the abort check below can actually fire
    // mid-pass. Cost is ~1 ms per chunk (25 chunks for 25 s audio).
    for (let i = 0; i < feedSamples; i += REANALYSIS_CHUNK_SAMPLES) {
      if (signal?.aborted) return null;
      await reSession.pushAudio(float.subarray(i, i + REANALYSIS_CHUNK_SAMPLES), sampleRate);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    if (signal?.aborted) return null;
    return await reSession.stop();
  } catch (err) {
    console.log('[tilawa] reanalysis-error:', JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    return null;
  } finally {
    reSession.dispose();
  }
}

/**
 * Merge a post-stop re-analysis result into the live result (mic fix,
 * 2026-12-07). ADDITIVE ONLY, by design:
 *  - A word the live result left `not-reached` / `uncertain` becomes
 *    `correct` when — and only when — the re-analysis session calls
 *    it `correct` with confidence >= REANALYSIS_MIN_CONFIDENCE. The
 *    re-analysis session's own buildResult lets a confirmed checker
 *    flag beat an observation, so a word it calls correct had no
 *    confirmed flag against it in the second pass either.
 *  - A live definite mistake (`wrong` / `missed`) always stands, and
 *    a live `correct` is never demoted: the re-analysis never invents
 *    a mistake and never takes credit away.
 *  - Counts are recomputed from the merged words. `unclear` /
 *    `noSpeech` / `trackedElsewhere` clear only when BOTH passes
 *    agree there was nothing to hear — a take the live pass called
 *    unclear but the re-analysis scored is a rescued take, not an
 *    unclear one. The live anchor stands, except when the
 *    re-analysis proves it was late (an upgraded word sits before
 *    it) or the live pass had none and words were recovered — then
 *    the re-analysis anchor (computed from the full audio) is
 *    adopted.
 *  - Mistakes, duration, audio health, first-lock and latency stay
 *    the live pass's — the re-analysis contributes words only.
 * Pure: safe to call from tests and from stop().
 */
export function mergeReanalysisResult(
  live: SessionResult,
  re: SessionResult,
): { result: SessionResult; upgradedKeys: string[]; demotedKeys: string[] } {
  const reByKey = new Map(re.words.map((w) => [`${w.surah}:${w.ayah}:${w.word}`, w]));
  const upgradedKeys: string[] = [];
  const demotedKeys: string[] = [];
  const words = live.words.map((w) => {
    const rw = reByKey.get(`${w.surah}:${w.ayah}:${w.word}`);
    {
      // One mic: never upgrade a skipped word; upgrade only on
      // direct second-pass lock or span-clean agreement; demote
      // span-credit green when the second pass confirms a skip;
      // never demote direct/resolved green.
      const decision = mergeDecisionImproved({
        liveStatus: w.status, liveEvidence: w.evidence,
        reStatus: rw?.status, reEvidence: rw?.evidence,
        reConfidence: rw?.confidence, checkGap: w.checkGap,
      });
      if (decision === 'demote') {
        demotedKeys.push(`${w.surah}:${w.ayah}:${w.word}`);
        return { ...w, status: 'missed' as const, evidence: 'checker' as const };
      }
      if (decision === 'upgrade' && rw) {
        upgradedKeys.push(`${w.surah}:${w.ayah}:${w.word}`);
        return { ...w, status: rw.status, confidence: rw.confidence, evidence: rw.evidence };
      }
      return w;
    }
  });
  let correctCount = 0;
  let reachedCount = 0;
  let missedCount = 0;
  let extraCount = 0;
  let uncertainCount = 0;
  let selfCorrectedCount = 0;
  for (const w of words) {
    if (w.status !== 'not-reached' && w.status !== 'withdrawn' && w.status !== 'provisional') reachedCount++;
    if (w.status === 'correct' || w.status === 'self-corrected') correctCount++;
    if (w.status === 'self-corrected') selfCorrectedCount++;
    if (w.status === 'missed') missedCount++;
    if (w.status === 'extra') extraCount++;
    if (w.status === 'uncertain') uncertainCount++;
  }
  // The live anchor stands — EXCEPT when the re-analysis proves it
  // was late: an upgraded word sitting before the live anchor means
  // the recitation demonstrably began earlier than the live pass
  // thought, so the re-analysis anchor (computed from the full
  // audio) is adopted. Same when the live pass had no anchor at all
  // and the re-analysis recovered words.
  const liveIndexByKey = new Map(
    live.words.map((w, i) => [`${w.surah}:${w.ayah}:${w.word}`, i]),
  );
  const upgradedBeforeAnchor =
    live.anchorIndex !== null &&
    upgradedKeys.some((k) => (liveIndexByKey.get(k) ?? Infinity) < live.anchorIndex!);
  const adoptReAnchor =
    upgradedKeys.length > 0 && (live.anchorIndex === null || upgradedBeforeAnchor);
  return {
    result: {
      ...live,
      words,
      correctCount,
      reachedCount,
      missedCount,
      extraCount,
      uncertainCount,
      selfCorrectedCount,
      unclear: live.unclear && re.unclear,
      noSpeech: live.noSpeech && re.noSpeech,
      trackedElsewhere: live.trackedElsewhere && re.trackedElsewhere,
      anchorIndex: adoptReAnchor ? re.anchorIndex : live.anchorIndex,
      anchorKey: adoptReAnchor ? re.anchorKey : live.anchorKey,
    },
    upgradedKeys,
    demotedKeys,
  };
}

/** Race a promise against a wall-clock budget; null on timeout. The
 * loser keeps running — the caller logs it and keeps the live result.
 * Kept for the live-drain timeout in stop(): the drain is bounded
 * the same way, and a timed-out drain is abandoned in favour of the
 * live result instead of hanging Stop forever (D-03). */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([
    promise.then((v) => {
      if (timer !== undefined) clearTimeout(timer);
      return v;
    }),
    timeout,
  ]);
}

/** Wall-clock budget for the live drain inside stop() (D-03, v1.7):
 *  a hung mic.stop() / ctx.close() used to hang Stop indefinitely —
 *  the re-analysis had a 45 s race but the drain had none. */
export const LIVE_DRAIN_TIMEOUT_MS = 10000;

/**
 * Merge per-segment results from one take (mic round 2, Job 2) into a
 * single take result. Words merge by "surah:ayah:word" key with
 * status priority: a definite mistake (wrong/missed) beats correct,
 * correct beats uncertain, uncertain beats not-reached — so a word
 * the tracker followed in one segment is never erased by another
 * segment not reaching it. Counts, mistakes (deduped by id) and
 * audio health are recomputed from the merge; the anchor is the
 * first segment's; the take recording is the last segment's (the
 * tap ran continuously across the restart, so the final stop drained
 * the whole take once). The merged word list is in first-seen order.
 */
export function mergeSessionResults(segments: SessionResult[]): SessionResult {
  if (segments.length === 0) {
    throw new Error('mergeSessionResults: no segments');
  }
  const broken=segments.find(s=>s.interrupted);
  if(broken)return ungraded({...broken,takeRecording:segments[segments.length-1].takeRecording});
  if (segments.length === 1) return segments[0];
  const rank: Record<CoachWordStatus, number> = {
    wrong: 4,
    missed: 4,
    extra: 4,
    // Self-corrected ranks with correct (v1.17): a word corrected in
    // one segment is not erased by another segment not reaching it,
    // and a definite mistake in any segment still beats it.
    'self-corrected': 3,
    correct: 3,
    uncertain: 2,
    provisional: 1,
    withdrawn: 1,
    'not-reached': 1,
    tracking: 0,
  };
  const byKey = new Map<string, SessionWordResult>();
  const order: string[] = [];
  for (const seg of segments) {
    for (const w of seg.words) {
      const key = `${w.surah}:${w.ayah}:${w.word}`;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { ...w });
        order.push(key);
      } else if (
        (prev.status === 'correct' || prev.status === 'self-corrected') &&
        (prev.evidence === 'direct' || prev.evidence === 'resolved') &&
        (w.status === 'missed' || w.status === 'wrong')
      ) {
        // v1.35: a direct-lock green is never demoted by another
        // segment's omission flag.
      } else if (
        (prev.status === 'missed' || prev.status === 'wrong') &&
        (w.status === 'correct' || w.status === 'self-corrected') &&
        (w.evidence === 'direct' || w.evidence === 'resolved')
      ) {
        byKey.set(key, { ...w, confidence: w.confidence ?? prev.confidence });
      } else if (rank[w.status] > rank[prev.status]) {
        byKey.set(key, { ...w, confidence: w.confidence ?? prev.confidence });
      }
    }
  }
  const words = order.map((k) => byKey.get(k)!);
  let correctCount = 0;
  let reachedCount = 0;
  let missedCount = 0;
  let extraCount = 0;
  let uncertainCount = 0;
  let selfCorrectedCount = 0;
  for (const w of words) {
    if (w.status !== 'not-reached' && w.status !== 'withdrawn' && w.status !== 'provisional') reachedCount++;
    if (w.status === 'correct' || w.status === 'self-corrected') correctCount++;
    if (w.status === 'self-corrected') selfCorrectedCount++;
    if (w.status === 'missed') missedCount++;
    if (w.status === 'extra') extraCount++;
    if (w.status === 'uncertain') uncertainCount++;
  }
  const mistakeIds = new Set<string>();
  const mistakes: CheckerEvent[] = [];
  for (const seg of segments) {
    for (const m of seg.mistakes) {
      if (!mistakeIds.has(m.id)) {
        mistakeIds.add(m.id);
        mistakes.push(m);
      }
    }
  }
  const first = segments[0];
  const last = segments[segments.length - 1];
  const mergedHealth: AudioHealth = {
    levelCallbacks: segments.reduce((n, s) => n + s.audioHealth.levelCallbacks, 0),
    maxLevelDb: Math.max(...segments.map((s) => s.audioHealth.maxLevelDb)),
    audibleCallbacks: segments.reduce((n, s) => n + s.audioHealth.audibleCallbacks, 0),
    everAudible: segments.some((s) => s.audioHealth.everAudible),
    silentInput: segments.every((s) => s.audioHealth.silentInput),
    positionEvents: segments.reduce((n, s) => n + s.audioHealth.positionEvents, 0),
    everLocked: segments.some((s) => s.audioHealth.everLocked),
  };
  // Post-stop re-analysis (mic fix, 2026-12-07): the final segment's
  // stop() re-analysed the whole take's recording, so its report
  // already covers every segment — combine the reports (union of
  // recovered words) rather than dropping them in the merge.
  const reanalysisReports = segments
    .map((s) => s.reanalysis)
    .filter((r): r is ReanalysisReport => r !== undefined);
  const mergedReanalysis: ReanalysisReport | undefined =
    reanalysisReports.length > 0
      ? {
          ran: reanalysisReports.some((r) => r.ran),
          skippedReason: reanalysisReports.every((r) => !r.ran)
            ? reanalysisReports[reanalysisReports.length - 1].skippedReason
            : undefined,
          upgradedKeys: [
            ...new Set(reanalysisReports.flatMap((r) => r.upgradedKeys)),
          ],
          reanalysisCorrectCount: Math.max(
            ...reanalysisReports.map((r) => r.reanalysisCorrectCount),
          ),
          reanalysisUnclear: reanalysisReports.every((r) => r.reanalysisUnclear),
          durationMs: reanalysisReports.reduce((n, r) => n + r.durationMs, 0),
        }
      : undefined;
  return {
    words,
    correctCount,
    reachedCount,
    missedCount,
    extraCount,
    uncertainCount,
    selfCorrectedCount,
    unclear: segments.every((s) => s.unclear),
    anchorIndex: first.anchorIndex,
    anchorKey: first.anchorKey,
    noSpeech: segments.every((s) => s.noSpeech),
    micHeardAudio: mergedHealth.everAudible,
    audioHealth: mergedHealth,
    trackedElsewhere: segments.every((s) => s.trackedElsewhere),
    mistakes,
    durationMs: segments.reduce((n, s) => n + s.durationMs, 0),
    takeRecording: last.takeRecording ?? first.takeRecording,
    firstLock: first.firstLock ?? last.firstLock,
    latency: first.latency ?? last.latency,
    reanalysis: mergedReanalysis,
    coachMode: last.coachMode,
    followOnly: segments.every((s) => s.followOnly),
    pronunciationNotes: segments.flatMap((s) => s.pronunciationNotes ?? []),
    lagMs: segments.flatMap((s) => s.lagMs ?? []),
    repeats: segments.reduce((n, s) => n + (s.repeats ?? 0), 0),
    micVariant: first.micVariant,
  };
}
