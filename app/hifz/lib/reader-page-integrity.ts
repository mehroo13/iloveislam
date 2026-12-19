// app/hifz/lib/reader-page-integrity.ts — structural validation of a
// reader page before it is cached or served offline (v1.24, gated
// adoption of the ChatGPT page-guard idea).
//
// GATES (why this is not the exact-slot validator as shipped there):
//  - Legacy cached offline pages stay valid: a page whose first ayah
//    is a continuation (first word position > 1) and trimmed entries
//    without verse-level text_uthmani are ACCEPTED. Rejecting them
//    would break offline reading for existing users until re-download.
//  - Validation never blocks the online fetch path on loading a
//    layout map, and never rejects a fetched page outright: an
//    invalid fetched page is simply not cached (a valid cached copy,
//    when one exists, is preferred).
//  - No fetch timeout is imposed here (slow-but-working connections
//    must still deliver the page).
// What IS checked, on every path: page-number match, non-empty
// verses/words, no duplicate (verse_key, position), word text
// present, positions positive integers. Exact slot/line agreement
// with the bundled edition maps is covered by the corpus/layout
// tests, which run against the real maps for every page.

// Structural shape only (no import of reader-page: keeps this module
// dependency-free so it can validate cached JSON of any vintage).
interface PageLike {
  page?: unknown;
  verses?: {
    verse_key?: unknown;
    words?: { position?: unknown; text_uthmani?: unknown; text_indopak?: unknown }[];
  }[];
}

export interface PageIntegrityResult {
  ok: boolean;
  problems: string[];
}

/** Pure structural check. `expectedPage` is the requested page. */
export function validateReaderPage(
  data: unknown,
  expectedPage: number,
): PageIntegrityResult {
  const problems: string[] = [];
  if (typeof data !== 'object' || data === null) {
    return { ok: false, problems: ['not an object'] };
  }
  const page = data as PageLike;
  if (page.page !== expectedPage) problems.push(`page mismatch: ${String(page.page)} != ${expectedPage}`);
  if (!Array.isArray(page.verses) || page.verses.length === 0) {
    problems.push('no verses');
    return { ok: false, problems };
  }
  const seen = new Set<string>();
  for (const verse of page.verses) {
    if (!verse || typeof verse.verse_key !== 'string' || !/^\d+:\d+$/.test(verse.verse_key)) {
      problems.push(`bad verse_key: ${String(verse?.verse_key)}`);
      continue;
    }
    const words = verse.words ?? [];
    if (words.length === 0) {
      problems.push(`verse ${verse.verse_key} has no words`);
      continue;
    }
    for (const w of words) {
      if (!Number.isInteger(w.position) || (w.position as number) < 1) {
        problems.push(`bad position ${verse.verse_key}:${String(w.position)}`);
        continue;
      }
      const key = `${verse.verse_key}:${w.position}`;
      if (seen.has(key)) problems.push(`duplicate word ${key}`);
      seen.add(key);
      // End markers carry their glyph in text_uthmani too; every
      // rendered word must have some text in at least one script.
      if (!w.text_uthmani && !w.text_indopak) {
        problems.push(`empty word text ${key}`);
      }
    }
  }
  return { ok: problems.length === 0, problems };
}
