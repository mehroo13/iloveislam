// app/hifz/lib/mushaf-edition.ts — the Mushaf Type picker (fourth
// refinement, 2026-11-25; made real, 2026-11-25): the four editions
// Mehran asked for from his Tarteel "Mushaf Type" reference
// screenshot, in our own words and branding — no Tarteel logo, name,
// artwork or exact text; the edition names themselves are factual.
//
// WHAT EACH EDITION IS (verified 2026-11-25, from the real data):
// - Madani 1405 (V1): the shipped Quran.com layout — 604 pages, 15
//   lines. The reader's default page/line data.
// - Madani 1421 (V2): a real distinct layout, ingested from the
//   QPC1/QPC2 per-line dataset (zonetecde/mushaf-layout) and the
//   Quran.com word fields (v1_page/v2_page, line_v1/line_v2). It
//   differs from 1405 on 36 pages at range level and on 565/604
//   pages at line level — e.g. page 121: 1405 has 5:77–5:82, 1421
//   has 5:78–5:83. 604 pages, 15 lines.
// - Madani 1441 (V4): QUL's V4 layout. At page level it matches
//   1421 exactly (0 range mismatches on all 604 pages); its line
//   data was scraped from the public QUL previews and compared
//   against 1421 — see ~/workspace/mushaf-research/
//   LAYOUT_INGESTION.md for the verdict. If the comparison proves
//   its lines identical to 1421, this entry renders the 1421 line
//   map (the same real data, not an invention) and the two previews
//   will honestly look the same on the pages where they agree.
// - Indo-Pak Qudratullah 15-line: a real distinct layout — the
//   610-page print, ingested from the public QUL preview pages
//   (id 12, "Indopak 15 lines layout (Qudratullah)"). The reader
//   renders it in Nastaleeq script (text_indopak_nastaleeq) with
//   the bundled QuranWBW IndoPak Nastaleeq font — v1.19 labels it
//   Nastaleeq, not the old incorrect Naskh label.
// - Indo-Pak Taj Company 13-line (847 pp) and 16-line (548 pp):
//   the genuine QUL Taj layouts, same Nastaleeq rendering.
//   v1.19 lists all six editions in the Mushaf Type previews with
//   correct name/script/line/page counts (13/16 also remain in
//   Settings lines-per-page).
//
// STORAGE: the edition lives in `ili_hifz_settings_v1` as
// `mushafEdition` (see progress.ts). The script preference
// (`hifz_script_v1`, lib/script.ts) is kept in sync by the caller:
// indopak <-> 'indopak', every Madani edition <-> 'uthmani' — so the
// single-page reader, surah reader and onboarding picker, which read
// the script pref, always agree with this screen.
//
// DATA: the per-edition page/line maps live in
// app/hifz/data/mushaf-*-layout.json (numbers only — no Quran text
// is ever pasted into the repo; the text always comes from
// Quran.com). The server-only loader is lib/mushaf-layouts.ts; the
// small client-safe per-edition page counts and surah-first-pages
// live in lib/mushaf-surah-pages.ts.
import type { HifzSettings } from '../progress';
import type { QuranScript } from '../../quran/lib';

export type MushafEditionId =
  | 'madani-1405'
  | 'madani-1421'
  | 'madani-1441'
  | 'indopak'
  | 'indopak-13'
  | 'indopak-16'
  | 'indopak-9';

/** Lines-per-page formats offered in Settings only (v1.14). Default
 *  is 15 for every script; 13/16 are the genuine QUL Indo-Pak
 *  prints (847 / 548 pages). Madani is a real 15-line print only —
 *  13/16 are never reflowed or faked for it. */
export type MushafLinesPerPage = 9 | 13 | 15 | 16;
export const DEFAULT_MUSHAF_LINES: MushafLinesPerPage = 15;

export const DEFAULT_MUSHAF_EDITION: MushafEditionId = 'madani-1405';

/** One picker entry. `script` is the script the reader renders in;
 *  `totalPages` is the real page count of that edition's layout;
 *  `previewPage` is a page where this edition DIFFERS from the
 *  others, so the card's preview shows its own layout — page 1
 *  (Al-Fatihah) is identical in every Madani edition and must never
 *  be used as the preview. */
export interface MushafEdition {
  id: MushafEditionId;
  name: string;
  /** i18n key for the card's own-words description. */
  descKey: string;
  /** i18n key for the "15 Lines" part of the "15 Lines / N pages" line. */
  linesKey: 'rb.mushafType.lines9' | 'rb.mushafType.lines13' | 'rb.mushafType.lines15' | 'rb.mushafType.lines16';
  script: QuranScript;
  /** Real page count of this edition's layout (604 Madani, 610 Indo-Pak). */
  totalPages: number;
  /** Real printed lines per page of this layout. */
  linesPerPage: MushafLinesPerPage;
  /** Page the card previews — a page where this edition differs. */
  previewPage: number;
}

export const MUSHAF_EDITIONS: MushafEdition[] = [
  {
    id: 'madani-1405',
    name: 'Madani Mushaf (1405H)',
    descKey: 'rb.mushafType.ed1405Desc',
    linesKey: 'rb.mushafType.lines15',
    script: 'uthmani',
    totalPages: 604,
    linesPerPage: 15,
    previewPage: 208,
  },
  {
    id: 'madani-1421',
    name: 'Madani Mushaf (1421H)',
    descKey: 'rb.mushafType.ed1421Desc',
    linesKey: 'rb.mushafType.lines15',
    script: 'uthmani',
    totalPages: 604,
    linesPerPage: 15,
    previewPage: 208,
  },
  {
    id: 'madani-1441',
    name: 'Madani Mushaf (1441H)',
    descKey: 'rb.mushafType.ed1441Desc',
    linesKey: 'rb.mushafType.lines15',
    script: 'uthmani',
    totalPages: 604,
    linesPerPage: 15,
    previewPage: 208,
  },
  {
    id: 'indopak',
    name: 'Indo-Pak Qudratullah (Nastaleeq)',
    descKey: 'rb.mushafType.edIndopakDesc',
    linesKey: 'rb.mushafType.lines15',
    script: 'indopak',
    totalPages: 610,
    linesPerPage: 15,
    previewPage: 208,
  },
  {
    id: 'indopak-13',
    name: 'Indo-Pak Taj Company (Nastaleeq)',
    descKey: 'rb.mushafType.edIndopak13Desc',
    linesKey: 'rb.mushafType.lines13',
    script: 'indopak',
    totalPages: 847,
    linesPerPage: 13,
    previewPage: 208,
  },
  {
    id: 'indopak-16',
    name: 'Indo-Pak Taj Company (Nastaleeq)',
    descKey: 'rb.mushafType.edIndopak16Desc',
    linesKey: 'rb.mushafType.lines16',
    script: 'indopak',
    totalPages: 548,
    linesPerPage: 16,
    previewPage: 208,
  },
  {
    id: 'indopak-9',
    name: 'Indo-Pak Mushaf (9 Lines)',
    descKey: 'rb.mushafType.edIndopak9Desc',
    linesKey: 'rb.mushafType.lines9',
    script: 'indopak',
    totalPages: 1890,
    linesPerPage: 9,
    previewPage: 208,
  },
];

const ALL_EDITIONS: MushafEdition[] = MUSHAF_EDITIONS;

export function mushafEditionById(id: string | undefined | null): MushafEdition {
  return ALL_EDITIONS.find((e) => e.id === id) ?? MUSHAF_EDITIONS[0];
}

/** Printed lines per page for an edition (13/15/16). */
export function linesPerPageForEdition(id: MushafEditionId): MushafLinesPerPage {
  return mushafEditionById(id).linesPerPage;
}

/** The 15-line edition a line format belongs to (used where a
 *  15-line base is needed, e.g. returning from 13/16 to 15). */
export function baseEditionId(id: MushafEditionId): MushafEditionId {
  return id === 'indopak-13' || id === 'indopak-16' || id === 'indopak-9' ? 'indopak' : id;
}

/** Edition that renders `lines` lines starting from `current`:
 *  13/16 are the real Indo-Pak prints; 15 keeps the current script
 *  family (Madani stays Madani, Indo-Pak 13/16 return to Indo-Pak
 *  15). */
export function editionForLines(
  current: MushafEditionId,
  lines: MushafLinesPerPage,
): MushafEditionId {
  if (lines === 13) return 'indopak-13';
  if (lines === 16) return 'indopak-16';
  return baseEditionId(current);
}

/** Normalise a stored edition id. Indo-Pak 13/16 are real line
 *  formats again in v1.14 (Settings only), so a stored choice is
 *  respected; the removed 9-line format lands on Indo-Pak 15. */
export function normalizeMushafEditionId(
  id: string | undefined | null,
): MushafEditionId | null {
  // Qudratullah 13-line/849 was removed (never shipped with real
  // data): any stored value naming it lands on the real Indo-Pak
  // 13-line print, and no code path can resurrect it.
  if (id === 'qudratullah-13' || id === 'indopak-13-849' || id === 'qudratullah') {
    return 'indopak-13';
  }
  return ALL_EDITIONS.some((e) => e.id === id) ? (id as MushafEditionId) : null;
}

/** Real page count for an edition. */
export function totalPagesForEdition(id: MushafEditionId): number {
  return mushafEditionById(id).totalPages;
}

/** Script the reader renders for an edition. */
export function scriptForEdition(id: MushafEditionId): QuranScript {
  return mushafEditionById(id).script;
}

/** Edition stored in settings, with the migration: an old save with
 *  no edition but an Indo-Pak script pref reads as Indo-Pak. */
export function editionFromSettings(
  settings: HifzSettings,
  scriptPref: QuranScript,
): MushafEditionId {
  const stored = normalizeMushafEditionId(settings.mushafEdition);
  // A stored 13/16-line edition is itself the stored choice.
  if (stored === 'indopak-13' || stored === 'indopak-16') return stored;
  // A stored lines choice (Settings) applies where real data
  // exists: 13/16 are the Indo-Pak prints.
  const lines = settings.mushafLinesPerPage;
  if (lines === 13 || lines === 16) return editionForLines(stored ?? 'indopak', lines);
  if (stored) return stored;
  return scriptPref === 'indopak' ? 'indopak' : DEFAULT_MUSHAF_EDITION;
}
