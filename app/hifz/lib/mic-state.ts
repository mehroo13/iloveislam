/**
 * app/hifz/lib/mic-state.ts — ONE shared mic state model for the coach
 * and the reader (v1.7, audit C1/C2/C3/C6/C11/D-01/D-03/D-04/D-10).
 *
 * Before v1.7 the two screens kept two divergent mic enums, two live
 * `isRecording` values, no generation token, and no shared denied /
 * save-dedupe state — so a trailing timer, a double-tap, or a second
 * stop could mutate a newer take. This module is the single source of
 * truth for:
 *  - take generations (TakeGuard): every async continuation checks
 *    `isCurrent(generation)` before touching state or persisting.
 *  - session-save dedupe: one record per take id, enforced in
 *    lib/session-records.ts (recordCoachSession) and mirrored here
 *    for the in-memory claim check.
 *  - clearing the legacy (v1.7) persistent mic-denied flag, which
 *    bricked the reader after one denial (v1.8 item 1).
 *  - engine-load progress aggregation (B-7): per-stage fractions
 *    combined into one overall fraction that never decreases.
 *  - load-error mapping (B-15): SDK stage/kind -> user copy + the
 *    recovery action that actually fixes it.
 *
 * Pure logic except for the guarded legacy-flag clear below.
 * Testable in Node; no DOM, no React.
 */
import { t as translate } from './i18n';

/** Shared take phases. The screens keep their own MicState strings
 *  for rendering, but both map onto these phases: 'checking' (coach)
 *  and 'processing' (reader) are both `stopping` while the live
 *  drain runs and `refining` while the post-stop re-analysis runs. */
export type MicTakePhase =
  | 'idle'
  | 'preparing'
  | 'requesting'
  | 'listening'
  | 'stopping'
  | 'refining'
  | 'completed'
  | 'cancelled'
  | 'denied'
  | 'error'
  | 'unavailable';

/**
 * Per-take generation token. Stamp a take at start; every async
 * continuation (startMic resolve, monitor install, stop result,
 * completion timer, re-anchor restart) checks isCurrent() first.
 * A stale promise/result must never update a newer take.
 */
export class TakeGuard {
  private generation = 0;

  /** Start a new take; returns its generation id. */
  next(): number {
    this.generation += 1;
    return this.generation;
  }

  /** The current generation (0 = no take yet). */
  get current(): number {
    return this.generation;
  }

  /** True when `id` is still the current take. */
  isCurrent(id: number): boolean {
    return id === this.generation;
  }

  /** Invalidate the current take without starting a new one. */
  invalidate(): void {
    this.generation += 1;
  }
}

/** In-memory claim set: first claim of a session id wins, so a
 *  double stop / double save of one take is a no-op. Process-lifetime
 *  only; the durable dedupe lives in recordCoachSession. */
const claimedSessionIds = new Set<string>();

/** True the first time this id is claimed, false on every repeat. */
export function claimSessionId(id: string): boolean {
  if (claimedSessionIds.has(id)) return false;
  claimedSessionIds.add(id);
  return true;
}

/** True when this session id was already claimed in this page. */
export function isSessionIdClaimed(id: string): boolean {
  return claimedSessionIds.has(id);
}

/* ---------------- legacy mic flags (v1.8, items 1+3) ---------------- */

/** v1.7 persisted a denial under this key and the reader then refused
 *  every later mic tap without asking again — one (in v1.7, bogus)
 *  denial bricked the mic until storage was cleared, even after the
 *  user granted the permission in Android Settings. The flag is gone:
 *  every tap asks again (Android shows its dialog when it can and
 *  answers denied at once when it cannot), and Settings copy is shown
 *  only after a genuine denial in that same tap. */
export const MIC_DENIED_KEY = 'ili_mic_denied';

/** v1.7's saved microphone-picker label (item 3: picker removed, the
 *  OS routes capture to the phone mic or a connected handsfree). */
export const LEGACY_MIC_DEVICE_LABEL_KEY = 'ili_mic_device_label';

/** Remove the legacy denied flag + saved-device label so a phone
 *  already carrying them heals on upgrade. Idempotent; never throws.
 *  Runs once on module load (below) and again after a successful
 *  reader take, belt-and-braces. */
export function clearLegacyMicFlags(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(MIC_DENIED_KEY);
    localStorage.removeItem(LEGACY_MIC_DEVICE_LABEL_KEY);
  } catch {
    /* storage failure must never break the mic flow */
  }
}

// Heal already-bricked installs the first time any mic screen loads.
clearLegacyMicFlags();

/** True while a take is actually live (starting, recording or
 *  processing). Playback gates block on THIS only — a denied or idle
 *  mic must never block listening (v1.8 item 5: the reader's terminal
 *  'denied' state made Play say "Stop reciting first" forever). */
export function isLiveMicState(state: string): boolean {
  return state === 'loading' || state === 'requesting' || state === 'recording' || state === 'processing' || state === 'checking';
}

/** v1.9: live-take broadcast for the AdMob banner (hide while
 *  reciting). ReaderScreen's setMic and RecitationCoach's micState
 *  effect call broadcastMicLiveState on every transition; AdBanner
 *  listens for MIC_LIVE_EVENT. `window.__iliMicLive` holds the
 *  current value for a banner that finishes loading mid-take.
 *  Broadcast only — no mic behaviour depends on it. */
export const MIC_LIVE_EVENT = 'ili:mic-live';

export function broadcastMicLiveState(state: string): void {
  try {
    if (typeof window === 'undefined') return;
    const live = isLiveMicState(state);
    (window as unknown as { __iliMicLive?: boolean }).__iliMicLive = live;
    window.dispatchEvent(
      new CustomEvent<{ live: boolean; state: string }>(MIC_LIVE_EVENT, {
        detail: { live, state },
      }),
    );
  } catch {
    /* a listener failure must never break the mic flow */
  }
}

/** True inside the packaged Capacitor app (no browser settings exist
 *  there — denied copy must point at the Android system Settings). */
export function isCapacitorApp(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined'
    );
  } catch {
    return false;
  }
}

/* ---------------- engine-load progress (B-7, agent A contract) ---------------- */

/** The load stages, in the order they run. */
export type LoadStageName = 'model' | 'reference' | 'warmup' | 'done';

export interface AggregatedLoadProgress {
  stage: LoadStageName;
  /** 0..1 within the current stage. */
  stageFraction: number;
  /** 0..1 overall; never decreases across updates. */
  overallFraction: number;
  /** Human-readable size label for the tier being downloaded. */
  tierLabel: string;
  /** Tier actually being downloaded ('full' | 'lite'), when known. */
  tier?: string;
  /** True when the loader fell back to the lite tier. */
  downgraded?: boolean;
  /** True when this stage was served from the on-device cache. */
  fromCache: boolean;
}

/**
 * Weights for the combined bar. The model dominates the download
 * (68 MB full / 25 MB lite), the reference is ~8.5 MB, warmup is
 * local compute. A stage that reports out of order still advances
 * the bar monotonically — the last event never wins over progress
 * already shown.
 */
const STAGE_WEIGHTS: Record<Exclude<LoadStageName, 'done'>, number> = {
  model: 0.55,
  reference: 0.35,
  warmup: 0.1,
};
const STAGE_ORDER: LoadStageName[] = ['model', 'reference', 'warmup', 'done'];

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function asStage(value: unknown): LoadStageName | null {
  if (value === 'model' || value === 'reference' || value === 'warmup' || value === 'done') {
    return value;
  }
  return null;
}

/**
 * Aggregate per-stage progress events into one monotonic bar.
 * Accepts BOTH shapes defensively: agent A's contract
 * ({ stage, stageFraction, overallFraction, tier, tierLabel,
 * downgraded }) and the current loader shape ({ stage, fraction,
 * loaded, total, fromCache, tierLabel }) — never invents a third
 * shape. When the loader already supplies overallFraction, it is
 * honoured (clamped to never decrease); otherwise it is computed
 * from the per-stage weights.
 */
export function createLoadProgressTracker() {
  const perStage = new Map<LoadStageName, number>();
  let overall = 0;
  let last: AggregatedLoadProgress = {
    stage: 'model',
    stageFraction: 0,
    overallFraction: 0,
    tierLabel: '',
    fromCache: false,
  };

  function update(p: unknown): AggregatedLoadProgress {
    const ev = (p ?? {}) as Record<string, unknown>;
    const stage = asStage(ev.stage) ?? last.stage;
    const stageFraction = clamp01(
      typeof ev.stageFraction === 'number'
        ? ev.stageFraction
        : typeof ev.fraction === 'number'
          ? ev.fraction
          : 0,
    );
    perStage.set(stage, Math.max(perStage.get(stage) ?? 0, stageFraction));
    // Completed weight of every stage before this one + this stage's
    // share. A 'done' event completes the bar.
    let computed = 0;
    for (const s of STAGE_ORDER) {
      if (s === 'done') break;
      if (s === stage) {
        computed += STAGE_WEIGHTS[s] * (perStage.get(s) ?? 0);
        break;
      }
      computed += STAGE_WEIGHTS[s] * (perStage.get(s) ?? 0);
    }
    if (stage === 'done') computed = 1;
    const supplied =
      typeof ev.overallFraction === 'number' ? clamp01(ev.overallFraction) : null;
    // Trust the loader's own overall fraction when it supplies one,
    // but never let the bar move backwards.
    overall = Math.max(overall, supplied ?? computed, computed);
    if (stage === 'done') overall = 1;
    const tierLabel =
      typeof ev.tierLabel === 'string' && ev.tierLabel ? ev.tierLabel : last.tierLabel;
    last = {
      stage,
      stageFraction,
      overallFraction: overall,
      tierLabel,
      ...(typeof ev.tier === 'string' ? { tier: ev.tier } : {}),
      ...(typeof ev.downgraded === 'boolean' ? { downgraded: ev.downgraded } : {}),
      fromCache: ev.fromCache === true,
    };
    return last;
  }

  function snapshot(): AggregatedLoadProgress {
    return last;
  }

  function reset(): void {
    perStage.clear();
    overall = 0;
    last = { stage: 'model', stageFraction: 0, overallFraction: 0, tierLabel: '', fromCache: false };
  }

  return { update, snapshot, reset };
}

/* ---------------- load-error mapping (B-15) ---------------- */

export type LoadErrorAction = 'retry' | 'clear-cache' | 'free-space' | 'check-connection' | 'retry-later';

export interface LoadErrorCopy {
  /** Headline shown to the user. */
  title: string;
  /** The recovery action that actually fixes it. */
  action: LoadErrorAction;
  /** Short action label for the button. */
  actionLabel: string;
  /** The asset that failed, when the error names one ('model' | 'reference'). */
  asset?: 'model' | 'reference';
  /** Technical detail line (kept small, as before). */
  detail: string;
}

function errorText(err: unknown): string {
  const parts: string[] = [];
  const e = err as { name?: unknown; message?: unknown; stage?: unknown; kind?: unknown; cause?: unknown } | null;
  if (e && typeof e.name === 'string') parts.push(e.name);
  if (e && typeof e.message === 'string') parts.push(e.message);
  const cause = e?.cause as { name?: unknown; message?: unknown } | undefined;
  if (cause && typeof cause.message === 'string') parts.push(cause.message);
  if (cause && typeof cause.name === 'string') parts.push(cause.name);
  return parts.join(' ');
}

/**
 * Map a loader failure to user-facing copy. Reads the SDK error
 * classes agent A surfaces: .stage ('model' | 'reference') and
 * .kind ('network' | 'storage' | 'integrity' | 'provider' |
 * 'unknown') plus a nested cause — and falls back to name/message
 * heuristics for errors raised before that contract lands. A quota
 * failure must never again tell the user to "check your connection".
 */
export function describeLoadError(err: unknown): LoadErrorCopy {
  const e = (err ?? {}) as { stage?: unknown; kind?: unknown; name?: unknown; message?: unknown; cause?: unknown };
  const stage = typeof e.stage === 'string' ? e.stage : null;
  const kind = typeof e.kind === 'string' ? e.kind : null;
  const text = errorText(err).toLowerCase();
  const asset: 'model' | 'reference' | undefined =
    stage === 'reference' ? 'reference' : stage === 'model' ? 'model' : undefined;
  const assetName = translate(asset === 'reference' ? 'mic.load.assetReference' : asset === 'model' ? 'mic.load.assetModel' : 'mic.load.assetChecker');
  const detail =
    err instanceof Error ? `${err.name}: ${err.message}` : `stage=${stage ?? 'unknown'} ${String(err)}`;

  if (
    kind === 'integrity' ||
    /integrity|checksum|corrupt|bad bytes|json\.parse|unexpected token/.test(text)
  ) {
    return {
      title: translate('mic.load.damaged').replace('{asset}', assetName),
      action: 'clear-cache',
      actionLabel: translate('coach.retryDownload'),
      asset,
      detail,
    };
  }
  if (kind === 'storage' || /quota|storage|out of space|not enough space|cache api/.test(text)) {
    return {
      title: translate('mic.load.storage'),
      action: 'free-space',
      actionLabel: translate('coach.tryAgain'),
      asset,
      detail,
    };
  }
  if (kind === 'provider' || /no onnxruntime-web provider|provider|webgpu|wasm/.test(text)) {
    return {
      title: translate('mic.load.provider'),
      action: 'retry-later',
      actionLabel: translate('coach.tryAgain'),
      asset,
      detail,
    };
  }
  if (kind === 'network' || /network|failed to fetch|fetch failed|offline|cdn|econn|timeout|timed out/.test(text)) {
    return {
      title: translate('mic.load.network').replace('{asset}', assetName),
      action: 'check-connection',
      actionLabel: translate('coach.tryAgain'),
      asset,
      detail,
    };
  }
  return {
    title: translate('mic.load.generic'),
    action: 'retry',
    actionLabel: translate('coach.tryAgain'),
    asset,
    detail,
  };
}

/** Stop-phase labels (D-03): the two stages of "Checking…" split
 *  so the user can tell finishing the last second of audio from
 *  re-checking the recording. */
export type StopStage = 'flushing' | 'refining';

export function stopStageLabel(stage: StopStage, reanalysisTotalMs?: number): string {
  if (stage === 'flushing') return translate('mic.stop.flushing');
  if (typeof reanalysisTotalMs === 'number' && reanalysisTotalMs > 60000) {
    return translate('mic.stop.refiningLong');
  }
  return translate('mic.stop.refining');
}
