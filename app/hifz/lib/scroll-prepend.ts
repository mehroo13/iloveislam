/* Upward-prepend insertion timing (2026-12-29 wobble fix).
 *
 * Scrolling DOWN appends below the viewport: nothing moves.
 * Scrolling UP prepends a page ABOVE the viewport: the reading
 * text is pushed down by a page height (~616-695px measured)
 * until the compensation scroll shift lands. That shift is
 * deferred while a finger/momentum owns the scroll (WebKit drops
 * programmatic writes then), so the page visibly jumps down and
 * snaps back — Mehran's upward wobble. Downward was smooth,
 * upward wobbled, exactly this asymmetry.
 *
 * Fix, narrowly: on engines that cannot take the compensation
 * write synchronously mid-gesture (WebKit/Safari/Firefox), hold
 * the INSERTION — not the fetch — until the scroll settles, then
 * insert + compensate in the same quiet window; the reading
 * position never visibly moves. Chromium takes the write
 * synchronously in the layout effect (before paint), so it keeps
 * inserting immediately.
 *
 * The reverted V6.2 hold wedged loading because it had no
 * deadline and blocked extension indefinitely. This hold always
 * ends: insert at the deadline whatever the gesture state, and
 * cancel (releasing the extension guard; the fetched page stays
 * cached) if the user scrolls back down away from the top.
 */

export type PrependHoldDecision = 'insert' | 'hold' | 'cancel';

/** Chromium applies a layout-effect scrollTo synchronously and
 *  exactly, even mid-gesture. iOS browsers are WebKit whatever
 *  their brand (CriOS/FxiOS carry no Chrome/ token), so they
 *  correctly take the hold path. */
export function chromiumSyncCompensation(userAgent: string): boolean {
  return /\b(?:HeadlessChrome|Chrome|Chromium)\//.test(userAgent);
}

export function prependHoldDecision(args: {
  /** No touch, viewport still ~150ms (compensation can land). */
  settled: boolean;
  /** Previous page data has arrived. */
  fetched: boolean;
  /** Live scrollTop of the reader container. */
  scrollTop: number;
  /** Scrolled back down past this: page above no longer needed. */
  cancelAbovePx: number;
  elapsedMs: number;
  deadlineMs: number;
  /** Finger currently owns the scroll: never force insertion
   *  mid-drag; release + settle inserts. The deadline guards
   *  momentum/settle-detection failure, not a held finger —
   *  holding cannot wedge loading while the user is not
   *  scrolling anywhere else, and scroll-down cancels. */
  touchActive: boolean;
  /** Just released: settle is ~150ms away, wait for it instead
   *  of deadline-inserting into the release frame. */
  msSinceTouchEnd: number;
}): PrependHoldDecision {
  if (args.scrollTop > args.cancelAbovePx) return 'cancel';
  if (!args.touchActive && args.msSinceTouchEnd >= 150 &&
      args.elapsedMs >= args.deadlineMs)
    return 'insert';
  if (args.settled && args.fetched) return 'insert';
  return 'hold';
}
