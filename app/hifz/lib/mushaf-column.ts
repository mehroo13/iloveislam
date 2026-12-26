/* Reader column geometry (website v6.2, desktop layout fix).
 *
 * The reader's content width was capped at 520px (phone width)
 * while <main> spans the full window, and the page section was
 * offset only within that 520px box — so on desktop the Mushaf
 * sat at the extreme left (~40% of a 2048px window) while the
 * footer controls were already centred in a 760px column
 * (globals.css .reader-footer-safe .safe-area-x). One column
 * width now drives page, toolbar, header and footer: the full
 * container width on phones (Fit stays edge-to-edge), capped at
 * the footer's existing 760px column on larger screens, centred
 * by auto margins — no hard-coded side margins anywhere.
 */
export const READER_COLUMN_MAX_PX = 760;

export function readerColumnWidth(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 390;
  return Math.min(containerWidth, READER_COLUMN_MAX_PX);
}

/** Distance from the container's left edge to the column's left
 *  edge (0 on phones, where the column is the container). */
export function readerColumnOffset(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 0;
  return Math.max(0, (containerWidth - readerColumnWidth(containerWidth)) / 2);
}
