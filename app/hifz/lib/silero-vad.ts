/**
 * app/hifz/lib/silero-vad.ts — Silero VAD (v5) as a silence/pause HINT
 * ONLY (Phase 3, mic upgrade §4.2-4, §4.4 row 6).
 *
 * WHAT IT IS: a "listening / paused" indicator for the coach and the
 * reader, plus optional pause markers for the take. It is fed the SAME
 * 16 kHz PCM stream Tilawa gets — the worklet tap's downsampled blocks
 * (lib/tilawa.ts `subscribeTakePcm16`) — so it hears exactly what the
 * model hears. It runs entirely on-device (ONNX Runtime Web, same
 * runtime Tilawa uses); no audio leaves the phone, no server-side
 * processing, no new paid API.
 *
 * WHAT IT IS NOT — the hard rule from REPORT §4.1-4: manual Stop
 * stays authoritative. `onSpeechEnd` NEVER stops or truncates the
 * Tilawa session, never auto-submits a take, never gates audio. The
 * VAD only drives the indicator and the pause markers. If it fails
 * to load, or inference throws mid-take, the take carries on without
 * it — the state becomes 'unavailable' and the UI hides the pill.
 *
 * WHY NOT MicVAD: `MicVAD` (the wrapper's ready-made class) opens its
 * OWN getUserMedia capture in `start()` — a second concurrent mobile
 * capture competing with the take's. Instead this module composes the
 * same pieces MicVAD is built from — the exported `FrameProcessor`
 * plus the `Silero` v5 model (deep import: the package has no
 * "exports" map, so the shipped `dist/models` files are importable;
 * pinned here to the exact file, not to the package index) — and
 * feeds them 512-sample frames from the tap itself.
 *
 * TIMING (Quranic pauses, not chat pauses): `redemptionMs` is 5000
 * — several seconds, because Quranic pauses and long madd exceed the
 * 1.4 s default. A 2–4 s pause between ayahs must NOT flip the
 * indicator to "paused" mid-recitation. `preSpeechPadMs` is 1000 so
 * an onset straddling a frame boundary is never clipped from a pause
 * marker. `minSpeechMs` stays at the 400 ms default: a single loud
 * transient is not speech.
 *
 * MODEL (pinned): `public/vad/silero_vad_v5.onnx`, the v5 file
 * shipped in `@ricky0123/vad-web@0.0.31` `dist/` — 2,327,524 bytes,
 * sha256 2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f.
 * Self-hosted, same-origin: the fetch needs no CDN and no CSP change
 * (connect-src already allows 'self'). The ONNX runtime's wasm files
 * come from the same tilawa.dev runtime host Tilawa itself loads its
 * ORT wasm from — that host is already in script-src AND connect-src,
 * so no policy change. (The previous jsDelivr URL was blocked live:
 * the `.mjs` is fetched as a module script, governed by script-src,
 * where jsDelivr is NOT listed — it is only in connect-src. Phase 5
 * live verification, 2026-12-01: "[SileroVad] load failed — no
 * available backend found", and the indicator never appeared, even
 * though the Node harness passed. Do not move this back to a CDN
 * host that is not in script-src.)
 * Licences re-verified at install time (2026-12-01): wrapper ISC
 * (`package.json` "license", upstream repo LICENSE on master);
 * v5 model weights MIT (Silero Team, in the wrapper repo's LICENSE
 * and in snakers4/silero-vad LICENSE). The npm package ships NO
 * LICENSE file — the verification rests on those two upstream files,
 * recorded in THIRD-PARTY-NOTICES.md. The wrapper README's
 * "CC BY-NC" badge text is stale and wrong.
 */

/** Same-origin URL of the pinned v5 model file (public/vad/). */
export const SILERO_VAD_MODEL_URL = '/vad/silero_vad_v5.onnx';
/** sha256 of the pinned file, for the notices file + future audits. */
export const SILERO_VAD_MODEL_SHA256 =
  '2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f';
/** Silero v5 frame: 512 samples at 16 kHz = 32 ms. */
export const SILERO_VAD_FRAME_SAMPLES = 512;
/**
 * Silence after speech before a segment ends (ms). Several seconds:
 * Quranic pauses and long madd exceed the 1.4 s default.
 */
export const SILERO_VAD_REDEMPTION_MS = 5000;
/** Audio prepended to a finished segment (ms) so onsets are not clipped. */
export const SILERO_VAD_PRE_SPEECH_PAD_MS = 1000;
/** Speech probability above this counts as speech (vad-web default). */
export const SILERO_VAD_POSITIVE_THRESHOLD = 0.3;
/** Speech probability below this counts as silence (vad-web default). */
export const SILERO_VAD_NEGATIVE_THRESHOLD = 0.25;
/** A segment shorter than this is a misfire, not speech (vad-web default). */
export const SILERO_VAD_MIN_SPEECH_MS = 400;
/**
 * Where the ONNX runtime's wasm files are fetched from. This MUST be a
 * host in CSP script-src: the runtime loads its `*.jsep.mjs` as a module
 * script, so connect-src alone does NOT cover it. This is the SAME
 * location Tilawa loads its own ORT wasm from (`@tilawa/core` web
 * adapter: `${assetBase}runtime/ort/${ortVersion}/`), so both features
 * share one host and one `ort.env.wasm.wasmPaths` value — no fight over
 * the shared runtime. The version is derived from the bundled runtime
 * at load time (see load()); this constant is only the fallback when
 * the version string is unavailable, and MUST match the pinned
 * `onnxruntime-web` in package.json (1.30.0).
 */
export const SILERO_VAD_WASM_BASE_URL = 'https://tilawa.dev/v1/runtime/ort/1.30.0/';

/** UI state of the silence hint. 'paused' only after real silence (see redemption above). */
export type SileroVadUiState = 'loading' | 'listening' | 'speaking' | 'paused' | 'unavailable';

/** One detected speech segment, on the take's audio clock (ms from the first fed sample). */
export interface SpeechSegment {
  startMs: number;
  endMs: number;
}

export interface SileroVadEvent {
  type: 'state' | 'segment';
  state: SileroVadUiState;
  /** Set on 'segment' events: the speech segment that just ended. */
  segment?: SpeechSegment;
}

/**
 * Pure frame chunking (unit-testable in Node, no DOM, no model):
 * append 16 kHz Int16 samples to the pending tail and pull out whole
 * 512-sample Float32 frames. Returns the frames and the leftover tail
 * (0–511 samples) to carry into the next call. The caller converts
 * Int16 → Float32 (-1..1) here so the live path and the test path
 * share the exact conversion.
 */
export function chunkPcm16ToFrames(
  samples: Int16Array,
  pending: Float32Array,
): { frames: Float32Array[]; pending: Float32Array } {
  const joined = new Float32Array(pending.length + samples.length);
  joined.set(pending, 0);
  for (let i = 0; i < samples.length; i++) joined[pending.length + i] = samples[i] / 32768;
  const frames: Float32Array[] = [];
  let offset = 0;
  while (joined.length - offset >= SILERO_VAD_FRAME_SAMPLES) {
    frames.push(joined.slice(offset, offset + SILERO_VAD_FRAME_SAMPLES));
    offset += SILERO_VAD_FRAME_SAMPLES;
  }
  return { frames, pending: joined.slice(offset) };
}

/** Model + frame-processor types, imported as types only (erased at runtime). */
type VadFrameProcessor = import('@ricky0123/vad-web').FrameProcessor;
type VadModel = import('@ricky0123/vad-web/dist/models').Model;

/**
 * Streaming Silero VAD over the tap's 16 kHz PCM. Load lazily
 * (dynamic imports only — the model + ONNX runtime never enter the
 * first-paint bundle); feed() is safe before load() finishes (frames
 * queue, bounded — see MAX_PENDING_FRAMES) and safe after destroy().
 */
export class SileroVad {
  private processor: VadFrameProcessor | null = null;
  private model: VadModel | null = null;
  private loadPromise: Promise<void> | null = null;
  private destroyed = false;
  /** Frames queued while the model loads, or while inference is busy. */
  private queue: Promise<void> = Promise.resolve();
  private pending: Float32Array = new Float32Array(0);
  /** Samples fed to the processor so far — the audio clock (ms = samples / 16). */
  private fedSamples = 0;
  private speaking = false;
  private heardSpeech = false;
  private failed = false;
  private segmentStartMs: number | null = null;
  private readonly segments: SpeechSegment[] = [];
  /** Cap on queued audio while the model loads (~30 s): a hint may drop old audio, never block the take. */
  private static readonly MAX_PENDING_FRAMES = 900;

  constructor(private readonly onEvent: (e: SileroVadEvent) => void) {}

  /** Current UI state (see SileroVadUiState). */
  get state(): SileroVadUiState {
    if (this.failed) return 'unavailable';
    if (!this.processor) return 'loading';
    if (this.speaking) return 'speaking';
    return this.heardSpeech ? 'paused' : 'listening';
  }

  /** Speech segments that have ended, oldest first (a copy). */
  get speechSegments(): SpeechSegment[] {
    return [...this.segments];
  }

  /** Pauses between speech segments so far (gaps, not segments). */
  get pauseCount(): number {
    return Math.max(0, this.segments.length - 1);
  }

  private emitState(): void {
    this.onEvent({ type: 'state', state: this.state });
  }

  /**
   * Load the model. Idempotent — concurrent calls share one load.
   * On failure the state becomes 'unavailable' (the take carries on
   * without the hint) and the error is logged, never thrown to the take.
   */
  load(): Promise<void> {
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = (async () => {
      try {
        const [{ FrameProcessor, Message }, { Silero }, ort] = await Promise.all([
          import('@ricky0123/vad-web'),
          import('@ricky0123/vad-web/dist/models'),
          import('onnxruntime-web'),
        ]);
        if (this.destroyed) return;
        // The runtime's wasm files come from the same place Tilawa loads
        // its own ORT wasm from (see SILERO_VAD_WASM_BASE_URL) — never
        // jsDelivr: the .mjs is a module script, governed by script-src,
        // where jsDelivr is not listed. Derive the version from the
        // bundled runtime so an onnxruntime-web upgrade stays in step.
        const ortVersion = (ort.env as { versions?: { web?: string } }).versions?.web;
        // Packaged app: use the SAME bundled ORT pair the lite engine
        // loads (public/tilawa/v2/runtime/ort/<version>/) — never the
        // CDN. The old tilawa.dev/v1 base both broke the hint offline
        // and fought Tilawa over the shared ort.env.wasm.wasmPaths.
        const inApp = typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined';
        const wasmBase = inApp
          ? new URL(`/tilawa/v2/runtime/ort/${ortVersion ?? '1.30.0'}/`, window.location.origin).href
          : ortVersion
            ? `https://tilawa.dev/v1/runtime/ort/${ortVersion}/`
            : SILERO_VAD_WASM_BASE_URL;
        try {
          ort.env.wasm.wasmPaths = wasmBase;
        } catch {
          /* keep the runtime default */
        }
        try {
          ort.env.logLevel = 'error';
        } catch {
          /* keep the runtime default */
        }
        const res = await fetch(SILERO_VAD_MODEL_URL);
        if (!res.ok) throw new Error(`VAD model fetch failed: HTTP ${res.status}`);
        const modelBuffer = await res.arrayBuffer();
        if (this.destroyed) return;
        const model = await Silero.new(ort, () => Promise.resolve(modelBuffer));
        if (this.destroyed) {
          await model.release().catch(() => undefined);
          return;
        }
        this.model = model;
        const processor = new FrameProcessor(model.process, model.reset_state, {
          positiveSpeechThreshold: SILERO_VAD_POSITIVE_THRESHOLD,
          negativeSpeechThreshold: SILERO_VAD_NEGATIVE_THRESHOLD,
          redemptionMs: SILERO_VAD_REDEMPTION_MS,
          preSpeechPadMs: SILERO_VAD_PRE_SPEECH_PAD_MS,
          minSpeechMs: SILERO_VAD_MIN_SPEECH_MS,
          submitUserSpeechOnPause: false,
        }, SILERO_VAD_FRAME_SAMPLES / 16);
        processor.resume();
        this.processor = processor;
        // The handler reads fedSamples at event time: the queue counts
        // a frame as fed BEFORE its inference runs (see enqueueFrame),
        // so at SpeechStart fedSamples/16 is the END of the frame that
        // crossed the threshold — the segment started at most one
        // frame (32 ms) earlier — and at SpeechEnd it is the end of
        // the frame that closed the segment.
        this.handleEvent = (ev: { msg: unknown; audio?: Float32Array }) => {
          if (ev.msg === Message.SpeechStart) {
            // The frame that crossed the threshold ends at fedSamples;
            // the segment started at most one frame (32 ms) earlier.
            this.segmentStartMs = Math.max(0, this.fedSamples / 16 - SILERO_VAD_FRAME_SAMPLES / 16);
            this.speaking = true;
            this.heardSpeech = true;
            this.emitState();
          } else if (ev.msg === Message.SpeechEnd) {
            const endMs = this.fedSamples / 16;
            const segment: SpeechSegment = {
              startMs: this.segmentStartMs ?? Math.max(0, endMs - SILERO_VAD_FRAME_SAMPLES / 16),
              endMs,
            };
            this.segments.push(segment);
            this.segmentStartMs = null;
            this.speaking = false;
            this.emitState();
            this.onEvent({ type: 'segment', state: this.state, segment });
          } else if (ev.msg === Message.VADMisfire) {
            // A sub-400 ms blip: not speech. The speaking latch was
            // never set for it, so there is nothing to clear.
            this.segmentStartMs = null;
            this.speaking = false;
            this.emitState();
          }
          // FrameProcessed (per-frame probabilities) is ignored: the
          // indicator only needs start/end, not a live probability.
        };
        this.emitState();
        // Drain whatever queued while the model loaded (bounded).
        const queued = this.drainQueue;
        this.drainQueue = [];
        for (const frame of queued) this.enqueueFrame(frame);
      } catch (err) {
        console.error('[SileroVad] load failed — take continues without the silence hint', err);
        this.failed = true;
        this.emitState();
      }
    })();
    return this.loadPromise;
  }

  /** Frames fed before load() finished (bounded — see MAX_PENDING_FRAMES). */
  private drainQueue: Float32Array[] = [];
  /** Set in load() once the processor exists. */
  private handleEvent: ((ev: { msg: unknown; audio?: Float32Array }) => void) | null = null;

  private enqueueFrame(frame: Float32Array): void {
    if (this.destroyed || this.failed) return;
    const processor = this.processor;
    const handleEvent = this.handleEvent;
    if (!processor || !handleEvent) {
      // Model still loading: hold the frame (bounded).
      this.drainQueue.push(frame);
      if (this.drainQueue.length > SileroVad.MAX_PENDING_FRAMES) {
        this.drainQueue.splice(0, this.drainQueue.length - SileroVad.MAX_PENDING_FRAMES);
      }
      return;
    }
    this.queue = this.queue
      .then(async () => {
        if (this.destroyed || this.failed) return;
        // Count the frame as fed BEFORE inference: the handler reads
        // fedSamples at event time (see load()).
        this.fedSamples += SILERO_VAD_FRAME_SAMPLES;
        await processor.process(frame, handleEvent);
      })
      .catch((err) => {
        // One bad inference must not kill the take: the hint goes
        // away, the recitation (Tilawa) is untouched.
        console.error('[SileroVad] inference failed — take continues without the silence hint', err);
        this.failed = true;
        this.emitState();
      });
  }

  /**
   * Feed 16 kHz mono Int16 PCM — exactly what Tilawa hears (the tap
   * downsamples the mic to 16 kHz before Tilawa's own resampler, so
   * this is the same audio, not a second capture). Safe to call
   * before load() resolves and after destroy() (both no-op safely).
   * Do not mutate the samples after passing them in.
   */
  feed(samples: Int16Array): void {
    if (this.destroyed || this.failed || samples.length === 0) return;
    const { frames, pending } = chunkPcm16ToFrames(samples, this.pending);
    this.pending = pending;
    for (const frame of frames) this.enqueueFrame(frame);
  }

  /** Stop the hint and release the ONNX session. The take is unaffected. */
  async destroy(): Promise<void> {
    this.destroyed = true;
    this.processor = null;
    this.handleEvent = null;
    this.drainQueue = [];
    this.pending = new Float32Array(0);
    const model = this.model;
    this.model = null;
    if (model) {
      try {
        await model.release();
      } catch {
        /* already released */
      }
    }
  }
}
