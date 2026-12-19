// app/hifz/lib/dashboard-tabs.ts — v1.28 (Labs v1.27 adoption 9).
// Dashboard tab keyboard pattern: ArrowLeft/ArrowRight move
// (RTL-aware — in RTL, Left is "next"), Home/End jump to the
// ends. Returns the next index, or null for keys the tablist
// does not handle. Pure.
export function nextTabIndex(
  key: string,
  current: number,
  count: number,
  rtl: boolean,
): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'ArrowRight':
      return (current + (rtl ? -1 : 1) + count) % count;
    case 'ArrowLeft':
      return (current + (rtl ? 1 : -1) + count) % count;
    default:
      return null;
  }
}
