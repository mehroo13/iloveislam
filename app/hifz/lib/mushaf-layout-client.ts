// app/hifz/lib/mushaf-layout-client.ts — client-side edition layout
// maps (v1.16). The five layout JSONs (numbers only, gzip 64-73 KB
// each) are bundled as lazily-loaded chunks — never in the initial
// bundle — so an edition page can be constructed OFFLINE from any
// cached Madani 1405 pages, and edition switches can land on the
// equivalent ayah without the network. Layout data grant: QUL
// maintainer (GitHub issue #596) — free for personal/commercial
// use, bundling/offline/modification permitted, attribution given
// in the credits regardless.

import type { MushafEditionId } from './mushaf-edition';
import type { MushafVerse, MushafWord } from './fetch';

export interface EditionLayout {
  edition: MushafEditionId;
  totalPages: number;
  linesPerPage: 13 | 15 | 16;
  pageRanges: Record<string, [string, string]>;
  surahFirstPage: Record<string, number>;
  v1Pages: Record<string, number[]>;
  words: Record<string, [number, number][]>;
}

const LOADERS: Record<Exclude<MushafEditionId, 'madani-1405'>, () => Promise<{ default: unknown }>> = {
  'madani-1421': () => import('../data/mushaf-v2-layout.json'),
  'madani-1441': () => import('../data/mushaf-v4-layout.json'),
  indopak: () => import('../data/mushaf-indopak-layout.json'),
  'indopak-13': () => import('../data/mushaf-indopak13-layout.json'),
  'indopak-16': () => import('../data/mushaf-indopak16-layout.json'),
};

const cache = new Map<MushafEditionId, Promise<EditionLayout | null>>();

export function loadEditionLayout(edition: MushafEditionId): Promise<EditionLayout | null> {
  if (edition === 'madani-1405') return Promise.resolve(null);
  let p = cache.get(edition);
  if (!p) {
    p = LOADERS[edition]()
      .then((m) => m.default as EditionLayout)
      .catch(() => { cache.delete(edition); return null; }); // v1.24: a failed load must be retryable, not cached forever
    cache.set(edition, p);
  }
  return p;
}

function arabicIndic(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
}

/** Regroup Madani 1405 page data into one edition page. Pure; same
 *  contract as the server regroup (lib/mushaf-layouts.ts): words
 *  land only where the map puts them, the ayah-end rosette is
 *  synthesised only on the page where the ayah ends. */
export function regroupEditionPageClient(
  layout: EditionLayout,
  editionPage: number,
  v1PagesData: MushafVerse[][],
): MushafVerse[] {
  const byVerse = new Map<string, { verse: MushafVerse; words: MushafWord[] }>();
  for (const pageVerses of v1PagesData) {
    for (const verse of pageVerses) {
      let entry = byVerse.get(verse.verse_key);
      if (!entry) {
        entry = { verse, words: [] };
        byVerse.set(verse.verse_key, entry);
      }
      const map = layout.words[verse.verse_key];
      if (!map) continue;
      for (const w of verse.words) {
        if (w.char_type_name === 'end') continue;
        const pos = map[w.position - 1];
        if (!pos) continue;
        const [ep, el] = pos;
        if (ep !== editionPage) continue;
        // v1.24: the same word can arrive from two supplying V1
        // pages — dedupe identical copies, fail loudly on conflict
        // (upstream corruption must surface as the page-error state,
        // never render a duplicated or wrong Quran word).
        const existing = entry.words.find((word) => word.position === w.position);
        if (existing) {
          if (existing.text_uthmani !== w.text_uthmani || existing.text_indopak !== w.text_indopak) {
            throw new Error(`Conflicting Quran word ${verse.verse_key}:${w.position}`);
          }
          continue;
        }
        entry.words.push({ ...w, page_number: ep, line_number: el });
      }
    }
  }
  const out: MushafVerse[] = [];
  for (const [key, entry] of byVerse) {
    if (entry.words.length === 0) continue;
    const map = layout.words[key];
    const words = [...entry.words].sort((a, b) => a.position - b.position);
    const last = map?.[map.length - 1];
    if (last && last[0] === editionPage) {
      const ayah = Number(key.split(':')[1]) || 0;
      words.push({
        text_uthmani: arabicIndic(ayah),
        text_indopak: arabicIndic(ayah),
        line_number: last[1],
        page_number: editionPage,
        position: map.length + 1,
        char_type_name: 'end',
      });
    }
    const full = entry.verse.words.filter(w => w.char_type_name !== 'end');
    // A fragment needs its complete reference even when the layout
    // map's word count differs from the payload's (Workstream C).
    const split = full.length > 0 && (words[0].position !== 1 || last[0] !== editionPage);
    if (split) {
      const readerFirstToken = full.slice(0,words[0].position-1).reduce((n,w) =>
        n + (w.text_uthmani.match(/\S+/g)?.length ?? 0),0);
      out.push({...entry.verse, words, readerFirstToken,
        readerReference:full.map(w=>w.text_uthmani).join(' ')});
    } else out.push({ ...entry.verse, words });
  }
  out.sort((a, b) => {
    const [sa, aa] = a.verse_key.split(':').map(Number);
    const [sb, ab] = b.verse_key.split(':').map(Number);
    return sa - sb || aa - ab;
  });
  return out;
}

/** Edition page containing a verse's first word (equivalent-ayah
 *  landing on edition switch, offline-capable). */
export function editionPageForVerse(layout: EditionLayout, verseKey: string): number | null {
  const map = layout.words[verseKey];
  return map && map.length > 0 ? map[0][0] : null;
}
