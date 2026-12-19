/**
 * app/hifz/lib/immersive.ts — immersive reading broadcast (v1.11).
 *
 * Immersive mode shows ONLY the Quran page: no header/search bar, no
 * bottom toolbar. The AdMob banner hides too (like while reciting),
 * so AdBanner listens for IMMERSIVE_EVENT alongside MIC_LIVE_EVENT.
 * The reader collapses the banner reserve at the same moment it
 * hides its chrome, so the page takes the full screen in one
 * transition and nothing jumps afterwards; exiting restores chrome
 * and reserve together. Broadcast only — no reading behaviour
 * depends on it.
 */
export const IMMERSIVE_EVENT = 'ili:immersive';

export function broadcastImmersive(on: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    (window as unknown as { __iliImmersive?: boolean }).__iliImmersive = on;
    window.dispatchEvent(
      new CustomEvent<{ on: boolean }>(IMMERSIVE_EVENT, { detail: { on } }),
    );
  } catch {
    /* a listener failure must never break reading */
  }
}
