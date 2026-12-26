/**
 * app/hifz/lib/engine-idle-warm.ts — idle warm-up scheduling for the
 * Tilawa engine (v1.16 P1, mic cold-start).
 *
 * Why: v1.16 made the engine fully lazy (first mic tap), which kept
 * ~62 MB of wasm/model/reference off reader load but made the cold
 * first take pay a 14–16 s tap→recording wait in the VM harness,
 * with first-take scores below exact (23/28–28/29 vs 29/29 warm).
 * The fix is NOT eager loading: the engine warms only once the
 * reader is interactive AND the main thread is idle, so reader
 * load, zoom and scroll are never blocked by it, and a tap that
 * lands before the warm finishes still gets the 30 s in-tap buffer
 * plus the honest staged "preparing" toast.
 *
 * Rules (all enforced here / by the caller):
 *  - Never before IDLE_WARM_MIN_DELAY_MS after mount (reader first).
 *  - Runs inside requestIdleCallback when available (timeout-capped
 *    so a busy page still warms eventually); setTimeout fallback.
 *  - Defers while the document is hidden or the user interacted
 *    (pointer/wheel/touch/scroll/key) within the quiet window —
 *    the synchronous first-session construction inside loadEngine
 *    must not land mid-scroll or mid-zoom.
 *  - Lite tier always may warm (bundled in the app, no download).
 *    Full tier warms ONLY when its 68 MB model is already cached —
 *    an idle warm must never start a surprise 68 MB download.
 *  - Data-saver (navigator.connection.saveData) blocks warming a
 *    remote asset base; the bundled in-app copy costs no data.
 *  - One shot per mount; cancel() on unmount. A failed warm is
 *    silent here — the tap path retries through the same loader
 *    and surfaces the real error there.
 */

export const IDLE_WARM_MIN_DELAY_MS = 1800;
export const IDLE_WARM_IDLE_TIMEOUT_MS = 6000;
export const IDLE_WARM_QUIET_MS = 1500;
export const IDLE_WARM_RETRY_MS = 2000;
export const IDLE_WARM_MAX_DEFERS = 30;

export interface IdleWarmDecisionInput {
  tier: 'lite' | 'full';
  /** Full model already in the Cache API (only relevant for full). */
  fullModelCached: boolean;
  /** Whole v6 asset set (model+verifier+reference) already cached.
   * V6.1: on the website the model downloads ONLY on a mic request
   * (41.7 MB first mic download) — an idle warm may load it from
   * cache, never fetch it. In-app bundled assets need no cache. */
  modelCached?: boolean;
  /** Asset base is the bundled in-app copy (no network cost). */
  assetsLocal: boolean;
  saveData: boolean;
  supported: boolean;
  alreadyReadyOrLoading: boolean;
}

export type IdleWarmDecision =
  | { warm: true }
  | { warm: false; reason: 'unsupported' | 'already' | 'full-not-cached' | 'save-data' | 'model-not-cached' };

export function idleWarmDecision(input: IdleWarmDecisionInput): IdleWarmDecision {
  if (!input.supported) return { warm: false, reason: 'unsupported' };
  if (input.alreadyReadyOrLoading) return { warm: false, reason: 'already' };
  if (input.tier === 'full' && !input.fullModelCached) {
    return { warm: false, reason: 'full-not-cached' };
  }
  if (input.saveData && !input.assetsLocal) return { warm: false, reason: 'save-data' };
  // V6.1 website rule: no model download before a mic request.
  // Remote assets warm only when the full set is already cached
  // (zero network); bundled in-app assets always may warm.
  if (!input.assetsLocal && !input.modelCached && !input.fullModelCached) {
    return { warm: false, reason: 'model-not-cached' };
  }
  return { warm: true };
}

export interface IdleWarmEnv {
  now: () => number;
  setTimeout: (cb: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  requestIdleCallback?: (cb: () => void, opts: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
  isHidden: () => boolean;
  /** ms timestamp of the last user interaction, or 0. */
  lastInteractionAt: () => number;
}

/**
 * Schedule `warm` once, at idle. Returns a cancel function.
 * Defers (bounded) while hidden or recently interacted with.
 */
export function scheduleIdleWarm(warm: () => void, env: IdleWarmEnv): () => void {
  let cancelled = false;
  let timer: number | null = null;
  let idleId: number | null = null;
  let defers = 0;

  const clearPending = () => {
    if (timer !== null) env.clearTimeout(timer);
    timer = null;
    if (idleId !== null && env.cancelIdleCallback) env.cancelIdleCallback(idleId);
    idleId = null;
  };

  const attempt = () => {
    timer = null;
    idleId = null;
    if (cancelled) return;
    const quietFor = env.now() - env.lastInteractionAt();
    const busy = env.isHidden() || (env.lastInteractionAt() > 0 && quietFor < IDLE_WARM_QUIET_MS);
    if (busy && defers < IDLE_WARM_MAX_DEFERS) {
      defers++;
      timer = env.setTimeout(queueIdle, IDLE_WARM_RETRY_MS);
      return;
    }
    if (busy) return; // still hidden after max defers: tap path covers it
    warm();
  };

  const queueIdle = () => {
    timer = null;
    if (cancelled) return;
    if (env.requestIdleCallback) {
      idleId = env.requestIdleCallback(attempt, { timeout: IDLE_WARM_IDLE_TIMEOUT_MS });
    } else {
      timer = env.setTimeout(attempt, 0);
    }
  };

  timer = env.setTimeout(queueIdle, IDLE_WARM_MIN_DELAY_MS);

  return () => {
    cancelled = true;
    clearPending();
  };
}
