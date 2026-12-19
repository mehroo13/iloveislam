/**
 * app/hifz/lib/mic-permission.ts — mic permission / format state
 * machine (Phase 2, mic upgrade §4.4 rows 4 + 9).
 *
 * One place that names what went wrong with the microphone and what
 * to do next, so the coach and the reader never invent different
 * copy for the same failure. Pure logic except for the feature probes,
 * which are all guarded — safe to import anywhere, testable in Node.
 *
 * FORMAT PROBING (borrowed idea from React Media Recorder — the
 * library itself is NOT used): MediaRecorder.isTypeSupported() is
 * probed before any replay format is assumed, and no MIME type is
 * ever hardcoded (Safari is AAC-only before 18.4, Opus only from
 * 18.4+). The take itself is recorded as PCM and replayed as WAV,
 * which every browser plays; the probe result is reported honestly
 * when a format is missing instead of failing silently.
 */

import { isCapacitorApp } from './mic-state';
import { t as translate } from './i18n';

/** The explicit mic states the UI can be in. */
export type MicProblem =
  | 'granted'
  | 'denied'
  | 'not-found'
  | 'in-use'
  | 'interrupted'
  | 'unsupported'
  | 'insecure-context'
  | 'unknown';

/**
 * ONE wording per shared mic failure (Phase 4, mic upgrade §3.11):
 * the coach, the reader, and the diagnostics engine test all render
 * these exact strings, so the same failure never reads three ways.
 * The diagnostics *capture* test keeps its own localised diag.*
 * copy (a raw getUserMedia test with its own "run the test again"
 * next step) — only the Tilawa engine-take failures are unified
 * here. The "could not follow" verdict is likewise one string:
 * i18n `coach.unclear`, rendered by coach and reader alike.
 */

/** The engine model could not be loaded (network / CDN / storage). */
export const micLoadError = (): string => translate('mic.loadError');
/** The engine loaded but its session could not be constructed. */
export const micStartError = (): string => translate('mic.startError');
/** The mic itself could not be opened, in plain words. */
export const micUnavailableError = (): string => translate('mic.unavailable');

/**
 * One-line message for a mic problem, in the coach's established
 * wording. `nextStep` (from micProblemForError) is shown under it
 * where the UI has room for two lines.
 */
export function micProblemMessage(problem: MicProblem): string {
  switch (problem) {
    case 'denied':
      // C11 (v1.7): in the packaged app there are no browser settings
      // — the path is the Android system Settings.
      return isCapacitorApp()
        ? translate('mic.deniedApp')
        : translate('mic.deniedDevice');
    case 'not-found':
      return translate('mic.notFound');
    case 'in-use':
      // NotReadableError also covers an OS-level failure to start
      // the device, not only another app holding it — say "may".
      return translate('mic.inUse');
    case 'interrupted':
      return translate('mic.interrupted');
    case 'insecure-context':
      return translate('mic.secure');
    case 'unsupported':
      return translate('mic.unsupportedDevice');
    default:
      return micUnavailableError();
  }
}

/**
 * The raw technical identity of a mic failure, kept alongside the
 * plain copy so a failure always names itself (v1.9). Three phone
 * versions were undiagnosable because the one string that identified
 * the cause (NotReadableError) was discarded at every surface and
 * replaced with generic copy. Reader/coach show `short` in
 * parentheses; Diagnostics shows `technical` in full.
 */
export interface MicErrorDetail {
  /** err.name, when present (e.g. 'MicrophoneError', 'NotReadableError'). */
  name?: string;
  /** Tilawa MicrophoneError reason, when present (e.g. 'unavailable'). */
  reason?: string;
  /** err.cause.name — the original DOMException Tilawa wrapped. */
  causeName?: string;
  /** err.cause.message, trimmed and length-capped. */
  causeMessage?: string;
  /**
   * The one technical name worth a parenthetical in user copy: the
   * cause name if there is one, else the error name (unless it is a
   * generic wrapper name that says nothing). '' when nothing
   * meaningful exists.
   */
  short: string;
  /** Full one-line detail for Diagnostics; never a stack trace. */
  technical: string;
}

export interface MicProblemInfo {
  problem: MicProblem;
  /** What to do next — shown under the error, never a bare failure. */
  nextStep: string;
  /** Raw error identity — never discarded (see MicErrorDetail). */
  detail: MicErrorDetail;
  /**
   * True for a transient capture-open failure (NotReadableError /
   * TrackStartError / AbortError, raw or Tilawa-wrapped): one
   * automatic retry with a fresh prepare is worthwhile. Never true
   * for denied / not-found.
   */
  retryable: boolean;
}

/** Candidate replay mime types, probed in preference order. */
export const REPLAY_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/wav',
] as const;

function nextStepFor(problem: MicProblem): string {
  switch (problem) {
    case 'denied':
      // C11 (v1.7): app-aware — Android system Settings, not "browser
      // settings". Shown only after a genuine denial in the same tap
      // (v1.8 item 1 — no persisted denial gates a later tap).
      return isCapacitorApp()
        ? translate('mic.nextDeniedApp')
        : translate('mic.nextDeniedDevice');
    case 'not-found':
      return translate('mic.nextNotFound');
    case 'in-use':
      return translate('mic.nextInUse');
    case 'interrupted':
      return translate('mic.nextTryAgain');
    case 'insecure-context':
      return translate('mic.secure');
    case 'unsupported':
      return translate('mic.unsupportedDevice');
    default:
      return translate('mic.nextDiagnostics');
  }
}

/**
 * One key (a Tilawa `reason` or a DOMException `name`) → problem, or
 * null when the key names nothing precise ('unavailable', wrapper
 * names, garbage). The SAME mapping is applied to the error itself
 * and to its wrapped cause — see micProblemForError.
 */
function problemForKey(key: string): MicProblem | null {
  switch (key) {
    case 'denied':
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'denied';
    case 'not-found':
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'not-found';
    case 'in-use':
    case 'NotReadableError':
    case 'TrackStartError':
      return 'in-use';
    case 'interrupted':
    case 'AbortError':
      // Capture was interrupted (device taken mid-open, worklet
      // module load aborted, …) — honest copy + retry, not 'unknown'.
      return 'interrupted';
    case 'insecure-context':
    case 'SecurityError':
      // A raw SecurityError means the context may not use the mic.
      // When Tilawa already decided insecure-vs-denied it says so in
      // `reason`, which is checked before the cause is unwrapped.
      return 'insecure-context';
    case 'unsupported':
    case 'TypeError':
      return 'unsupported';
    default:
      return null;
  }
}

/** Transient capture-open failures worth one automatic retry. */
const TRANSIENT_MIC_ERROR_NAMES = new Set([
  'NotReadableError',
  'TrackStartError',
  'AbortError',
]);

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : null;
}

function cleanString(v: unknown, max = 200): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * Extract the raw identity of a mic failure (name / Tilawa reason /
 * cause name + message — whichever exist). Never throws, never
 * includes a stack trace.
 */
export function micErrorDetail(err: unknown): MicErrorDetail {
  const rec = asRecord(err);
  const cause = asRecord(rec?.cause);
  const name = cleanString(rec?.name, 80);
  const reason = cleanString(rec?.reason, 80);
  const causeName = cleanString(cause?.name, 80);
  const causeMessage = cleanString(cause?.message);
  // Generic wrapper names say nothing to a user; the cause name (or a
  // precise raw name) is the one worth showing in parentheses.
  const short =
    causeName ??
    (name && name !== 'Error' && name !== 'MicrophoneError' ? name : '');
  const parts: string[] = [];
  if (name) parts.push(`name=${name}`);
  if (reason) parts.push(`reason=${reason}`);
  if (causeName) {
    parts.push(causeMessage ? `cause=${causeName}: ${causeMessage}` : `cause=${causeName}`);
  } else if (causeMessage) {
    parts.push(`cause message=${causeMessage}`);
  }
  if (!causeMessage) {
    // Raw (unwrapped) errors carry their message on the error itself
    // — Diagnostics must show it too, not only the name.
    const message = cleanString(rec?.message);
    if (message) parts.push(`message=${message}`);
  }
  return {
    name,
    reason,
    causeName,
    causeMessage,
    short,
    technical: parts.length > 0 ? parts.join(', ') : translate('mic.noDetail'),
  };
}

/**
 * Map a mic failure to its state. Accepts Tilawa's MicrophoneError
 * (`reason`) and raw getUserMedia DOMExceptions (name) — both shapes
 * arrive at the call sites. Never throws.
 *
 * FULL CAUSE UNWRAP (v1.9): Tilawa collapses every non-denied
 * capture failure to reason 'unavailable' but keeps the original
 * DOMException as `cause`. The cause name goes through the SAME
 * mapping as a raw error — every family, not only NotFound. The old
 * NotFound-only unwrap is what turned a wrapped NotReadableError
 * (the v1.7–v1.8 phone failure: MODIFY_AUDIO_SETTINGS missing from
 * the manifest) into problem 'unknown' and the generic "Microphone
 * isn't available on this device" copy, hiding the real reason
 * across three versions. The raw detail is always returned too, so
 * even a genuinely unknown failure names itself.
 */
export function micProblemForError(err: unknown): MicProblemInfo {
  const detail = micErrorDetail(err);
  const rec = asRecord(err);
  const cause = asRecord(rec?.cause);
  const nestedCause = asRecord(cause?.cause);
  const candidates = [
    detail.reason,
    detail.name,
    detail.causeName,
    cleanString(nestedCause?.name, 80),
  ];
  let problem: MicProblem = 'unknown';
  for (const key of candidates) {
    if (!key) continue;
    const mapped = problemForKey(key);
    if (mapped) {
      problem = mapped;
      break;
    }
  }
  const retryable = candidates.some(
    (key) => key !== undefined && TRANSIENT_MIC_ERROR_NAMES.has(key),
  );
  return { problem, nextStep: nextStepFor(problem), detail, retryable };
}

/**
 * The one-line user copy for a mic failure: plain words first, the
 * technical name in parentheses at the end, e.g. "The microphone
 * could not be opened. … Try the mic again. (NotReadableError)".
 * Shared by the reader toast and the Diagnostics engine test; the
 * coach renders message + nextStep on separate lines and appends
 * the same parenthetical (see RecitationCoach micErrorFor).
 */
export function micErrorCopy(err: unknown): string {
  const { problem, nextStep, detail } = micProblemForError(err);
  const base = `${micProblemMessage(problem)} ${nextStep}`;
  return detail.short ? `${base} (${detail.short})` : base;
}

/**
 * Start capture, with ONE automatic retry for a transient
 * capture-open failure (NotReadableError / AbortError — device busy
 * or interrupted): the first capture is already released by the
 * failed start, a FRESH capture is prepared, and the start is tried
 * once more before any error is shown. No retry for denied /
 * not-found / anything else, and never a second capture while a
 * take is live (the retry only runs after the first start rejected,
 * i.e. nothing is recording). Returns the capture that actually
 * started, so the caller can point its monitor/refs at it. On
 * failure the (second) error is thrown unchanged for mapping.
 */
export async function startMicWithOneRetry<T>(
  start: (capture: T) => Promise<void>,
  first: T,
  prepareFresh: () => T,
): Promise<T> {
  try {
    await start(first);
    return first;
  } catch (err) {
    if (!micProblemForError(err).retryable) throw err;
    console.log(
      '[mic] transient capture failure, retrying once with a fresh prepare:',
      micErrorDetail(err).technical,
    );
    const fresh = prepareFresh();
    await start(fresh);
    return fresh;
  }
}

/** Feature-detect the mic path before a take starts. Never throws. */
export function probeMicSupport(): { supported: boolean; problem?: MicProblem; message?: string } {
  try {
    if (typeof window === 'undefined') return { supported: false, problem: 'unsupported' };
    if (!window.isSecureContext) {
      return { supported: false, problem: 'insecure-context', message: translate('mic.secure') };
    }
    const mediaDevices =
      typeof navigator !== 'undefined' ? (navigator as Navigator & { mediaDevices?: MediaDevices }).mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
      return { supported: false, problem: 'unsupported', message: translate('mic.noCapture') };
    }
    return { supported: true };
  } catch {
    return { supported: false, problem: 'unknown' };
  }
}

/**
 * Probe which replay mime types this browser's MediaRecorder claims
 * to support. [] when MediaRecorder is absent — the caller must not
 * assume a format then. Never throws.
 */
export function probeReplayFormats(): Array<{ mimeType: string; supported: boolean }> {
  try {
    const MR =
      typeof window !== 'undefined'
        ? (window as unknown as { MediaRecorder?: { isTypeSupported?: (t: string) => boolean } }).MediaRecorder
        : undefined;
    if (!MR || typeof MR.isTypeSupported !== 'function') return [];
    const isTypeSupported = MR.isTypeSupported;
    return REPLAY_MIME_CANDIDATES.map((mimeType) => {
      let supported = false;
      try {
        supported = isTypeSupported.call(MR, mimeType);
      } catch {
        supported = false;
      }
      return { mimeType, supported };
    });
  } catch {
    return [];
  }
}

/** True when this browser can play a WAV recording (the take format). Never throws. */
export function canPlayWav(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const audio = document.createElement('audio');
    if (typeof audio.canPlayType !== 'function') return false;
    const result = audio.canPlayType('audio/wav');
    return result === 'probably' || result === 'maybe';
  } catch {
    return false;
  }
}
