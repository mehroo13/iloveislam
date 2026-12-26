/* Upward-prepend insertion timing (website v6.2, wobble fix).
 *
 * V6 widened the upward preload from 400px to two viewport
 * heights and made page fetches cache-first. Together those made
 * the previous page INSERT above the viewport far more often and
 * far sooner — typically while the finger or momentum still owns
 * the scroll. On Chromium the compensation shift applies
 * synchronously in the layout effect, so nothing moves. On
 * WebKit a programmatic scroll write mid-gesture/momentum is
 * dropped, so the compensation is deferred until the scroll
 * settles: the inserted page visibly pushes the reading text
 * down by a page height, then snaps back — the Mushaf "wobble".
 *
 * The fix keeps the fast bidirectional LOADING (the page data is
 * still fetched at two viewport heights) but holds the INSERTION
 * on non-Chromium engines until the scroll has settled, when the
 * compensation write lands in the same quiet window and the
 * reading position never visibly moves. If the user scrolls back
 * down away from the top, the held insertion is cancelled (the
 * fetched page stays cached, so a later approach inserts
 * instantly). Chromium keeps inserting immediately: its
 * synchronous compensation is already stable, and holding there
 * would reintroduce swipe-per-page upward scrolling.
 */

export type PrependInsertDecision = 'insert' | 'hold' | 'cancel';

/** Chromium engines apply the compensation scrollTo synchronously
 *  in a layout effect (see the compensation effect in
 *  ReaderScreen); every other engine takes the deferred path. */
export function chromiumSyncCompensation(userAgent: string): boolean {
  return /\b(?:HeadlessChrome|Chrome|Chromium)\//.test(userAgent);
}

export function prependInsertDecision(args: {
  /** Compensation can be written now (no touch, viewport still). */
  settled: boolean;
  /** Live scrollTop of the reader container. */
  scrollTop: number;
  /** Preload threshold the prepend armed at (px from range top). */
  thresholdPx: number;
  /** Engine compensates synchronously (Chromium). */
  syncCompensation: boolean;
}): PrependInsertDecision {
  if (args.syncCompensation) return 'insert';
  // Scrolled back down away from the top: the page above is no
  // longer needed now; release the range guard so downward
  // extension is not blocked by a stale hold.
  if (args.scrollTop > args.thresholdPx) return 'cancel';
  if (args.settled) return 'insert';
  return 'hold';
}

/** Whether check() may arm an upward prepend (B1 dead-end fix).
 *  The old branch required scrollTop > 0 and ran only from scroll
 *  events, so at the top of the loaded range (deep link / restore
 *  landing, scrollTop = 0) an upward gesture produced no scroll
 *  movement, no check and no prepend — the previous page was
 *  unreachable by scrolling. Exactly 0 is now allowed: the
 *  insertion is held until settled on WebKit and compensated
 *  synchronously on Chromium, so the landing view never moves,
 *  and verifyLanding still sees the same topmost ayah. The
 *  restore-landing guard still applies everywhere except the
 *  scrollTop = 0 dead-end itself. */
export function upwardPrependAllowed(args: {
  scrollTop: number;
  thresholdPx: number;
  rangeStart: number;
  restoring: boolean;
  atLanding: boolean;
  scrollingDown: boolean;
  scrollingUp: boolean;
  stationary: boolean;
  quiet: boolean;
  prevTopNull: boolean;
  /** Wheel-up / swipe-down / scroll-up key within the last second. */
  gestureUpRecent: boolean;
}): boolean {
  if (args.restoring || args.rangeStart <= 1) return false;
  if (args.scrollTop < 0 || args.scrollTop >= args.thresholdPx) return false;
  const atTop = args.scrollTop <= 0;
  if (args.atLanding && !atTop) return false;
  if (atTop && args.gestureUpRecent) return true;
  if (args.scrollingDown) return false;
  return args.scrollingUp || (args.stationary && args.quiet) || args.prevTopNull || atTop;
}
