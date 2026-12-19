// app/hifz/lib/mushaf-fixed-layout.ts — the fixed-layout mushaf page
// model (v1.15). Pure functions only: slot derivation from the
// authentic per-word [page, line] data the reader-page API returns,
// plus the intrinsic design geometry each edition is laid out at.
//
// WHY THIS EXISTS (root cause, proven by audit): the home reader
// defaulted to a flowing "text" mode that ignored line_number and
// re-wrapped ayahs as prose, and A-/A+ changed the font size, so a
// printed 15-line page showed ~19 visual lines and reflowed on zoom.
// The fix is a printed-page engine: every page is laid out ONCE at an
// intrinsic design width with exactly linesPerPage fixed slots, each
// printed line an independent nowrap row, and the whole page is then
// scaled as one object (CSS zoom). Zoom, rotation, resize and system
// font scaling can never change the line count, the word positions or
// the page boundaries — they only change the scale.
//
// SLOT MODEL: a page is a fixed grid of `linesPerPage` slots. A slot
// is either a printed text line (the words whose line_number equals
// the slot), a surah-heading slot, a Bismillah slot, or an empty slot
// (the blank remainder of a short page, e.g. a Madani 1421 page that
// ends on line 14 because the next surah opens the next page).
// Heading/Bismillah slots are derived from the line-number GAPS
// before a surah's first word, which is exactly how the prints
// reserve them (validated over every page of every bundled layout in
// tests/mushaf-fixed-layout.test.mjs):
//   - 2 gap slots  -> heading slot, then Bismillah slot (the usual
//     Madani / Indo-Pak 13/15 case);
//   - 1 gap slot   -> heading + Bismillah share the slot (Madani 1421
//     surahs opening at the top of a page; most Indo-Pak 16 surahs;
//     Surah At-Tawbah (9) and Al-Fatihah (1) have no Bismillah, so
//     their single gap slot is the heading alone);
//   - more gap slots (only Indo-Pak 16 page 2, words on lines
//     12-16): the heading/Bismillah take the last two slots before
//     the text and the rest are empty — but pages 1-2 are special
//     (see below), so that page renders centred, not bottom-heavy.
// Pages 1-2 are the decorated opening pages in every print: fewer
// text lines, centred vertically in the fixed frame as printed,
// instead of pinned to their literal slot numbers (which would leave
// Al-Fatihah in the top half and Indo-Pak 16's page 2 in the bottom
// third). The grid height is still the full linesPerPage frame.
//
// DESIGN GEOMETRY (v1.19): intrinsic width/font per edition,
// proportionate for the whole page, chosen from measuring EVERY
// printed line of every edition with the real fonts (canvas
// measure, 2026-12-15, 8,587-10,756 lines/edition, pages >= 3):
//   Madani 780/41, col 748: natural fill p10 .78, median .91,
//     p90 1.04, p99 1.16 (UthmanicHafs fallback). QPC glyph lines
//     are pre-justified by the page font: V2 at 41.5px and V4 at
//     44px both measure ~733/748 = .98 median, +-1.5%.
//   Indo-Pak 15 790/42, col 758: median .91 (was 810 wide, .89).
//   Indo-Pak 13 720/46, col 688: median .91 (was 760 wide, .86 —
//     the narrowest natural fill, hence the narrowest frame).
//   Indo-Pak 16 780/40, col 748: median .91.
// Font sizes are the v1.16 sizes (v1.17's reduction to 36/40/44/38
// is reverted: it made text ~12% smaller on screen and left median
// fill at ~.79). The remaining shortfall to the printed margin is
// closed per line by measured justification (lib/kashida:
// word-spacing + bounded horizontal scale, target 98.5% of the
// column, no text mutation). No edition reuses another's widths:
// each column above comes from that edition's own line measures.
// Slot heights fit the measured glyph ink range (Madani ~71px at
// 40px font in a 76px slot; Indo-Pak Nastaleeq ink ~2.03em, so
// 85/93/81px ink in 88/96/84px slots) — no vertical overflow, no
// excessive line gaps. Once chosen these numbers are FIXED: no
// per-page measuring, no adaptive design width. Specs are frozen
// singletons (v1.16): the same object identity every render, so
// memo/effect deps on `spec` are stable.

import type { MushafEditionId, MushafLinesPerPage } from './mushaf-edition';
import { linesPerPageForEdition, scriptForEdition } from './mushaf-edition';
import { getSurahById } from '../surahs';
import type { QuranScript } from './script';

/** Structural minimum the slot derivation needs (MushafVerse from
 *  lib/fetch satisfies it; declared here so this pure module stays
 *  dependency-light and unit-testable without the fetch layer). */
export interface FixedLayoutVerse {
  verse_key: string;
  words?: { line_number: number; char_type_name: string; position?: number }[];
}

/** Intrinsic layout geometry for one edition's printed page. All px
 *  are design px, before the whole-page scale is applied. */
export interface MushafDesignSpec {
  edition: MushafEditionId;
  script: QuranScript;
  linesPerPage: MushafLinesPerPage;
  /** Intrinsic page width. The page is scaled to the column; it is
   *  never re-laid-out at the column width. */
  designWidth: number;
  /** Side padding inside the frame (each side). */
  paddingX: number;
  /** Fixed font size of a printed line at design width. */
  fontSize: number;
  /** Fixed slot height: every slot (text, heading, Bismillah, empty)
   *  is exactly this tall, so the frame height is constant per
   *  edition no matter what the page contains. */
  slotHeight: number;
  /** Top/bottom padding inside the frame. */
  paddingY: number;
  /** QPC per-page glyph font size (Madani 1421 = QPC V2, 1441 = QPC
   *  V4 colour) that makes the font's pre-justified lines fill the
   *  same column as the UthmanicHafs fallback, so swapping between
   *  glyph rendering and fallback never changes page geometry.
   *  0 = no glyph pack for this edition. */
  glyphFontSize: number;
}

const SPECS: Record<MushafEditionId, Omit<MushafDesignSpec, 'edition' | 'script' | 'linesPerPage'>> = {
  // Madani prints share one frame (same 15-line page). Fallback text
  // is UthmanicHafs at 40px; 1421/1441 render QPC glyph fonts when
  // available (V2 41.5px / V4 44px — different font units, same
  // measured line width ~733px in the 748px column).
  // v1.19: v1.16 font sizes restored; per-line measured
  // justification (lib/kashida) closes the shortfall to 98.5% of
  // the column and compresses overfull lines within bounded
  // scale, so the v1.17 size reduction is no longer needed.
  // Glyph sizes are unchanged: QPC lines are pre-justified by the
  // page font (measured fill 0.94-1.02 on regression pages).
  'madani-1405': { designWidth: 780, paddingX: 16, fontSize: 41, slotHeight: 76, paddingY: 18, glyphFontSize: 0 },
  'madani-1421': { designWidth: 780, paddingX: 16, fontSize: 41, slotHeight: 76, paddingY: 18, glyphFontSize: 41.5 },
  'madani-1441': { designWidth: 780, paddingX: 16, fontSize: 41, slotHeight: 76, paddingY: 18, glyphFontSize: 44 },
  // Indo-Pak Nastaleeq (QuranWBW) is narrower and taller than the
  // old Scheherazade rendering: per-edition design widths from
  // that edition's own measured line fills (see header), taller
  // slots that fit its ~2.03em ink range.
  indopak: { designWidth: 790, paddingX: 16, fontSize: 42, slotHeight: 88, paddingY: 18, glyphFontSize: 0 },
  // 13-line print: fewer, larger lines (as printed).
  'indopak-13': { designWidth: 720, paddingX: 16, fontSize: 46, slotHeight: 96, paddingY: 18, glyphFontSize: 0 },
  // 16-line print: more lines in a similar frame height.
  'indopak-16': { designWidth: 780, paddingX: 16, fontSize: 40, slotHeight: 84, paddingY: 18, glyphFontSize: 0 },
};

/** Frozen singleton specs: identical object identity on every call,
 *  so React memo and effect deps keyed on `spec` never refire from a
 *  fresh-but-equal object (the v1.15 kashida-effect refire bug). */
const SPEC_CACHE = new Map<MushafEditionId, MushafDesignSpec>();

/** Design geometry for an edition. */
export function mushafDesignSpec(edition: MushafEditionId): MushafDesignSpec {
  let spec = SPEC_CACHE.get(edition);
  if (!spec) {
    spec = Object.freeze({
      edition,
      script: scriptForEdition(edition),
      linesPerPage: linesPerPageForEdition(edition),
      ...SPECS[edition],
    });
    SPEC_CACHE.set(edition, spec);
  }
  return spec;
}

/** Text column width (design px) inside the frame padding. */
export function mushafColumnWidth(spec: MushafDesignSpec): number {
  return spec.designWidth - spec.paddingX * 2;
}

/** Design geometry when only the script + lines are known (Settings
 *  preview, edition cards): Madani geometry for Uthmani, the Indo-Pak
 *  geometry for the chosen line format. */
export function mushafDesignSpecFor(script: QuranScript, lines: MushafLinesPerPage): MushafDesignSpec {
  if (script === 'indopak') {
    if (lines === 13) return mushafDesignSpec('indopak-13');
    if (lines === 16) return mushafDesignSpec('indopak-16');
    return mushafDesignSpec('indopak');
  }
  return mushafDesignSpec('madani-1405');
}

/** Fixed frame height (design px) for a spec: every page of the
 *  edition is exactly this tall, special pages included. */
export function mushafFrameHeight(spec: MushafDesignSpec): number {
  return spec.linesPerPage * spec.slotHeight + spec.paddingY * 2;
}

/** One slot of the fixed grid. `line` is the printed line number the
 *  slot corresponds to (1..linesPerPage) — for heading/Bismillah/
 *  empty slots it is the reserved line number from the data. */
export type MushafSlot =
  | { kind: 'text'; line: number }
  | { kind: 'heading'; line: number; surah: number; withBismillah: boolean }
  | { kind: 'bismillah'; line: number; surah: number }
  | { kind: 'empty'; line: number };

export interface FixedPageLayout {
  slots: MushafSlot[];
  /** Printed line numbers that carry text, ascending. */
  textLines: number[];
  /** Surahs whose heading belongs on this page. */
  headingSurahs: number[];
  /** Printed lines carrying a surah's final ayah end. When such a
   *  line is the page's last text line (next surah opens the next
   *  page) it is still the surah's printed short final line and
   *  centres as printed — slot adjacency alone cannot see it. */
  surahFinalLines: number[];
  /** Pages 1-2: render the content block centred in the frame. */
  special: boolean;
}

/**
 * Derive the fixed slot grid for one page from its verses.
 *
 * `verses` are the edition page's verses in Quran order, words
 * carrying the edition's page/line numbers (the reader-page API
 * contract). A surah heading is emitted where ayah 1's first word
 * sits on this page; the gap slots immediately before that line are
 * the reserved heading/Bismillah slots. If the data ever gave a
 * surah start with NO gap (it does not in any bundled layout — the
 * test suite proves it), the heading still renders, in a slot
 * inserted before the text line, so a heading can never be lost;
 * the grid then has one extra slot rather than a missing heading.
 */
export function buildFixedSlots(
  page: number,
  verses: FixedLayoutVerse[],
  linesPerPage: MushafLinesPerPage,
): FixedPageLayout {
  const textLineSet = new Set<number>();
  const surahFinalLineSet = new Set<number>();
  // Surah -> printed line of ayah 1's first word on this page.
  const surahStartLine = new Map<number, number>();
  for (const v of verses) {
    const [sidStr, ayahStr] = v.verse_key.split(':');
    const isSurahFinalAyah =
      getSurahById(Number(sidStr))?.ayahCount === Number(ayahStr);
    for (const w of v.words ?? []) {
      if (isSurahFinalAyah && w.char_type_name === 'end') {
        surahFinalLineSet.add(w.line_number);
      }
      if (w.char_type_name !== 'end') textLineSet.add(w.line_number);
      // Only ayah 1's FIRST word (position 1) marks a surah start on
      // this page: a long ayah 1 split across pages (e.g. Indo-Pak 13
      // p355, 14:1 continuing) must not re-emit the heading.
      if (
        ayahStr === '1' &&
        w.position === 1 &&
        !surahStartLine.has(Number(sidStr)) &&
        w.char_type_name !== 'end'
      ) {
        surahStartLine.set(Number(sidStr), w.line_number);
      }
    }
  }
  const textLines = [...textLineSet].sort((a, b) => a - b);
  const special = page === 1 || page === 2;

  // Reserve heading/Bismillah slots in the gaps before each surah
  // start. Processed in line order; a gap slot is claimed at most
  // once (two surahs cannot share a gap in real data).
  const reserved = new Map<number, MushafSlot>();
  const headingSurahs: number[] = [];
  const starts = [...surahStartLine.entries()].sort((a, b) => a[1] - b[1]);
  for (const [surah, startLine] of starts) {
    headingSurahs.push(surah);
    const noBismillah = surah === 1 || surah === 9;
    // Gap run immediately before the start line.
    let gapStart = startLine - 1;
    while (gapStart >= 1 && !textLineSet.has(gapStart) && !reserved.has(gapStart)) gapStart--;
    const gap = startLine - 1 - gapStart; // number of gap slots
    if (gap >= 2 && !noBismillah) {
      reserved.set(startLine - 2, { kind: 'heading', line: startLine - 2, surah, withBismillah: false });
      reserved.set(startLine - 1, { kind: 'bismillah', line: startLine - 1, surah });
    } else if (gap >= 1) {
      reserved.set(startLine - 1, {
        kind: 'heading',
        line: startLine - 1,
        surah,
        withBismillah: !noBismillah,
      });
    }
    // gap === 0: handled below by inserting a heading slot.
  }

  const slots: MushafSlot[] = [];
  const insertedHeadings = new Set<number>();
  for (let line = 1; line <= linesPerPage; line++) {
    // A surah start with no reserved gap (defensive; not in real
    // data): insert its heading slot before the text line.
    for (const [surah, startLine] of starts) {
      if (startLine === line && !insertedHeadings.has(surah)) {
        const hasReserved = [...reserved.values()].some(
          (s) => s.kind === 'heading' && s.surah === surah,
        );
        if (!hasReserved) {
          slots.push({
            kind: 'heading',
            line,
            surah,
            withBismillah: surah !== 1 && surah !== 9,
          });
        }
        insertedHeadings.add(surah);
      }
    }
    if (textLineSet.has(line)) slots.push({ kind: 'text', line });
    else if (reserved.has(line)) slots.push(reserved.get(line)!);
    else slots.push({ kind: 'empty', line });
  }
  return {
    slots,
    textLines,
    headingSurahs,
    surahFinalLines: [...surahFinalLineSet].sort((a, b) => a - b),
    special,
  };
}

/** Slots actually rendered: on special pages (1-2) the empty slots
 *  are dropped and the remaining block is centred in the frame; on
 *  every other page the full grid renders in literal slot order. */
export function renderedSlots(layout: FixedPageLayout): MushafSlot[] {
  if (!layout.special) return layout.slots;
  return layout.slots.filter((s) => s.kind !== 'empty');
}

/** Printed line numbers that render centred (v1.17): a surah's
 *  final line — the last text line before a heading/Bismillah slot
 *  or before the blank remainder of a short page — and every text
 *  line on the decorated opening pages 1-2, as printed. The last
 *  line of a full page is NOT centred merely for being last: when
 *  the surah continues on the next page that line is a full printed
 *  line (v1.16 centred it whenever it measured short, which was
 *  unjustified centring) — unless it carries a surah's final ayah
 *  end (the next surah opens the next page: 29-49 pages per
 *  edition, e.g. Madani p49, 2:286 on line 15), which is the
 *  printed short final line and centres. Every other line
 *  start-aligns at its
 *  natural width; nothing is stretched to a uniform width. */
export function shortLineCandidates(layout: FixedPageLayout): Set<number> {
  const out = new Set<number>();
  const slots = renderedSlots(layout);
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (slot.kind !== 'text') continue;
    if (layout.special) {
      out.add(slot.line);
      continue;
    }
    const next = slots[i + 1];
    if (next && next.kind !== 'text') out.add(slot.line);
    else if (!next && layout.surahFinalLines.includes(slot.line)) out.add(slot.line);
  }
  return out;
}
