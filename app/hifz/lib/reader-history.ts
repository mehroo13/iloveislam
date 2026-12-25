// app/hifz/lib/reader-history.ts — pure URL state for the ONE
// Mushaf reader (ReaderScreen), wherever it is mounted: `/`,
// `/hifz/mushaf` and `/hifz/mushaf/[page]` (website unification,
// 2026-12-25). Two jobs:
//
// 1. Deep links: page / surah / ayah / edition / mode / memorize
//    params inherited from the retired secondary readers
//    (MushafReader's ?page=&mode=&memorize=1, MushafPageView's
//    /hifz/mushaf/[page]) plus surah/ayah/edition, parsed and
//    validated here so the reader lands on the exact location —
//    never a generic homepage that loses it.
// 2. Overlay history: panel / tafsir / settings-stack / tabs /
//    immersive state encoded in the query string, so browser
//    Back closes ONE layer at a time and Forward restores it,
//    with no dummy entries: a layer is pushed only when the user
//    opens/deepens it, and a direct (Google) load pushes nothing.
//
// This module is pure (no DOM, no React) and unit-tested in
// tests/reader-history.test.mjs. It never touches Quran text,
// editions' page boundaries, fonts, tajweed or mic grading — it
// only names locations and layers the reader already owns.

export const READER_EDITION_IDS = [
  'madani-1405',
  'madani-1421',
  'madani-1441',
  'indopak',
  'indopak-13',
  'indopak-16',
] as const;
export type ReaderEditionId = (typeof READER_EDITION_IDS)[number];

export type ReaderPanel =
  | 'dashboard'
  | 'sheet'
  | 'gift'
  | 'settings'
  | 'mistakes';
export const READER_PANELS: readonly ReaderPanel[] = [
  'dashboard',
  'sheet',
  'gift',
  'settings',
  'mistakes',
];

export type TafsirMode = 'read' | 'compare' | 'saved';

/** Everything about the reader's open layers that Back/Forward
 *  must restore. `search` is deliberately NOT here: the search
 *  overlay already owns its `?search=` entries (2026-11-30). */
export interface ReaderOverlayState {
  panel: ReaderPanel | null;
  /** Dashboard tab id (only meaningful with panel=dashboard). */
  dashboardTab: string | null;
  /** Chapter-sheet tab: juz | surah | bookmarks. */
  sheetTab: string | null;
  /** Settings sub-screen stack, outermost first ([] = main). */
  settingsStack: string[];
  /** Ayah whose tafsir sheet is open, "surah:ayah". */
  tafsir: string | null;
  tafsirMode: TafsirMode;
  immersive: boolean;
  /** Practice-modes sheet open. */
  modes: boolean;
}

export const EMPTY_OVERLAY: ReaderOverlayState = {
  panel: null,
  dashboardTab: null,
  sheetTab: null,
  settingsStack: [],
  tafsir: null,
  tafsirMode: 'read',
  immersive: false,
  modes: false,
};

const VERSE_KEY_RE = /^(\d{1,3}):(\d{1,3})$/;

export function parseVerseKey(
  raw: string | null | undefined,
): { surah: number; ayah: number; key: string } | null {
  if (!raw) return null;
  const m = VERSE_KEY_RE.exec(raw.trim());
  if (!m) return null;
  const surah = Number(m[1]);
  const ayah = Number(m[2]);
  if (surah < 1 || surah > 114 || ayah < 1 || ayah > 286) return null;
  return { surah, ayah, key: `${surah}:${ayah}` };
}

/** Settings screen ids are camelCase identifiers; anything else in
 *  a hand-typed URL is dropped rather than trusted. */
const SCREEN_ID_RE = /^[A-Za-z][A-Za-z0-9]{0,40}$/;

export function parseOverlayState(params: URLSearchParams): ReaderOverlayState {
  const panelRaw = params.get('panel');
  // Back-compat: feature screens link back to /?dashboard=1&tab=X.
  const dashboardCompat = params.get('dashboard') === '1';
  const panel: ReaderPanel | null =
    panelRaw && (READER_PANELS as readonly string[]).includes(panelRaw)
      ? (panelRaw as ReaderPanel)
      : dashboardCompat
        ? 'dashboard'
        : null;
  const tafsir = parseVerseKey(params.get('tafsir'));
  const modeRaw = params.get('tafsirMode');
  const settingsStack =
    panel === 'settings'
      ? (params.get('settings') ?? '')
          .split(',')
          .filter((s) => SCREEN_ID_RE.test(s))
          .slice(0, 6)
      : [];
  return {
    panel,
    dashboardTab: panel === 'dashboard' ? params.get('tab') : null,
    sheetTab:
      panel === 'sheet' &&
      ['juz', 'surah', 'bookmarks'].includes(params.get('sheetTab') ?? '')
        ? params.get('sheetTab')
        : null,
    settingsStack,
    tafsir: tafsir ? tafsir.key : null,
    tafsirMode:
      tafsir && (modeRaw === 'compare' || modeRaw === 'saved')
        ? modeRaw
        : 'read',
    immersive: params.get('immersive') === '1',
    modes: params.get('modes') === '1',
  };
}

/** Write overlay state into a copy of `params`, preserving every
 *  unrelated param (page/surah/ayah/edition/mode/search/…). The
 *  legacy dashboard=1 spelling is normalised to panel=dashboard. */
export function withOverlayState(
  params: URLSearchParams,
  state: ReaderOverlayState,
): URLSearchParams {
  const q = new URLSearchParams(params);
  q.delete('dashboard');
  const set = (k: string, v: string | null) => {
    if (v) q.set(k, v);
    else q.delete(k);
  };
  set('panel', state.panel);
  set('tab', state.panel === 'dashboard' ? state.dashboardTab : null);
  set('sheetTab', state.panel === 'sheet' ? state.sheetTab : null);
  set(
    'settings',
    state.panel === 'settings' && state.settingsStack.length > 0
      ? state.settingsStack.join(',')
      : null,
  );
  set('tafsir', state.tafsir);
  set(
    'tafsirMode',
    state.tafsir && state.tafsirMode !== 'read' ? state.tafsirMode : null,
  );
  set('immersive', state.immersive ? '1' : null);
  set('modes', state.modes ? '1' : null);
  return q;
}

export function overlayEquals(
  a: ReaderOverlayState,
  b: ReaderOverlayState,
): boolean {
  return (
    a.panel === b.panel &&
    a.dashboardTab === b.dashboardTab &&
    a.sheetTab === b.sheetTab &&
    a.settingsStack.join(',') === b.settingsStack.join(',') &&
    a.tafsir === b.tafsir &&
    a.tafsirMode === b.tafsirMode &&
    a.immersive === b.immersive &&
    a.modes === b.modes
  );
}

/** How a user-driven overlay change should enter history:
 *  - 'push': a layer opened or deepened (Back must close it,
 *    Forward must restore it).
 *  - 'back': a layer closed/shallowed via the UI — pop the entry
 *    we pushed for it, so Forward reopens it. Only valid when the
 *    current entry is one we pushed; the caller falls back to
 *    'replace' on a direct load.
 *  - 'replace': context-only change (tab switch) — rewrite the
 *    current entry so Back/Forward restore the same context
 *    without minting an entry per tab tap.
 *  - 'none': no change. */
export type OverlayHistoryAction = 'push' | 'back' | 'replace' | 'none';

function depth(s: ReaderOverlayState): number {
  let d = 0;
  if (s.panel) d += 1;
  if (s.panel === 'settings') d += s.settingsStack.length;
  if (s.tafsir) d += 1 + (s.tafsirMode !== 'read' ? 1 : 0);
  if (s.immersive) d += 1;
  if (s.modes) d += 1;
  return d;
}

export function overlayHistoryAction(
  prev: ReaderOverlayState,
  next: ReaderOverlayState,
): OverlayHistoryAction {
  if (overlayEquals(prev, next)) return 'none';
  const dPrev = depth(prev);
  const dNext = depth(next);
  // Panel swap at the same depth (Dashboard -> Settings) is a new
  // layer: Back returns to the panel it came from.
  if (dNext > dPrev) return 'push';
  if (dNext < dPrev) return 'back';
  if (prev.panel !== next.panel || prev.tafsir !== next.tafsir) return 'push';
  // Same depth, same layers: tab / tafsir-mode-read context only.
  return 'replace';
}

/* ---------------------------------------------------------------- */
/* Deep links                                                        */
/* ---------------------------------------------------------------- */

export interface ReaderDeepLink {
  /** Explicit mushaf page (route segment wins over ?page=). */
  page: number | null;
  surah: number | null;
  /** "surah:ayah" anchor, when given. */
  ayah: string | null;
  edition: ReaderEditionId | null;
  /** Page flow from the secondary reader's ?mode=. */
  flow: 'continuous' | 'page' | null;
  /** A practice mode (?mode=recite …) owns the landing: the
   *  stored-position restore must not run over it. */
  practiceMode: string | null;
  memorize: boolean;
  layout: 'text' | 'translation' | null;
}

const PRACTICE_MODES = ['recite', 'listen', 'memorise', 'memorize', 'test', 'reading'];

export function parseDeepLink(
  params: URLSearchParams,
  routePage?: number | null,
): ReaderDeepLink {
  const intIn = (raw: string | null, lo: number, hi: number): number | null => {
    if (raw === null || raw.trim() === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
  };
  // Largest edition is Indo-Pak 13-line (847 pages); the reader
  // clamps to the selected edition's real total.
  const page =
    routePage != null && Number.isInteger(routePage) && routePage >= 1
      ? Math.min(routePage, 847)
      : intIn(params.get('page'), 1, 847);
  const ayahParsed =
    parseVerseKey(params.get('ayah')) ??
    (() => {
      const s = intIn(params.get('surah'), 1, 114);
      const a = intIn(params.get('ayahNumber') ?? params.get('verse'), 1, 286);
      return s && a ? parseVerseKey(`${s}:${a}`) : null;
    })();
  const surah =
    ayahParsed?.surah ?? intIn(params.get('surah'), 1, 114);
  const editionRaw = params.get('edition');
  const edition =
    editionRaw && (READER_EDITION_IDS as readonly string[]).includes(editionRaw)
      ? (editionRaw as ReaderEditionId)
      : editionRaw === 'indopak-9' || editionRaw === 'qudratullah'
        ? 'indopak'
        : null;
  const modeRaw = params.get('mode');
  const flow =
    modeRaw === 'continuous' || modeRaw === 'page' ? modeRaw : null;
  const layoutRaw = params.get('layout');
  return {
    page,
    surah,
    ayah: ayahParsed ? ayahParsed.key : null,
    edition,
    flow,
    practiceMode:
      modeRaw && PRACTICE_MODES.includes(modeRaw) ? modeRaw : null,
    memorize: params.get('memorize') === '1' || params.get('memorise') === '1',
    layout:
      layoutRaw === 'text' || layoutRaw === 'translation' ? layoutRaw : null,
  };
}

/** True when the link names a location the reader must honour
 *  instead of the stored resume position. */
export function deepLinkHasLocation(link: ReaderDeepLink): boolean {
  return link.page !== null || link.surah !== null || link.ayah !== null;
}
