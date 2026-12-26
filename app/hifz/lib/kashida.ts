// app/hifz/lib/kashida.ts — printed-line justification for mushaf
// lines (v1.19).
//
// HISTORY, ASSESSED HONESTLY:
// - v1.16 filled each line to 90–98% of the column by inserting
//   tatweel (U+0640) characters into the rendered text nodes (capped
//   ~12% of the column) plus explicit word-spacing, with per-line
//   font shrink for overfull lines, at the larger v1.16 font sizes
//   (Madani 41, Indo-Pak 15 42, 13 46, 16 40). That is why v1.16
//   looked full and even.
// - v1.17 removed the filler AND reduced the whole-edition fonts
//   (41→36, 42→40, 46→44, 40→38) so ~99% of natural lines fit the
//   column unadjusted. Median natural fill fell to ~0.79 of the
//   column: smaller text with a ragged left edge. v1.18 kept that,
//   and Mehran rejected the look on his phone (2026-12-15).
// - v1.19 restores the fuller printed appearance WITHOUT mutating
//   text: the v1.16 font sizes return, and each printed line is
//   justified to the edition's design column by measured
//   distribution only — CSS word-spacing between the existing words
//   plus a bounded horizontal scale of the whole line. No tatweel
//   is inserted, no letter is separated, no diacritic moves, word
//   order and line membership are untouched, and the DOM text stays
//   byte-identical to the canonical text (copy/search/screen-reader
//   text is the real text). The bundled fonts carry no OpenType
//   justification features (checked 2026-12-15 with fontTools:
//   UthmanicHafs GSUB calt/fina/init/liga/medi/rlig, IndoPak
//   Nastaleeq calt/ccmp/fina/init/liga/medi — no jalt/dist/stch),
//   so font-native kashida substitution is not available; measured
//   spacing + bounded scale is the honest text-renderer method.
//   QPC glyph lines (Madani 1421/1441) are pre-justified by the
//   page font itself and receive only a small correction.
//
// GEOMETRY: design widths/fonts are per edition in
// lib/mushaf-fixed-layout.ts SPECS, chosen from measuring every
// printed line of every edition with the real fonts (8,587–10,756
// lines/edition, canvas measure, 2026-12-15): median natural fill
// 0.89–0.91 of the column at the restored sizes, p10 ~0.78–0.83,
// p90 ~1.00–1.05, p99 ~1.06–1.17. Justification targets 98.5% of
// the column (never a forced 100%): the shortfall is split between
// word-spacing (capped at 0.26em per gap, on top of the font's own
// ~0.22–0.30em space) and horizontal scale (capped 0.88–1.08).
// Lines that still cannot reach the target within those caps stay
// honestly shorter; dense lines that cannot compress enough spill
// visibly into the frame padding, never clipped. Genuinely short
// printed lines (surah-final, opening pages — marked
// data-short-line by the caller from slot context) centre when
// naturally under 72% of the column, as printed; a short-candidate
// line that is naturally near-full justifies like any other line.
//
// MEASUREMENT: each line's natural width is measured once on an
// off-screen clone sized to its content (design px, independent of
// the page zoom), and the plan is cached by text + font + column,
// so zoom/resize replays with zero measurement. Nothing here ever
// writes a text node. Never throws.

export const TATWEEL = 'ـ'; // U+0640, kept for stripTatweel/tests

/** The tatweel-free base text. Canonical mushaf text may itself
 *  contain tatweel from the source; this is only a comparison aid. */
export function stripTatweel(text: string): string {
  return text.split(TATWEEL).join('');
}

/** Justification target: 98.5% of the design column. The printed
 *  page's text block ends at a consistent margin; 100% would force
 *  ink into the padding and leave no safety slack. */
export const JUSTIFY_TARGET_FILL = 0.985;
/** Word-spacing cap per gap, in em, added to the font's own space. */
export const MAX_WORD_SPACING_EM = 0.26;
/** Horizontal scale bounds for a whole printed line. */
export const MIN_LINE_SCALE_X = 0.88;
export const MAX_LINE_SCALE_X = 1.08;
/** A short-candidate line centres only when naturally below this
 *  fraction of the column (genuinely short, as printed). */
export const CENTRE_MAX_FILL = 0.72;
/** Glyph (QPC page-font) lines are pre-justified: tighter caps. */
export const GLYPH_MAX_WORD_SPACING_EM = 0.12;
export const GLYPH_MIN_LINE_SCALE_X = 0.96;
export const GLYPH_MAX_LINE_SCALE_X = 1.04;

export interface JustifyPlan {
  align: 'center' | 'start';
  /** Extra CSS word-spacing, design px. */
  wordSpacingPx: number;
  /** Whole-line horizontal scale (1 = none). */
  scaleX: number;
  /** Per-line font shrink for lines too dense for the scale floor
   *  (1 = none). Without it an overfull line spilled past the frame
   *  padding and its edge words were clipped (Mehran, 2026-12-26,
   *  IndoPak pp.585/589/597: fill up to 1.096, word at -21px). */
  fontScale: number;
  /** Resulting fill of the column, 0..~1.1. */
  fill: number;
}

/**
 * Pure justification plan for one printed line. `naturalW` is the
 * measured natural width (design px), `columnW` the edition's
 * design column, `gaps` the number of inter-word gaps that
 * word-spacing can act on, `fontSize` the design font size.
 * Shortfall is split ~55% word-spacing / ~45% scale so neither
 * distortion dominates; caps are hard. Overfull lines compress by
 * scale only (word-spacing never goes negative). Text is never
 * altered — this only returns presentation values.
 */
export function planJustification(
  naturalW: number,
  columnW: number,
  gaps: number,
  fontSize: number,
  opts?: { shortCandidate?: boolean; glyph?: boolean },
): JustifyPlan {
  if (!(naturalW > 0) || !(columnW > 0) || !(fontSize > 0)) {
    return { align: 'start', wordSpacingPx: 0, scaleX: 1, fontScale: 1, fill: 0 };
  }
  const naturalFill = naturalW / columnW;
  if (opts?.shortCandidate && naturalFill < CENTRE_MAX_FILL) {
    return { align: 'center', wordSpacingPx: 0, scaleX: 1, fontScale: 1, fill: naturalFill };
  }
  const target = columnW * JUSTIFY_TARGET_FILL;
  const maxWs = (opts?.glyph ? GLYPH_MAX_WORD_SPACING_EM : MAX_WORD_SPACING_EM) * fontSize;
  const minScale = opts?.glyph ? GLYPH_MIN_LINE_SCALE_X : MIN_LINE_SCALE_X;
  const maxScale = opts?.glyph ? GLYPH_MAX_LINE_SCALE_X : MAX_LINE_SCALE_X;
  if (naturalW >= target) {
    const needed = target / naturalW;
    const scaleX = Math.max(minScale, needed);
    // Denser than the scale floor: shrink this line's font for the
    // remainder so it always fits the column — never spill/clip.
    const fontScale = needed < minScale ? Math.max(0.7, needed / minScale) : 1;
    return { align: 'start', wordSpacingPx: 0, scaleX, fontScale, fill: (scaleX * fontScale * naturalW) / columnW };
  }
  const shortfall = target - naturalW;
  let wordSpacingPx = gaps > 0 ? Math.min(maxWs, (shortfall * 0.55) / gaps) : 0;
  let scaleX = Math.min(maxScale, target / (naturalW + gaps * wordSpacingPx));
  if (scaleX >= maxScale && gaps > 0) {
    // Scale is capped: give the remaining shortfall to word-spacing,
    // up to its own cap. Whatever is left stays as honest rag.
    wordSpacingPx = Math.min(
      maxWs,
      Math.max(wordSpacingPx, (target / maxScale - naturalW) / gaps),
    );
    scaleX = Math.min(maxScale, target / (naturalW + gaps * wordSpacingPx));
  }
  return {
    align: 'start',
    wordSpacingPx,
    scaleX,
    fontScale: 1,
    fill: (scaleX * (naturalW + gaps * wordSpacingPx)) / columnW,
  };
}

/** Pure alignment decision kept for existing callers/tests: the
 *  centre/start half of planJustification without measurements. */
export function lineAlignment(shortCandidate: boolean): 'center' | 'start' {
  return shortCandidate ? 'center' : 'start';
}

function lineFlag(line: HTMLElement, name: string): boolean {
  try {
    return line.dataset?.[name] === '1';
  } catch {
    return false;
  }
}

/** Plan cache: same text + font + column + context => same plan,
 *  across pages, zooms and remounts. Bounded; cleared wholesale
 *  when full (plans are cheap to recompute). */
const PLAN_CACHE = new Map<string, JustifyPlan>();
const PLAN_CACHE_MAX = 4000;

/** Inter-word gaps word-spacing can act on: spaces between words
 *  (the trailing space after the last word collapses at line end
 *  and must not be counted). */
export function countGaps(text: string): number {
  const trimmed = text.replace(/\s+$/u, '');
  let n = 0;
  for (const ch of trimmed) if (ch === ' ') n++;
  return n;
}

/**
 * Justify every printed line inside `root` (one mushaf page frame)
 * to the frame's design column. The column width is the line's own
 * clientWidth at design size (the frame is laid out unscaled and
 * zoomed as a whole by the caller), so this is zoom-independent.
 * Idempotent; never touches text content; never throws.
 */
export function fillMushafFrame(root: HTMLElement): void {
  let lines: HTMLElement[];
  try {
    lines = Array.from(root.querySelectorAll<HTMLElement>('p.mushaf-line'));
  } catch {
    return;
  }
  // v1.21 batched measurement: phase 1 collects lines needing a
  // plan (skipping lines already stamped with the same key — the
  // effect refires on hide/reveal/tajweed changes), phase 2 appends
  // ALL clones then reads ALL widths (one layout, not 15
  // interleaved read/write thrashes: measured 79-158ms -> batched),
  // phase 3 writes styles. Plans/look are identical to v1.19.
  interface Job {
    line: HTMLElement;
    columnW: number;
    fontSize: number;
    shortCandidate: boolean;
    glyph: boolean;
    text: string;
    cacheKey: string;
    plan?: JustifyPlan;
  }
  const jobs: Job[] = [];
  for (const line of lines) {
    try {
      const columnW = line.clientWidth;
      const fontSize = Number(line.dataset?.baseFontSize) || 0;
      if (!(columnW > 0) || !(fontSize > 0)) continue;
      const shortCandidate = lineFlag(line, 'shortLine');
      const glyph = lineFlag(line, 'glyphLine');
      const text = line.textContent ?? '';
      // A private glyph code can occur on hundreds of pages with different ink widths.
      const faceKey = glyph ? line.style.fontFamily : line.className;
      const cacheKey = `${faceKey}|${columnW}|${fontSize}|${shortCandidate ? 1 : 0}|${glyph ? 1 : 0}|${text}`;
      if (line.dataset.justifyKey === cacheKey && line.dataset.justifyFill) {
        continue; // already justified with this exact plan
      }
      jobs.push({
        line, columnW, fontSize, shortCandidate, glyph, text, cacheKey,
        plan: PLAN_CACHE.get(cacheKey),
      });
    } catch {
      /* one bad line must not stop the rest */
    }
  }
  const needMeasure = jobs.filter((j) => !j.plan);
  if (needMeasure.length > 0) {
    const clones = needMeasure.map((j) => {
      const clone = j.line.cloneNode(true) as HTMLElement;
      clone.style.position = 'absolute';
      clone.style.left = '-99999px';
      clone.style.top = '0';
      clone.style.visibility = 'hidden';
      clone.style.width = 'max-content';
      clone.style.textAlign = 'start';
      clone.style.textAlignLast = 'start';
      clone.style.wordSpacing = 'normal';
      clone.style.letterSpacing = 'normal';
      clone.style.transform = 'none';
      clone.style.margin = '0';
      clone.style.filter = 'none';
      document.body.appendChild(clone);
      return clone;
    });
    const widths = clones.map((c) => c.getBoundingClientRect().width);
    clones.forEach((c) => c.remove());
    needMeasure.forEach((j, i) => {
      j.plan = planJustification(widths[i], j.columnW, countGaps(j.text), j.fontSize, {
        shortCandidate: j.shortCandidate,
        glyph: j.glyph,
      });
      if (PLAN_CACHE.size >= PLAN_CACHE_MAX) PLAN_CACHE.clear();
      PLAN_CACHE.set(j.cacheKey, j.plan);
    });
  }
  for (const j of jobs) {
    const plan = j.plan;
    if (!plan) continue;
    const line = j.line;
    line.style.textAlign = plan.align;
    line.style.textAlignLast = plan.align;
    line.style.wordSpacing = plan.wordSpacingPx > 0.05 ? `${plan.wordSpacingPx.toFixed(2)}px` : '';
    line.style.letterSpacing = '';
    line.style.fontSize = plan.fontScale && plan.fontScale !== 1 ? `${(j.fontSize * plan.fontScale).toFixed(2)}px` : `${j.fontSize}px`;
    if (Math.abs(plan.scaleX - 1) > 0.0005 && plan.align === 'start') {
      line.style.transformOrigin = 'right center';
      line.style.transform = `scaleX(${plan.scaleX.toFixed(4)})`;
    } else {
      line.style.transform = '';
      line.style.transformOrigin = '';
    }
    line.dataset.justifyFill = plan.fill.toFixed(3);
    line.dataset.justifyKey = j.cacheKey;
  }
  // Post-apply verification (2026-12-26 clipping fix): the clone
  // measurement can under-read on some engines (iOS Safari), which
  // let justified lines overflow the frame and clip edge words even
  // when the plan said they fit. Measure the REAL rendered line:
  // scrollWidth is the untransformed content width, so effective
  // width = scrollWidth * scaleX. Any line still wider than its
  // column shrinks its font by exactly the overflow ratio. Batched
  // reads, then writes; idempotent (a fitted line reads <= column).
  try {
    const fixes: { line: HTMLElement; fontPx: number }[] = [];
    for (const j of jobs) {
      const plan = j.plan;
      if (!plan || plan.align !== 'start') continue;
      const sw = j.line.scrollWidth;
      if (!(sw > j.columnW)) continue;
      const effective = sw * plan.scaleX;
      if (effective <= j.columnW * 0.995) continue;
      const cur = parseFloat(j.line.style.fontSize) || j.fontSize;
      fixes.push({ line: j.line, fontPx: Math.max(10, cur * (j.columnW * 0.99) / effective) });
    }
    for (const f of fixes) f.line.style.fontSize = `${f.fontPx.toFixed(2)}px`;
  } catch {
    /* verification must never break rendering */
  }
}
