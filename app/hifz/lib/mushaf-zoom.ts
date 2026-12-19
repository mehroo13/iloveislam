// app/hifz/lib/mushaf-zoom.ts — pure zoom/pan geometry for the
// fixed-layout mushaf (v1.16). One explicit model everywhere:
//
//   fitScale    = min(availW / pageW, availH / pageH)  [fit-page base]
//   Fit (v1.20) = availW / pageW                       [fill width]
//   renderScale = baseScale * userZoom
//   scaledW/H   = pageW/H * renderScale
//
// The outer scroll container's content is sized to the SCALED
// dimensions explicitly (inner width = scaledW + 2*gutter, page
// offset by one gutter, never centred when wider than the viewport),
// so both horizontal edges and the full vertical extent are always
// reachable by pan — no centred-oversized content hiding an edge,
// no double scaling. CSS `zoom` applies renderScale to the page
// laid out at design size; line count/boundaries never change.
//
// RTL scrollLeft: in RTL documents Chrome/WebView report scrollLeft
// as 0 at the right edge decreasing to -(scrollWidth-clientWidth);
// older engines report positive from the right. All focal math is
// done in a normalised "distance scrolled from the left edge"
// coordinate and converted at the boundary.

export const MIN_USER_ZOOM = 0.5;
export const MAX_USER_ZOOM = 3;
export const ZOOM_GUTTER = 6;

export function clampUserZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(MAX_USER_ZOOM, Math.max(MIN_USER_ZOOM, z));
}

/** Scale that fits the whole page inside the available area. */
export function fitPageScale(availW: number, availH: number, pageW: number, pageH: number): number {
  if (availW <= 0 || availH <= 0 || pageW <= 0 || pageH <= 0) return 1;
  return Math.min(availW / pageW, availH / pageH);
}

/** Scale that fits the page width exactly (gutter both sides). */
export function fitWidthScale(availW: number, pageW: number, gutter = ZOOM_GUTTER): number {
  if (availW <= 0 || pageW <= 0) return 1;
  return Math.max(0.05, (availW - gutter * 2) / pageW);
}

/**
 * Fit scale (v1.20, Mehran: "no space at the sides"): the page
 * spans the FULL available width edge to edge — scale =
 * availW / pageW, no gutter held back, height not considered
 * (the page may run past the viewport bottom; it stays fully
 * reachable by scroll/pan). Pure.
 */
export function fillWidthScale(availW: number, pageW: number): number {
  if (availW <= 0 || pageW <= 0) return 1;
  return availW / pageW;
}

/** User zoom that makes renderScale == fill-width (Fit) scale,
 *  given the surface's current base scale (fit-width with
 *  gutters in continuous flow, fit-page in one-page flow). */
export function fillWidthUserZoom(availW: number, pageW: number, baseScale: number): number {
  if (baseScale <= 0) return 1;
  return clampUserZoom(fillWidthScale(availW, pageW) / baseScale);
}

/** Height reserved under the page for its page-number row. */
export const PAGE_NUMBER_ROW_H = 28;

/**
 * One-page fit (v1.18; v1.23 width term): scale that fits the
 * WHOLE page including its number row inside the measured main
 * area (width AND height). At 390px wide with a 600px main, a
 * Madani page (780x1176) fits at min(390/780, 572/1176) = 0.486
 * — the full page + number row inside the viewport, nothing of
 * the next page visible, bottom line clear of footer/banner.
 * v1.23 (Mehran: blank space at the bottom): the width term no
 * longer holds back the 6px gutters — when the area is tall
 * (fullscreen, tall phones) the page was width-limited at
 * availW-12 with ~246px of dead blank below it at 390x844
 * immersive. Width-limited now means edge-to-edge (the same
 * fill-width Fit uses); height-limited is unchanged. Pure.
 */
export function fitOnePageScale(
  availW: number,
  availH: number,
  pageW: number,
  pageH: number,
  // Kept for call-site compatibility; v1.23 no longer reserves
  // side gutters in the one-page fit (see above).
  _gutter = ZOOM_GUTTER,
  /** Extra in-flow height inside the measured area that is not
   *  the page or its number row (bottom padding below the
   *  one-page section). */
  reserveH = 0,
): number {
  if (availW <= 0 || availH <= 0 || pageW <= 0 || pageH <= 0) return 1;
  return Math.min(
    availW / pageW,
    Math.max(50, availH - PAGE_NUMBER_ROW_H - reserveH) / pageH,
  );
}

/** In-flow chrome around a continuous-mode page section: the
 *  "Page N" separator above the frame plus the page-number row
 *  and section padding below it. Continuous Fit reserves this so
 *  separator + whole page + number row fit the measured viewport
 *  together (v1.19). */
export const CONTINUOUS_PAGE_CHROME_H = 67;

/**
 * In-flow height below the one-page section inside <main>: only
 * the inner bottom padding (pb-2). v1.22 (Mehran): the attribution
 * line that used to sit under the page moved to Settings ->
 * Credits, so its reserve is reclaimed and the one-page fit
 * scale grows; the complete page (last line + page number) still
 * fits inside the viewport, clear of footer/banner.
 */
export const ONE_PAGE_RESERVE_H = 8;

/** Bottom scroll space at the end of the continuous list, so the
 *  final page's last line can always scroll clear of the bottom
 *  toolbar + banner + safe area (v1.19). The toolbar/banner are
 *  in-flow below <main>, so this is reachable scroll room on top
 *  of that reserve, not a substitute for it. */
export const CONTINUOUS_BOTTOM_SCROLL_SPACE =
  'calc(76px + var(--ili-ad-banner-h, 0px) + env(safe-area-inset-bottom, 0px))';

/** User zoom that makes renderScale == fit-page scale. */
export function fitPageUserZoom(
  availW: number,
  availH: number,
  pageW: number,
  pageH: number,
  gutter = ZOOM_GUTTER,
): number {
  const fw = fitWidthScale(availW, pageW, gutter);
  if (fw <= 0) return 1;
  return clampUserZoom(fitPageScale(availW - gutter * 2, availH, pageW, pageH) / fw);
}

export interface ScaledBox {
  renderScale: number;
  scaledW: number;
  scaledH: number;
  /** Explicit inner content width for the scroll container. */
  innerW: number;
  /** Page offset from the inner content's left edge. */
  offsetX: number;
}

/** Explicit scaled-container sizing. When the scaled page is wider
 *  than the viewport it starts at the gutter (never centred), so
 *  the left edge is at scroll 0 and the right edge at max scroll.
 *  When narrower, it centres within the viewport width. */
export function scaledBox(
  availW: number,
  pageW: number,
  pageH: number,
  userZoom: number,
  gutter = ZOOM_GUTTER,
  /** v1.18 one-page flow: base scale is fit-PAGE (measured width
   *  AND height) instead of fit-width, so zoom 1 shows the whole
   *  printed page. Continuous flow keeps the fit-width base. */
  baseScale?: number,
): ScaledBox {
  const renderScale =
    (baseScale && baseScale > 0 ? baseScale : fitWidthScale(availW, pageW, gutter)) *
    clampUserZoom(userZoom);
  const scaledW = pageW * renderScale;
  const scaledH = pageH * renderScale;
  // v1.20 Fit lands exactly on fill-width: no gutter, no offset,
  // no horizontal scroll — the page edges ARE the screen edges.
  // Every other zoom keeps the v1.16 gutter/centring exactly.
  if (Math.abs(scaledW - availW) <= 0.5) {
    return { renderScale, scaledW, scaledH, innerW: availW, offsetX: 0 };
  }
  const innerW = Math.max(availW, scaledW + gutter * 2);
  // v1.23: a page narrower than the viewport is centred exactly
  // (the old gutter offset left it 6px left / 3.3px right at
  // 390px one-page). Wider than the viewport still starts at the
  // gutter so both edges stay reachable by pan.
  const offsetX = scaledW <= availW ? (availW - scaledW) / 2 : gutter;
  return { renderScale, scaledW, scaledH, innerW, offsetX };
}

/** Normalised scroll-from-left for a container, any RTL mode. */
export function scrollFromLeft(el: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}, rtl: boolean): number {
  const max = Math.max(0, el.scrollWidth - el.clientWidth);
  if (!rtl) return Math.min(max, Math.max(0, el.scrollLeft));
  // Chrome/WebView RTL: 0 at right edge, -max at left edge.
  if (el.scrollLeft <= 0) return Math.min(max, Math.max(0, max + el.scrollLeft));
  // Legacy RTL: 0 at right edge, +max at left edge.
  return Math.min(max, Math.max(0, max - el.scrollLeft));
}

/** scrollLeft value that yields `fromLeft` in this container. */
export function scrollLeftFor(
  fromLeft: number,
  el: { scrollWidth: number; clientWidth: number },
  rtl: boolean,
): number {
  const max = Math.max(0, el.scrollWidth - el.clientWidth);
  const clamped = Math.min(max, Math.max(0, fromLeft));
  if (!rtl) return clamped;
  return clamped - max; // Chrome/WebView negative mode
}

/** Focal-anchored scroll after a zoom change: the content point
 *  under (focalX, focalY) in viewport coords stays under it.
 *  Pure: given pre-zoom scroll-from-left/top and the scale ratio. */
export function focalScroll(
  prevFromLeft: number,
  prevTop: number,
  focalX: number,
  focalY: number,
  ratio: number,
): { fromLeft: number; top: number } {
  return {
    fromLeft: Math.max(0, (prevFromLeft + focalX) * ratio - focalX),
    top: Math.max(0, (prevTop + focalY) * ratio - focalY),
  };
}

/** True when the document is RTL (ar/ur locales set dir=rtl). */
export function documentIsRtl(): boolean {
  try {
    return document.documentElement.dir === 'rtl';
  } catch {
    return false;
  }
}
