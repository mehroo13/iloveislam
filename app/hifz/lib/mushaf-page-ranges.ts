// app/hifz/lib/mushaf-page-ranges.ts — CLIENT-SAFE: the first verse
// of every page in every edition (numbers only, generated from the
// layout maps in app/hifz/data/mushaf-*-layout.json; Madani 1405 from
// the Quran.com by_page sweep). ~40 KB of compact strings; the big
// per-word maps stay server-only.
//
// WHY: switching print (above all the v1.12 lines-per-page formats —
// 847/548/1,890 pages against Madani's 604) must keep the reader at
// the same AYAH, not the same page number. Keeping the page number
// was tolerable when editions drifted by ≤6 pages; page 300 of 604
// is half the Quran, page 300 of 1,890 is a sixth. Convert via the
// first verse of the current page:
//
//   const target = convertEditionPage(edition, page, id);
//
// An ayah split across two pages of the target print resolves to
// the page where it continues (the last page whose first verse is
// ≤ the ayah) — the reader lands mid-ayah at worst, never a surah
// away.
import type { MushafEditionId } from './mushaf-edition';
import rangesJson from '../data/mushaf-page-ranges.json';

const FIRSTS: Record<string, string[]> = {};
for (const [id, csv] of Object.entries(rangesJson as Record<string, string>)) {
  FIRSTS[id] = csv.split(',');
}

function verseTuple(key: string): [number, number] {
  const [s, a] = key.split(':').map(Number);
  return [s || 0, a || 0];
}

function compareVerse(a: string, b: string): number {
  const [as, aa] = verseTuple(a);
  const [bs, ba] = verseTuple(b);
  return as - bs || aa - ba;
}

/** First verse on an edition page (1-based), or null out of range. */
export function firstVerseOfEditionPage(
  id: MushafEditionId,
  page: number,
): string | null {
  return FIRSTS[id]?.[page - 1] ?? null;
}

/** The edition page a verse sits on (for a split ayah, the page
 *  where it continues). Clamps to the edition's page range. */
export function editionPageForVerse(id: MushafEditionId, verseKey: string): number {
  const firsts = FIRSTS[id];
  if (!firsts || firsts.length === 0) return 1;
  let lo = 0;
  let hi = firsts.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (compareVerse(firsts[mid], verseKey) <= 0) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best + 1;
}

/** Same place, different print: the target edition's page holding
 *  the first verse of `fromPage`. Falls back to the clamped page
 *  number only if the source page is unknown. */
export function convertEditionPage(
  fromId: MushafEditionId,
  fromPage: number,
  toId: MushafEditionId,
): number {
  if (fromId === toId) return fromPage;
  const first = firstVerseOfEditionPage(fromId, fromPage);
  if (!first) return fromPage;
  return editionPageForVerse(toId, first);
}
