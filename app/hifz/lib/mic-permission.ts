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

/** The explicit mic states the UI can be in. */
export type MicProblem =
  | 'granted'
  | 'denied'
  | 'not-found'
  | 'in-use'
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
export const MIC_LOAD_ERROR =
  'The checker could not be loaded. Listen still works — check your connection and try the mic again.';
/** The engine loaded but its session could not be constructed. */
export const MIC_START_ERROR = 'The recitation checker failed to start. Please try the mic again.';
/** The mic itself could not be opened, in plain words. */
export const MIC_UNAVAILABLE_ERROR = "Microphone isn't available on this device.";

/**
 * One-line message for a mic problem, in the coach's established
 * wording. `nextStep` (from micProblemForError) is shown under it
 * where the UI has room for two lines.
 */
export function micProblemMessage(problem: MicProblem): string {
  switch (problem) {
    case 'denied':
      return 'Microphone access is blocked. Allow the microphone in your browser settings and try again.';
    case 'not-found':
      return 'No microphone was found on this device.';
    case 'in-use':
      return 'The microphone is already in use by another app or tab.';
    case 'insecure-context':
      return 'The microphone needs a secure (https) connection.';
    case 'unsupported':
      return 'This browser cannot run the on-device checker — Listen still works.';
    default:
      return MIC_UNAVAILABLE_ERROR;
  }
}

export interface MicProblemInfo {
  problem: MicProblem;
  /** What to do next — shown under the error, never a bare failure. */
  nextStep: string;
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
      return 'Allow the microphone in your browser settings, then try again.';
    case 'not-found':
      return 'No microphone was found — check one is connected and try again.';
    case 'in-use':
      return 'Another app or tab is using the microphone — close it and try again.';
    case 'insecure-context':
      return 'The microphone needs a secure (https) connection.';
    case 'unsupported':
      return 'This browser cannot run the on-device checker — Listen still works.';
    default:
      return 'Try the mic again; if it keeps failing, run a mic check in Diagnostics.';
  }
}

/**
 * Map a mic failure to its state. Accepts Tilawa's MicrophoneError
 * (`reason`) and raw getUserMedia DOMExceptions (name) — both shapes
 * arrive at the call sites. Never throws.
 */
export function micProblemForError(err: unknown): MicProblemInfo {
  const reason = (err as { reason?: unknown })?.reason;
  const name = (err as { name?: unknown })?.name;
  const key = typeof reason === 'string' ? reason : typeof name === 'string' ? name : '';
  let problem: MicProblem;
  if (key === 'denied' || key === 'NotAllowedError' || key === 'PermissionDeniedError') {
    problem = 'denied';
  } else if (
    key === 'not-found' ||
    key === 'NotFoundError' ||
    key === 'DevicesNotFoundError' ||
    key === 'OverconstrainedError'
  ) {
    problem = 'not-found';
  } else if (key === 'in-use' || key === 'NotReadableError' || key === 'TrackStartError') {
    problem = 'in-use';
  } else if (key === 'insecure-context' || key === 'SecurityError') {
    problem = 'insecure-context';
  } else if (key === 'unsupported' || key === 'TypeError') {
    problem = 'unsupported';
  } else {
    // Tilawa collapses every non-denied getUserMedia failure to reason
    // 'unavailable' — but it keeps the original DOMException as `cause`
    // (MicrophoneError constructor, @tilawa/core errors.js). A missing
    // device must still say so precisely: unwrap the cause before
    // falling back to the generic copy. (Phase 5, 2026-12-01: a device
    // with no mic showed "Microphone isn't available on this device."
    // instead of the precise "No microphone was found on this device.")
    const causeName = (err as { cause?: { name?: unknown } })?.cause?.name;
    if (
      causeName === 'NotFoundError' ||
      causeName === 'DevicesNotFoundError' ||
      causeName === 'OverconstrainedError'
    ) {
      problem = 'not-found';
    } else {
      problem = 'unknown';
    }
  }
  return { problem, nextStep: nextStepFor(problem) };
}

/** Feature-detect the mic path before a take starts. Never throws. */
export function probeMicSupport(): { supported: boolean; problem?: MicProblem; message?: string } {
  try {
    if (typeof window === 'undefined') return { supported: false, problem: 'unsupported' };
    if (!window.isSecureContext) {
      return { supported: false, problem: 'insecure-context', message: 'The microphone needs a secure (https) connection.' };
    }
    const mediaDevices =
      typeof navigator !== 'undefined' ? (navigator as Navigator & { mediaDevices?: MediaDevices }).mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
      return { supported: false, problem: 'unsupported', message: 'This browser has no microphone capture.' };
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
