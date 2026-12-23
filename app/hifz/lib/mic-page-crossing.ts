// app/hifz/lib/mic-page-crossing.ts — v1.37 mic page-transition fix.
//
// Root cause (Mehran phone, 2026-12-18: reciting to the end of a
// page, the new page starts, no green lighting, does nothing):
//  1. Original mic declared ONLY the visible page's ayahs, so words
//     after the page end were not in the session passage at all and
//     could never light green (Improved already extended).
//  2. A page change (one-page turn / immersive turn) stopped the
//     live take and cleared every highlight, whatever the variant.
//  3. A surah crossing depended on the topmost DOM ayah changing;
//     reciting on without scrolling/turning deadlocked (tracker
//     holding, no restart).
//
// Fix, in this pure module so it is unit-testable: both variants
// declare an extended passage past the page end (capped), an
// adjacent page turn during a take keeps the take and its
// highlights, and a boundary watcher rolls the segment over before
// the declared passage runs out / into the next surah at its end.
// No grading change: green still needs locked evidence, the tail
// past the recited words stays not-reached, no forced alignment.

export interface CrossingVerse {
  verse_key: string;
  text_uthmani?: string;
  readerReference?: string;
  words: { position?: number; char_type_name?: string; text_uthmani?: string }[];
}

export interface CrossingAyah {
  surah: number;
  ayah: number;
  text: string;
}

export interface CrossingPassage {
  surah: number;
  fromAyah: number;
  toAyah: number;
  ayahs: CrossingAyah[];
}

/** Reference text for one take from a verse list: the first surah
 *  in the list (a Tilawa session covers a single surah). Ayah-end
 *  ornaments (char_type 'end') are not spoken words. */
export function pageExpected(verses: CrossingVerse[]): CrossingPassage | null {
  const bySurah = new Map<number, { ayah: number; text: string }[]>();
  for (const v of mergeFragments(verses)) {
    const [s, a] = v.verse_key.split(':').map(Number);
    if (!Number.isFinite(s) || !Number.isFinite(a)) continue;
    // A regrouped fragment can start well after word one. The model
    // always addresses the original, complete ayah.
    const text = v.readerReference?.trim() || v.words
      .filter((w) => w.char_type_name !== 'end')
      .map((w) => w.text_uthmani ?? '')
      .join(' ')
      .trim();
    if (!text) continue;
    const list = bySurah.get(s) ?? [];
    list.push({ ayah: a, text });
    bySurah.set(s, list);
  }
  const first = [...bySurah.entries()][0];
  if (!first) return null;
  const [surah, ayahs] = first;
  return {
    surah,
    fromAyah: ayahs[0].ayah,
    toAyah: ayahs[ayahs.length - 1].ayah,
    ayahs: ayahs.map((a) => ({ surah, ayah: a.ayah, text: a.text })),
  };
}

// Use original word positions for old cached pages without full text.
// Keep the legacy last-copy rule only if no positions were supplied.
function mergeFragments(verses: CrossingVerse[]): CrossingVerse[] {
  const byKey = new Map<string,CrossingVerse>();
  for (const v of verses) {
    const old = byKey.get(v.verse_key);
    if (!old || v.readerReference?.trim()) { byKey.set(v.verse_key, v); continue; }
    if (old === v || old.readerReference?.trim()) continue;
    const words = [...old.words,...v.words].filter(w=>w.char_type_name!=='end');
    if (!words.every(w=>Number.isInteger(w.position) && w.position!>0)) {
      byKey.set(v.verse_key,v); continue;
    }
    const raw = new Map(words.map(w=>[w.position!, w]));
    byKey.set(v.verse_key,{...v,words:[...raw.values()].sort((a,b)=>a.position!-b.position!)});
  }
  return [...byKey.values()];
}

export function extendedExpected(
  surah: number,
  lists: CrossingVerse[][],
): CrossingPassage | null {
  const verses = lists.flat().filter(v=>v.verse_key.startsWith(surah+':')).sort(
    (a, b) => Number(a.verse_key.split(':')[1]) - Number(b.verse_key.split(':')[1]),
  );
  return verses.length ? pageExpected(verses) : null;
}

/** Declared-passage size cap (~700 words / 60 ayahs from the start)
 *  so extending past the page end never declares a whole long
 *  surah to the tracker. Applies to BOTH mic variants from v1.37
 *  (Improved had it since v1.35). At least two ayahs always pass,
 *  so one very long ayah (2:282) is never trimmed away. */
export const MIC_SESSION_WORD_CAP = 700;
export function capSessionAyahs<T extends { text: string }>(ayahs: T[]): T[] {
  const out: T[] = [];
  let words = 0;
  for (const a of ayahs) {
    const n = a.text.split(/\s+/).filter(Boolean).length;
    if (out.length >= 2 && (words + n > MIC_SESSION_WORD_CAP || out.length >= 60)) break;
    out.push(a);
    words += n;
  }
  return out.length ? out : ayahs.slice(0, 1);
}

/** v1.37: does a page change keep the live take? Only an adjacent
 *  turn (±1 page, the reciter following the text) during recording,
 *  with no edition switch. A far jump or an edition switch still
 *  ends the take exactly as before. */
export function keepTakeOnPageChange(input: {
  micState: string;
  prevPage: number;
  nextPage: number;
  editionChanged: boolean;
}): boolean {
  if (input.micState !== 'recording') return false;
  if (input.editionChanged) return false;
  return Math.abs(input.nextPage - input.prevPage) === 1;
}

export type BoundaryAction = 'none' | 'extend' | 'extend-topmost' | 'next-surah';

/** v1.37 boundary watcher decision, polled once a second while
 *  recording (ReaderScreen checkReanchor):
 *  - 'extend': the last locked ayah is within 2 ayahs of the
 *    declared passage end and the surah continues past it — roll
 *    the segment over anchored at the locked ayah with a freshly
 *    extended passage BEFORE the tracker runs off the end. The
 *    caller verifies the new passage really extends further and
 *    otherwise keeps the old segment (no churn).
 *  - 'extend-topmost': the visible topmost ayah is already past
 *    the passage end (page turned / scrolled beyond it) — roll
 *    over anchored at the topmost ayah.
 *  - 'next-surah': the passage ends at the surah's final ayah, the
 *    tracker locked that ayah, and it is now holding (speech no
 *    longer matches) or the visible topmost ayah is already the
 *    next surah — roll over into the next surah. Lock-quiet alone
 *    never fires this (a lagging tracker inside a long final ayah
 *    must not be restarted out from under the reciter). */
export function boundaryAction(input: {
  segmentSurah: number | null;
  passageEndAyah: number | null;
  surahAyahCount: number | null;
  lastLocked: { surah: number; ayah: number } | null;
  topmost: { surah: number; ayah: number } | null;
  holdingMs: number;
}): BoundaryAction {
  const { segmentSurah, passageEndAyah, surahAyahCount, lastLocked, topmost, holdingMs } = input;
  if (segmentSurah === null || passageEndAyah === null) return 'none';
  const atSurahEnd = surahAyahCount !== null && passageEndAyah >= surahAyahCount;
  if (atSurahEnd) {
    const lockedFinal =
      lastLocked !== null &&
      lastLocked.surah === segmentSurah &&
      lastLocked.ayah >= (surahAyahCount as number);
    const topmostNext = topmost !== null && topmost.surah === segmentSurah + 1;
    if (segmentSurah < 114 && lockedFinal && (holdingMs >= 1500 || topmostNext)) return 'next-surah';
    return 'none';
  }
  if (
    topmost !== null &&
    topmost.surah === segmentSurah &&
    topmost.ayah > passageEndAyah
  ) {
    return 'extend-topmost';
  }
  if (
    lastLocked !== null &&
    lastLocked.surah === segmentSurah &&
    lastLocked.ayah >= passageEndAyah - 2
  ) {
    return 'extend';
  }
  return 'none';
}

/** Highlights that belong on one rendered page: word keys are
 *  surah:ayah:token, a page owns the ayahs it renders (a split
 *  ayah renders on both pages under the same verse_key, so its
 *  lit words show on whichever page is in view). */
export function filterHighlightsForPage(
  highlighted: ReadonlySet<string>,
  verses: readonly { verse_key: string }[],
): Set<string> {
  const verseKeys = new Set(verses.map((v) => v.verse_key));
  const filtered = new Set<string>();
  for (const k of highlighted) {
    const cut = k.lastIndexOf(':');
    if (cut > 0 && verseKeys.has(k.slice(0, cut))) filtered.add(k);
  }
  return filtered;
}

/** One ayah of context only when adjacent. Stop at the first hole in cached pages. */
export function contiguousPassage<T extends {surah:number;ayah:number}>(list:T[], start:number):T[] {
  if (!list[start]) return [];
  const adjacent=(a:T,b:T)=>a.surah===b.surah && a.ayah+1===b.ayah;
  const from = start>0 && adjacent(list[start-1],list[start]) ? start-1 : start;
  let end=start+1;
  while(end<list.length && adjacent(list[end-1],list[end]))end++;
  return list.slice(from,end);
}
