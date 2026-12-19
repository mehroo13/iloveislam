// app/hifz/lib/settings-search.ts — v1.28 (Labs v1.27 adoption 3).
//
// Settings search matching, shared by both settings surfaces (the
// reader overlay and the standalone /hifz/settings page). Matching
// is diacritic-insensitive: Latin accents and Arabic harakat /
// tatweel are folded away, so an unvowelled Arabic query matches a
// vowelled label and "theme" matches "Thème". Pure — no DOM, no
// React — so the fold is unit-tested directly.

/** Fold text for search comparison: NFKD, strip combining marks
 *  (Latin accents), Arabic harakat/tatweel (U+064B–U+065F, U+0670,
 *  U+0640), lowercase, collapse whitespace. */
export function foldSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[\u0671\u0622\u0623\u0625]/g, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when every folded query word appears in the folded text.
 *  An empty query matches everything. */
export function matchesSearch(query: string, ...texts: string[]): boolean {
  const q = foldSearchText(query);
  if (!q) return true;
  const haystack = foldSearchText(texts.join(' '));
  return q.split(' ').every((word) => haystack.includes(word));
}

export interface SearchableSection<Row> {
  title: string;
  rows: Row[];
}

/** Filter a settings section/row model by query. A section whose
 *  title matches keeps all its rows; otherwise only matching rows
 *  survive, and sections left empty are dropped. Row labels come
 *  from `labelOf` — the data model, never rendered children. */
export function filterSettingsSections<Row, Section extends SearchableSection<Row>>(
  sections: readonly Section[],
  query: string,
  labelOf: (row: Row) => string,
): Section[] {
  if (!foldSearchText(query)) return sections.map((s) => ({ ...s, rows: [...s.rows] }));
  const out: Section[] = [];
  for (const section of sections) {
    if (matchesSearch(query, section.title)) {
      out.push({ ...section, rows: [...section.rows] });
      continue;
    }
    const rows = section.rows.filter((row) => matchesSearch(query, labelOf(row)));
    if (rows.length > 0) out.push({ ...section, rows });
  }
  return out;
}
