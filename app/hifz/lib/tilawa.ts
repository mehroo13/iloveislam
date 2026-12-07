/**
 * app/hifz/lib/tilawa.ts — Engine adapter for the recitation coach.
 *
 * A small interface hiding the Tilawa engine (`@tilawa/core`, MIT, on-device)
 * so the coach never touches engine internals and the engine can be swapped
 * later (research §7 step 2 fallback: in-browser Whisper) without touching
 * the UI.
 *
 * LOADING RULES (spec §6 performance budget):
 *  - The engine is loaded ONLY on demand, via dynamic `import()` inside
 *    `loadEngine()`. Nothing in this module is statically imported by a
 *    page: the coach itself is loaded with `next/dynamic(..., { ssr: false })`
 *    and only calls `loadEngine()` after the user taps "Recite".
 *  - `onnxruntime-web` is therefore never in the first-paint bundle.
 *  - Model tiers: `full` (68 MB, `tilawa-v2-full-c16-l128-int8@1`, default) and `lite`
 *    (25 MB, `tilawa-v2-lite-c16-l128-int8@1`). `tier: 'auto'` (default) lets
 *    Tilawa pick lite on devices reporting < 4 GB RAM or mobile without
 *    WebGPU. `onnxruntime-web` is pinned to 1.30.0 because that is the
 *    version Tilawa hosts its WASM runtime for at tilawa.dev (see its
 *    v2/manifest.json); a newer ORT would fail to load its WASM files.
 *  - Downloads report progress (`onProgress`) and are cancellable via
 *    `AbortSignal`. Files are cached by the Cache API after the first
 *    download, so repeat visits are near-instant and the coach can work
 *    offline once cached.
 *
 * WHAT THE ENGINE GIVES US (Tilawa 2.0.1, `@tilawa/core/web`):
 *  - `createTilawa({ tier, onProgress, signal })` → `Tilawa`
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
 *    then doubted it (`resolved` / `uncertain`), or flagged it before the
 *    anchor where the alignment is too weak to say which word was wrong.
 *    Shown neutrally (amber, "not sure — try this word again"), never as
 *    a definite error, never in the mistake log, never touching the streak.
 *  - The adapter NEVER emits tajweed labels, scores or rule names. Tilawa's
 *    pronunciation error classes exist in the engine but are unsupported in
 *    v2 (`capabilities.unsupported`) and are never surfaced. Measured
 *    2026-12-02: both shipped model manifests (`tilawa-v2-lite-c16-l128-int8` and
 *    `tilawa-v2-full-c16-l128-int8`, `models-v2.json`) list ONLY the four memorization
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
  PositionEvent,
  Tilawa,
  TilawaSession,
  WordRef,
} from '@tilawa/core';
import type { Microphone, PreparedMicrophone } from '@tilawa/core/web';
import { splitSpokenWords } from './alignment';
import { alignWordLists, type WordAlignment } from './word-numbering';
import { AnchorTracker, ANCHOR_MIN_CONFIDENCE } from './recitation-anchor';
import { Pcm16Downsampler, TAKE_SAMPLE_RATE } from './pcm-wav';

export type EngineTier = 'auto' | 'full' | 'lite';

export interface EngineLoadProgress {
  /** 'model' | 'reference' | 'warmup' (Tilawa load stages). */
  stage: string;
  /** 0..1 within the current stage. */
  fraction: number;
  loaded: number;
  total: number;
  fromCache: boolean;
  /** Human-readable size label for the tier being downloaded. */
  tierLabel: string;
}

export interface LoadEngineOptions {
  onProgress?: (p: EngineLoadProgress) => void;
  /** Default 'auto'. */
  tier?: EngineTier;
  /** Cancels the download; loadEngine then rejects with an AbortError. */
  signal?: AbortSignal;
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

export type CoachWordStatus = 'correct' | 'missed' | 'wrong' | 'not-reached' | 'uncertain';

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
}

export interface SessionWordResult extends WordEvent {
  /** What the engine heard at this spot, when it could say (normalised). */
  heard?: string;
}

export interface SessionResult {
  words: SessionWordResult[];
  /** Words heard correctly / words the reciter reached. */
  correctCount: number;
  reachedCount: number;
  missedCount: number;
  /**
   * Words the checker flagged and then doubted, or flagged where the
   * alignment is too weak to trust — shown neutrally as "uncertain",
   * never as a definite error and never in the mistake log.
   * (Phase 1, mic upgrade.)
   */
  uncertainCount: number;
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
 * buffer covers it. 15 s bounds the queued backlog. Sliding window
 * since mic round 2 (2026-12-02): the buffer keeps the LAST 15 s,
 * so a start longer than 15 s loses the oldest audio, never the
 * audio just before listen().
 */
export const TAP_BUFFER_MAX_MS = 15000;
/**
 * Shortest buffer worth draining, ms: a warm tap's buffer is ~100–
 * 300 ms of audio, which the first lock's span already recovers — so
 * a sub-500 ms buffer is discarded outright instead of paying the
 * stop + decode round trip (which would cost live audio of its own).
 */
export const TAP_BUFFER_MIN_MS = 500;
/**
 * Longest take the worklet tap records, ms (Phase 2, mic upgrade):
 * 5 minutes of 16 kHz 16-bit PCM is ~9.6 MB — a bound on the
 * in-memory recording, not on the recitation (a single-ayah take
 * never runs this long). Past it the tail is dropped and
 * `truncated` is set; the engine feed is unaffected.
 */
export const TAKE_RECORD_MAX_MS = 300000;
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
export const REANALYSIS_CHUNK_SAMPLES = 16000;
/** Wall-clock budget for the whole re-analysis pass, ms — after this the live result stands as-is. */
export const REANALYSIS_TIMEOUT_MS = 45000;

/** Outcome of the post-stop re-analysis pass for one take (see REANALYSIS_* above). */
export interface ReanalysisReport {
  /** True when the re-analysis pass ran to completion (even when it recovered nothing). */
  ran: boolean;
  /** Why it did not run, when ran=false. */
  skippedReason?: 'no-recording' | 'already-complete' | 'too-short' | 'failed' | 'timed-out';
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
   */
  stop(): Promise<SessionResult>;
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

export interface RecitationEngine {
  readonly tier: string;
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
  /** Release the ONNX session. The model stays in the Cache API. */
  unload(): Promise<void>;
}

const TIER_LABELS: Record<EngineTier, string> = {
  auto: 'about 68 MB (25 MB lite on low-memory phones)',
  full: 'about 68 MB',
  lite: 'about 25 MB',
};

/**
 * Honest human label for an engine load stage (mic round 2, Job 1):
 * the Diagnostics rendering used to be the only place showing the
 * stage at all, and it showed the raw id. All three screens reuse
 * this so the wait reads the same everywhere.
 */
export function stageLabel(stage: string): string {
  switch (stage) {
    case 'model':
      return 'Loading model';
    case 'reference':
      return 'Loading Quran reference';
    case 'warmup':
      return 'Preparing recognition engine';
    default:
      return stage;
  }
}

/**
 * Feature-detect the engine's hard requirements. Returns a plain reason when
 * the coach cannot run the engine on this device/browser, so the UI can fall
 * back to listen + self-mark instead of failing silently.
 */
export function engineSupport(): { supported: boolean; reason?: string } {
  if (typeof window === 'undefined') return { supported: false, reason: 'server' };
  if (!window.isSecureContext) {
    return { supported: false, reason: 'insecure-context' };
  }
  if (!('caches' in window)) {
    return { supported: false, reason: 'no-cache-api' };
  }
  if (typeof WebAssembly !== 'object') {
    return { supported: false, reason: 'no-webassembly' };
  }
  return { supported: true };
}

/** Rough device-memory hint used only to label which tier `auto` will pick. */
export function autoTierLabel(): string {
  if (typeof navigator === 'undefined') return TIER_LABELS.auto;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  if (mem !== undefined && mem < 4) return TIER_LABELS.lite;
  if (mobile && !('gpu' in navigator)) return TIER_LABELS.lite;
  return TIER_LABELS.full;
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
  /** Wall ms tapped so far (tap/grant → now). */
  elapsedMs(): number;
  /**
   * Copy the buffered PCM WITHOUT stopping the tap (Phase 2, mic
   * upgrade): startMic() feeds the opening audio to the engine from
   * this snapshot while the tap keeps running — the same tap is the
   * take recorder, so stopping it here would lose the rest of the
   * take. Null when nothing is buffered yet.
   */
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
const tapBuffers = new WeakMap<PreparedMicCapture, TapBufferController>();

/** The tap worklet: same shape as @tilawa/core's own `tilawa-tap` —
 * copy each 128-frame input block to the main thread. Kept separate
 * (own processor name) so the live take's worklet is untouched. */
const TAP_WORKLET = `registerProcessor("tilawa-tap-buffer", class extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0] && inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
});`;

/** One module load per context: addModule is async, and the tap must
 * start as soon as the stream resolves — re-adding per tap would
 * cost the opening ~50 ms every time. */
const tapWorkletModules = new WeakMap<AudioContext, Promise<void>>();

function startTapBuffer(handle: PreparedMicrophone, context: AudioContext): TapBufferController | null {
  if (typeof AudioWorkletNode === 'undefined' || !context.audioWorklet) return null;
  const blocks: Float32Array[] = [];
  let totalSamples = 0;
  let truncated = false;
  let stopped = false;
  let startedAt: number | null = null;
  let node: AudioWorkletNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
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
    if (node) {
      try { node.port.onmessage = null; } catch { /* ignore */ }
      try { node.disconnect(); } catch { /* ignore */ }
    }
    try { source?.disconnect(); } catch { /* ignore */ }
    node = null;
    source = null;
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
            blocks.push(Float32Array.from(data));
            totalSamples += data.length;
          }
        };
        // Some browsers only pull a worklet that reaches the
        // destination; a muted gain keeps it silent.
        const mute = context.createGain();
        mute.gain.value = 0;
        source.connect(node);
        node.connect(mute);
        mute.connect(context.destination);
        startedAt = Date.now();
        console.log('[tilawa] tap-buffer-started:', JSON.stringify({ wallMs: Math.round(performance.now()), sampleRate: context.sampleRate }));
      } catch (e) {
        console.log('[tilawa] tap-buffer-start-failed:', JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
        disconnect();
      }
    }).catch((e) => {
      console.log('[tilawa] tap-buffer-start-failed:', JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
    });
  }).catch((e) => {
    console.log('[tilawa] tap-buffer-stream-failed:', JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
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
  return { elapsedMs, snapshot, stopTakeRecording, subscribePcm16, discard };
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
 * MICROPHONE SELECTION (mic round 2, capture job).
 *
 * The operating system's default microphone is used unless the user
 * picked one: Tilawa's `prepareMicrophone()` takes no device argument
 * and its constraints carry no deviceId, so the OS default is what a
 * plain prepare gets (a connected headset the user selected in the OS
 * is the default — verified by grep: no deviceId is hardcoded
 * anywhere in app code or in Tilawa's CONSTRAINTS). A user-picked
 * device is prepared here instead, with the SAME constraints
 * (mono, no echo cancellation / noise suppression / AGC) and the
 * same sync-in-tap shape (AudioContext created + getUserMedia
 * started synchronously; the promise resolves after the grant) —
 * so the AudioWorklet pipeline and the 16 kHz conversion are
 * untouched. The selection is module-level so `engine.prepareMicrophone()`
 * (which delegates here) respects it too; screens set it from the
 * stored setting on mount and when the user picks (see
 * components/MicDevicePicker).
 */
let selectedMicDeviceId: string | null = null;

/** The deviceId the next tap will prepare with, or null for the OS default. */
export function getSelectedMicDeviceId(): string | null {
  return selectedMicDeviceId;
}

/** Set the device the next tap prepares with (null = OS default). Never throws. */
export function setSelectedMicDeviceId(deviceId: string | null): void {
  selectedMicDeviceId = deviceId;
  console.log('[tilawa] mic-device-selected:', JSON.stringify({ deviceId: deviceId ? `${deviceId.slice(0, 8)}…` : null }));
}

/**
 * List audio-input devices (enumerateDevices, audioinput only).
 * Never throws; [] when the API is absent. Labels are empty until
 * microphone permission has been granted once — callers must not
 * show a picker they cannot label (see MicDevicePicker).
 */
export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  try {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'audioinput');
  } catch {
    return [];
  }
}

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
  // A user-picked device (capture job): prepare it here with
  // Tilawa's exact constraints + deviceId — Tilawa's own
  // prepareMicrophone() takes no device argument. A device that was
  // unplugged since it was picked fails the stream promise with
  // OverconstrainedError/NotFoundError; listen() then surfaces it
  // as 'not-found' (with its next step) instead of silently falling
  // back to another mic the user did not choose.
  let handle: PreparedMicrophone;
  const deviceId = selectedMicDeviceId;
  if (deviceId && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
    try {
      const context = new AudioContext();
      void context.resume().catch(() => undefined);
      const stream = navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          deviceId: { exact: deviceId },
        },
      });
      stream.catch(() => undefined);
      let released = false;
      handle = {
        context,
        stream,
        release() {
          if (released) return;
          released = true;
          void stream.then((s) => s.getTracks().forEach((t) => t.stop()), () => undefined);
          void context.close().catch(() => undefined);
        },
      };
      console.log('[tilawa] tap-device:', JSON.stringify({ deviceId: `${deviceId.slice(0, 8)}…` }));
    } catch (err) {
      console.log('[tilawa] tap-device-failed:', JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      handle = webModule.prepareMicrophone();
    }
  } else {
    handle = webModule.prepareMicrophone();
  }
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
    () => {
      console.log('[tilawa] tap-stream-granted:', JSON.stringify({ wallMs: Math.round(performance.now()), msSinceTap: Math.round(performance.now()) - tapWallMs }));
    },
    () => {
      console.log('[tilawa] tap-stream-denied:', JSON.stringify({ wallMs: Math.round(performance.now()), msSinceTap: Math.round(performance.now()) - tapWallMs }));
    },
  );
  const buffer = startTapBuffer(handle, handle.context);
  if (buffer) tapBuffers.set(capture, buffer);
  return capture;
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
  const tier: EngineTier = opts.tier ?? 'auto';
  const cached = sharedEnginePromises.get(tier);
  if (cached) {
    sharedEngineRefCount++;
    return cached;
  }
  sharedEngineRefCount++;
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
    const { createTilawa } = web;
    const tilawa: Tilawa = await createTilawa({
      tier,
      signal: opts.signal,
      onProgress: opts.onProgress
        ? (p) =>
            opts.onProgress!({
              stage: p.stage,
              fraction: p.fraction,
              loaded: p.loaded,
              total: p.total,
              fromCache: p.fromCache,
              tierLabel: TIER_LABELS[tier],
            })
        : undefined,
    });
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
      tier: tilawa.model.tier ?? tier,
      modelId: tilawa.model.id,
      modelVersion: tilawa.model.version,
      backend: tilawa.model.backend,
      fallbacks: [...(tilawa.model.fallbacks ?? [])],
      prepareMicrophone(): PreparedMicCapture {
        return prepareMicrophoneStandalone();
      },
      startSession(sessionOpts: StartSessionOptions): RecitationSession {
        return createSession(tilawa, sessionOpts);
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
    if (!warmedEngines.has(engine)) {
      sharedWarmupState = 'warming';
      opts.onProgress?.({
        stage: 'warmup',
        fraction: 0,
        loaded: 0,
        total: 1,
        fromCache: true,
        tierLabel: TIER_LABELS[tier],
      });
      await new Promise((r) => setTimeout(r, 0));
      warmupSession(engine);
      opts.onProgress?.({
        stage: 'warmup',
        fraction: 1,
        loaded: 1,
        total: 1,
        fromCache: true,
        tierLabel: TIER_LABELS[tier],
      });
    }
    return engine;
  })();
  // A failed load must not poison the cache: drop it so a retry
  // re-runs the download instead of re-throwing the same rejection.
  sharedEnginePromises.set(tier, p);
  p.catch(() => {
    if (sharedEnginePromises.get(tier) === p) sharedEnginePromises.delete(tier);
  });
  return p;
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
  const session: TilawaSession = tilawa.startMemorization(
    { surah: opts.surah, fromAyah: opts.fromAyah, toAyah: opts.toAyah },
    { confirm: { after: 'next-word' } },
  );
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
  if (opts.startAyah) {
    const startAyahKey = `${opts.startAyah.surah}:${opts.startAyah.ayah}`;
    const startPos = ayahKeys.indexOf(startAyahKey);
    if (startPos > 0) {
      anchorFloorIndex = orderedIndex.get(ayahFirstWord.get(ayahKeys[startPos - 1])!) ?? 0;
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
  const anchorTracker = new AnchorTracker({ floorIndex: anchorFloorIndex });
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

  const emitWord = (ref: WordRef, status: CoachWordStatus, confidence?: number) => {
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
  const markRangeObserved = (startIdx: number, endIdx: number, confidence: number, timeMs: number) => {
    for (let i = startIdx; i <= endIdx; i++) {
      const k = orderedKeys[i];
      if (observed.has(k)) continue;
      observed.set(k, { confidence, timeMs, state: 'locked' });
      orderOfKey.set(k, order++);
      // Phase 1: an uncertain word (checker flagged, then doubted)
      // never lights green — like a flagged word, it stays amber.
      if (!flagged.has(k) && !uncertainFlags.has(k) && opts.onWord) {
        const entry = expectedByKey.get(k);
        if (entry) {
          const [s, a, w] = k.split(':').map(Number);
          opts.onWord({
            wordIndex: entry.refWord.index,
            surah: s,
            ayah: a,
            word: w,
            status: 'correct',
            confidence,
            display: entry.refWord.display,
            displayIndex: displayIndexFor(s, a, w),
          });
        }
      }
    }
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
  ): { startIndex: number; endIndex: number } | null => {
    const qualifying = preLockAmbiguous.filter(
      (a) =>
        a.confidence >= ANCHOR_MIN_CONFIDENCE &&
        a.per <= maxPer &&
        a.cost <= maxCost,
    );
    if (qualifying.length < 2) return null;
    const start = Math.max(Math.min(...qualifying.map((a) => a.spanStartIdx)), anchorFloorIndex);
    const covered = new Set<number>();
    for (const a of qualifying) {
      for (let i = Math.max(a.spanStartIdx, start); i <= a.spanEndIdx; i++) covered.add(i);
    }
    let end = start - 1;
    while (covered.has(end + 1)) end++;
    if (end - start + 1 < minWords) return null;
    return { startIndex: start, endIndex: end };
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
   * Phase 1 (mic upgrade) — confidence-gated feedback: a word is a
   * definite error ONLY on a confirmed flag that applies (at/after the
   * anchor, or a standing pre-anchor skip). Anything the checker
   * doubted becomes "uncertain" instead of silently clearing:
   *  - `resolved` / `uncertain` after a confirmed flag: the flag is
   *    removed from `flagged` and the word moves to `uncertainFlags`
   *    (live: amber, not green — the checker first said something was
   *    wrong, then doubted it, so the word is not definitely right).
   *  - `confirmed` for a word BEFORE the anchor that does not stand
   *    (see preAnchorFlagStands): the alignment there is too weak to
   *    say WHICH word was wrong, but the event is real evidence — it
   *    is kept in `uncertainFlags`, never dropped, never red.
   * A flag for a word BEFORE the anchor that DOES stand is a definite
   * skip and is applied as before. `emitLive` false records the flag
   * for buildResult() without re-emitting it (stop-time flush — the UI
   * is already showing the final result by then).
   */
  const applyCheckerEvent = (ev: CheckerEvent, emitLive = true) => {
    const key = wordKey(ev.location);
    const idx = orderedIndex.get(key);
    const beforeAnchor = idx !== undefined && anchorIndex !== null && idx < anchorIndex;
    if (ev.state === 'confirmed') {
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
      if (emitLive) {
        emitWord(
          ev.location,
          ev.errorClass === 'wrong_word' ? 'wrong' : 'missed',
          ev.confidence,
        );
      }
      return;
    }
    if (ev.state === 'resolved' || ev.state === 'uncertain') {
      // Self-correction or doubt after a flag: the word is uncertain,
      // never silently cleared back to 'correct'. No applied flag for
      // this event id means nothing to convert — a pre-anchor
      // confirmed flag already sits in uncertainFlags (see above) and
      // a resolved event leaves it uncertain.
      if (flagged.get(key)?.id === ev.id) {
        flagged.delete(key);
        uncertainFlags.set(key, ev);
        if (emitLive) emitWord(ev.location, 'uncertain', ev.confidence);
      }
    }
  };

  /** Flush buffered checker events now the anchor is known. */
  const flushPendingCheckerEvents = (emitLive = true) => {
    if (anchorIndex === null) return;
    const pending = pendingCheckerEvents.splice(0);
    for (const ev of pending) applyCheckerEvent(ev, emitLive);
  };

  session.subscribe((event: EngineEvent) => {
    if (event.type === 'position') {
      const ev = event as PositionEvent;
      positionEvents++;
      // Tracker lag (mic perfection, 2026-11-27): how far behind real
      // time the tracker is running. The session clock counts audio
      // delivered, including any tap buffer fed before listen(), so
      // the buffer's length is added back to the wall clock.
      if (listenStartWallMs !== null) {
        const lag = Math.round(performance.now() - listenStartWallMs + preListenAudioMsRef - ev.timeMs);
        if (firstLockLagMs === null && ev.state === 'locked') firstLockLagMs = lag;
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
        anchorIndex = headCertified && headCertifiedRange !== null
          ? headCertifiedRange.startIndex
          : firstLockSpan !== null
            ? Math.max(firstLockSpan.startIndex, anchorFloorIndex)
            : anchorTracker.anchor;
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
            if (spanClean) {
              const start = Math.max(spanStartIdx, anchorFloorIndex);
              if (start <= spanEndIdx) {
                firstLockSpan = { startIndex: start, endIndex: spanEndIdx };
                markRangeObserved(start, spanEndIdx, best.confidence, ev.timeMs);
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
            markRangeObserved(cover.startIndex, cover.endIndex, best.confidence, ev.timeMs);
            if (firstLockSpanStartIndex !== null && firstLockSpanStartIndex > cover.endIndex + 1) {
              acquisitionGap = { startIndex: cover.endIndex + 1, endIndex: firstLockSpanStartIndex - 1 };
            }
          }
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
      if (ev.state === 'locked' && !observed.has(key)) {
        observed.set(key, { confidence: best.confidence, timeMs: ev.timeMs, state: ev.state });
        orderOfKey.set(key, order++);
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
        (anchorIndex === null || idx === undefined || idx >= anchorIndex)
      ) {
        emitWord(best.word, 'correct', best.confidence);
      }
    } else if (event.type === 'checker') {
      const ev = event as CheckerEvent;
      if (anchorIndex === null) {
        // Anchor not known yet — buffer. A flag fired now may be about
        // words the reciter never attempted (the tracker is still
        // finding where he started). Flushed once the anchor is known,
        // or silently at stop() with the fallback anchor.
        pendingCheckerEvents.push(ev);
        return;
      }
      applyCheckerEvent(ev);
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
          if (!observed.has(k)) {
            observed.set(k, { confidence: ANCHOR_MIN_CONFIDENCE, timeMs: 0, state: 'ambiguous' });
            orderOfKey.set(k, order++);
          }
        }
      }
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
    let correctCount = 0;
    let missedCount = 0;
    let reachedCount = 0;
    let uncertainCount = 0;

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
        status = flag.errorClass === 'wrong_word' ? 'wrong' : 'missed';
      } else if (beforeAnchor) {
        // Never attempted — the anchor grace BEATS a checker flag — with
        // two Phase 1 exceptions: a trusted lock observed before the
        // anchor counts (see preAnchorObserved above), and a flag the
        // checker doubted is reported as uncertain, never dropped.
        if (preAnchorObserved) status = 'correct';
        else if (uncertainFlags.has(key)) status = 'uncertain';
        else status = 'not-reached';
      } else if (uncertainFlags.has(key)) {
        // The checker flagged this word and then doubted it
        // (`resolved` / `uncertain`), or flagged it where the alignment
        // is too weak to trust: neutral, never a definite error.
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
      if (status === 'correct') correctCount++;
      if (status === 'missed') missedCount++;
      if (status === 'uncertain') uncertainCount++;
      words.push({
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
      cover: cover !== null
        ? `${orderedKeys[cover.startIndex]}..${orderedKeys[cover.endIndex]}`
        : null,
      headCertified,
      acquisitionGap: acquisitionGap !== null
        ? `${orderedKeys[acquisitionGap.startIndex]}..${orderedKeys[acquisitionGap.endIndex]}`
        : null,
      firstLockSpanDirty: firstLockSpanDirty !== null
        ? `${orderedKeys[firstLockSpanDirty.startIndex]}..${orderedKeys[firstLockSpanDirty.endIndex]}`
        : null,
      ambiguousFallback,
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
      uncertainCount,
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
      mistakes: session.mistakes().filter((m) => {
        const idx = orderedIndex.get(wordKey(m.location));
        return idx === undefined || anchorIndex === null || idx >= anchorIndex || (idx !== undefined && preAnchorFlagStands(m, idx));
      }),
      durationMs: session.now(),
      takeRecording,
      firstLock: firstLockDetail,
      latency,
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
  const applyPostStopReanalysis = async (live: SessionResult): Promise<SessionResult> => {
    const report: ReanalysisReport = {
      ran: false,
      upgradedKeys: [],
      reanalysisCorrectCount: 0,
      reanalysisUnclear: false,
      durationMs: 0,
    };
    const withReport = (r: SessionResult): SessionResult => ({ ...r, reanalysis: report });
    if (!takeRecording || takeRecording.samples.length === 0) {
      report.skippedReason = 'no-recording';
      console.log('[tilawa] reanalysis-skipped:', JSON.stringify({ reason: 'no-recording' }));
      return withReport(live);
    }
    const upgradable = live.words.some((w) => w.status === 'not-reached' || w.status === 'uncertain');
    if (!upgradable) {
      report.skippedReason = 'already-complete';
      console.log('[tilawa] reanalysis-skipped:', JSON.stringify({ reason: 'already-complete', correct: live.correctCount, total: live.words.length }));
      return withReport(live);
    }
    const startedMs = Math.round(performance.now());
    try {
      const re = await withTimeout(
        runPostStopReanalysis(tilawa, opts, takeRecording.samples, takeRecording.sampleRate),
        REANALYSIS_TIMEOUT_MS,
      );
      report.durationMs = Math.round(performance.now()) - startedMs;
      if (!re) {
        report.skippedReason = 'timed-out';
        console.log('[tilawa] reanalysis-skipped:', JSON.stringify({ reason: 'timed-out', ms: report.durationMs }));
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
          const elapsedMs = tapBuffer.elapsedMs();
          // Job 0: buffer ms actually snapshotted vs elapsedMs — the
          // gap is audio the worklet had not delivered yet (or that
          // the sliding window dropped from the head).
          const snapPeek = tapBuffer.snapshot();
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
            const snap = tapBuffer.snapshot();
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
      if (preparedContext && preparedContext.state === 'suspended') {
        await preparedContext.resume().catch(() => undefined);
      }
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
        mic = null;
        // session.end() drains the listener and decides open
        // mistakes; pushes after it reject (SessionEndedError).
        await session.end().catch(() => undefined);
        const result = buildResult();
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
    stop(): Promise<SessionResult> {
      if (stopPromise) return stopPromise;
      stopped = true;
      stopPromise = (async () => {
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
        if (mic) {
          await mic.stop();
          mic = null;
        } else {
          await session.end();
        }
        const liveResult = buildResult();
        return applyPostStopReanalysis(liveResult);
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
      session.dispose();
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
): Promise<SessionResult | null> {
  const feedSamples = Math.min(
    audio.length,
    Math.floor((REANALYSIS_MAX_MS / 1000) * sampleRate),
  );
  if (feedSamples < Math.floor((TAKE_RECORD_MIN_MS / 1000) * sampleRate)) return null;
  // Silent session: same passage, no live callbacks — nothing in this
  // pass may light a word or move the UI; it only produces a result.
  const quietOpts: StartSessionOptions = {
    surah: opts.surah,
    fromAyah: opts.fromAyah,
    toAyah: opts.toAyah,
    expected: opts.expected,
    startAyah: opts.startAyah,
  };
  const reSession = createSession(tilawa, quietOpts);
  try {
    const float = new Float32Array(feedSamples);
    for (let i = 0; i < feedSamples; i++) float[i] = audio[i] / 32768;
    for (let i = 0; i < feedSamples; i += REANALYSIS_CHUNK_SAMPLES) {
      await reSession.pushAudio(float.subarray(i, i + REANALYSIS_CHUNK_SAMPLES), sampleRate);
    }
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
): { result: SessionResult; upgradedKeys: string[] } {
  const reByKey = new Map(re.words.map((w) => [`${w.surah}:${w.ayah}:${w.word}`, w]));
  const upgradedKeys: string[] = [];
  const words = live.words.map((w) => {
    if (w.status !== 'not-reached' && w.status !== 'uncertain') return w;
    const rw = reByKey.get(`${w.surah}:${w.ayah}:${w.word}`);
    if (!rw || rw.status !== 'correct') return w;
    if ((rw.confidence ?? 0) < REANALYSIS_MIN_CONFIDENCE) return w;
    upgradedKeys.push(`${w.surah}:${w.ayah}:${w.word}`);
    return { ...w, status: 'correct' as const, confidence: rw.confidence };
  });
  let correctCount = 0;
  let reachedCount = 0;
  let missedCount = 0;
  let uncertainCount = 0;
  for (const w of words) {
    if (w.status !== 'not-reached') reachedCount++;
    if (w.status === 'correct') correctCount++;
    if (w.status === 'missed') missedCount++;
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
      uncertainCount,
      unclear: live.unclear && re.unclear,
      noSpeech: live.noSpeech && re.noSpeech,
      trackedElsewhere: live.trackedElsewhere && re.trackedElsewhere,
      anchorIndex: adoptReAnchor ? re.anchorIndex : live.anchorIndex,
      anchorKey: adoptReAnchor ? re.anchorKey : live.anchorKey,
    },
    upgradedKeys,
  };
}

/** Race a promise against a wall-clock budget; null on timeout. The
 * loser keeps running — the caller logs it and keeps the live result. */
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
  if (segments.length === 1) return segments[0];
  const rank: Record<CoachWordStatus, number> = {
    wrong: 4,
    missed: 4,
    correct: 3,
    uncertain: 2,
    'not-reached': 1,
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
      } else if (rank[w.status] > rank[prev.status]) {
        byKey.set(key, { ...w, confidence: w.confidence ?? prev.confidence });
      }
    }
  }
  const words = order.map((k) => byKey.get(k)!);
  let correctCount = 0;
  let reachedCount = 0;
  let missedCount = 0;
  let uncertainCount = 0;
  for (const w of words) {
    if (w.status !== 'not-reached') reachedCount++;
    if (w.status === 'correct') correctCount++;
    if (w.status === 'missed') missedCount++;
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
    uncertainCount,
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
  };
}
