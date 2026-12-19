// app/api/quran/word-search/route.ts — THE word search for the one
// search screen (hub + reader overlay + voice, 2026-11-30 rebuild).
// Two modes, both edition-aware:
//
//   ?q=<word>&edition=<id>[&limit=N][&surah=N][&translation=T]
//     — ayahs containing the word, each with its mushaf page in the
//       selected edition and its translation. Matching is Quran.com
//       v4 search, which matches Arabic words diacritic-insensitively
//       (a typed undiacritized word finds the Uthmani text) — but a
//       DIACRITIZED query is a different search upstream (الله 2344
//       vs اللَّهُ 1567 total matches, verified 2026-11-30), so the
//       route strips diacritics from the query before sending it.
//     The results are re-ranked exact-word-match first (a result
//       whose matched word carries Quran.com's highlight flag sorts
//       first).
//     `limit` caps the returned rows (default 20, max 20 — the
//       screen's cap). `surah=N` scopes the search to one surah:
//       the whole surah is scanned locally (verses/by_chapter) so
//       the count is complete, not an estimate.
//     `translation=T` is the translation the rows show: the user's
//       setting (Khattab 131 by default — the same default the coach
//       shows). Khattab is not a v4 resource, so it is substituted
//       from the open quran-api dataset, exactly like the coach does;
//       any other id is fetched from v4 as-is.
//   ?verse=S:A&edition=<id>  — the mushaf page one ayah starts on,
//     so a "1:4" reference jumps to the ayah itself, not the surah's
//     first page.
//
// Quran text is never pasted into the repo — ayah text comes from
// Quran.com at request time. Page numbers are real: Madani 1405
// takes the verse's own page_number from Quran.com; 1421 / 1441 /
// Indo-Pak take the first word's page from the edition's own layout
// map (server-only numbers, lib/mushaf-layouts.ts).
//
// TRUTHFUL COUNTS (2026-11-30): Quran.com's search endpoint IGNORES
// the `page` parameter (verified: page=1 and page=2 return the same
// verses), so there is no honest "page 2" — this route fetches one
// page and returns exactly what it got. `total` is the number of
// rows actually returned; `totalMatches` is the upstream total
// ("2,156 matches in the Quran"), shown so the user can narrow the
// search. There is no Load more for word search. (The `size`
// parameter is also approximate upstream — size=20 returns 7 rows
// for "mercy" — so the route asks for 3× the rows wanted and slices
// to the limit.)
//
// TRANSLATIONS (2026-11-30, fixed 2026-11-30): the upstream search
// returns translations ONLY when the query matched the translation
// text — an Arabic query comes back with `translations: []`. So
// every result that arrives without a translation in the USER'S
// translation gets one from a by_key fetch (cached). The upstream
// search's embedded translation is Saheeh International (20): it is
// only used when the user asked for 20. Khattab (131, the default)
// is substituted from the open quran-api dataset, exactly like the
// coach — a result whose translation fetch fails ships without one.
// Translation text is stripped of footnote markers (<sup>…</sup>)
// and all other markup, so "…Recompense.1" never reaches the UI.
//
// NOTE: this is NOT /api/quran/search — that path was the
// same-origin proxy the old hub and voice search used, and it is
// retired for search (its `search` path no longer proxies).
// This route is the one search backend.
import { NextResponse } from 'next/server';

import { getSurahById } from '@/app/hifz/surahs';
import { layoutForEdition } from '@/app/hifz/lib/mushaf-layouts';
import { mushafEditionById, type MushafEditionId } from '@/app/hifz/lib/mushaf-edition';
import { normalizeArabic } from '@/app/hifz/lib/arabic-normalize';
import { fetchKhattabSurah } from '@/app/hifz/lib/fetch';
import { KHATTAB_TRANSLATION_ID } from '@/app/quran/lib';

const UPSTREAM = 'https://api.quran.com/api/v4';
const SEARCH_TIMEOUT_MS = 12000;
const VERSE_TIMEOUT_MS = 8000;
const MAX_RESULTS = 20;
/** Word queries longer than this are answered with an honest
 *  `tooLong` 200 (never a 400 — a 480-character query used to 400
 *  here, verified live 2026-11-30): the UI says the search is too
 *  long instead of failing. Same 200-char limit as before; only
 *  the status and the shape changed. */
const MAX_QUERY_CHARS = 200;
/** The translation shown when the caller passes none: the user's
 *  default (Khattab, The Clear Quran) — the same default the coach
 *  shows, so search rows and the coach never disagree. */
const DEFAULT_TRANSLATION_ID = KHATTAB_TRANSLATION_ID;
/** Saheeh International — the translation the upstream /search
 *  endpoint embeds when the query matched translation text. Only
 *  trusted when the user asked for it. */
const SAHEEH_TRANSLATION_ID = 20;

/** The translation id the caller asked for (`?translation=T`), or
 *  the default when it is missing / not a positive integer. */
function parseTranslationId(raw: string | null): number {
  const n = Number(raw ?? '');
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_TRANSLATION_ID;
}

export interface WordSearchResult {
  verse_key: string;
  surah: number;
  surahName: string;
  ayah: number;
  page: number;
  /** Uthmani ayah text from Quran.com (snippet source for the UI). */
  text: string;
  /** Translation text, markup- and footnote-free; '' when the
   *  translation fetch failed (never invented). */
  translation: string;
}

async function fetchJson(url: string, timeoutMs: number, revalidate: number): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      next: { revalidate },
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/** Strip translation markup — footnote markers first (their digits
 *  would otherwise survive as stray "1"s), then every other tag. */
function cleanTranslation(s: string): string {
  return s
    .replace(/<sup[^>]*>.*?<\/sup>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The mushaf page an ayah starts on, in the selected edition.
 *  Non-1405 editions: the first word's page in the edition's own
 *  layout map. Madani 1405 (no layout file — the Quran.com default
 *  data IS the 1405 layout): the verse's own page_number.
 *  `known1405Page` skips the extra fetch when the caller already
 *  has the verse's page_number. */
async function pageForVerseKey(
  key: string,
  edition: MushafEditionId,
  known1405Page?: number,
): Promise<number | null> {
  if (edition !== 'madani-1405') {
    const layout = layoutForEdition(edition);
    const map = layout?.words[key];
    if (Array.isArray(map) && map.length > 0 && typeof map[0][0] === 'number') return map[0][0];
    // Fall through to the Quran.com lookup if the map has no entry.
  }
  if (typeof known1405Page === 'number' && known1405Page >= 1) return known1405Page;
  const data = await fetchJson(
    `${UPSTREAM}/verses/by_key/${encodeURIComponent(key)}?fields=text_uthmani`,
    VERSE_TIMEOUT_MS,
    86400,
  );
  const page = (data as { verse?: { page_number?: number } } | null)?.verse?.page_number;
  return typeof page === 'number' && page >= 1 ? page : null;
}

function parseVerseKey(key: string): { surah: number; ayah: number } | null {
  const m = key.match(/^(\d{1,3}):(\d{1,3})$/);
  if (!m) return null;
  return { surah: Number(m[1]), ayah: Number(m[2]) };
}

/** One verse's translation in the requested translation, or ''
 *  when the fetch fails. Khattab (131) is not a v4 resource: its
 *  text is substituted from the open quran-api dataset, exactly
 *  like the coach does — the v4 translation (Saheeh) stays as the
 *  fallback when the Khattab fetch fails. Never throws. */
async function translationForVerseKey(key: string, translationId: number): Promise<string> {
  const parsed = parseVerseKey(key);
  if (translationId === KHATTAB_TRANSLATION_ID && parsed) {
    const khattab = await fetchKhattabSurah(parsed.surah);
    const text = khattab?.[parsed.ayah];
    if (typeof text === 'string' && text.length > 0) return cleanTranslation(text);
    // Fall through to the v4 default below.
  }
  const v4Id = translationId === KHATTAB_TRANSLATION_ID ? SAHEEH_TRANSLATION_ID : translationId;
  const data = await fetchJson(
    `${UPSTREAM}/verses/by_key/${encodeURIComponent(key)}?fields=text_uthmani&translations=${v4Id}&language=en`,
    VERSE_TIMEOUT_MS,
    86400,
  );
  const verse = (data as { verse?: { translations?: { text?: string }[] } } | null)?.verse;
  const raw = Array.isArray(verse?.translations) ? verse.translations[0]?.text : undefined;
  return typeof raw === 'string' ? cleanTranslation(raw) : '';
}

/** Strip Arabic diacritics (tashkeel) + tatweel — and nothing else —
 *  so "اللَّهُ" and "الله" reach Quran.com as the same query.
 *  Upstream treats them as different searches (2344 vs 1567 total
 *  matches, verified 2026-11-30), so the route normalises before
 *  sending. Letters (أإآٱ, ة, ى) are left alone: only the marks go.
 *  Same mark class as normalizeArabic in search-jump.ts. */
function stripArabicDiacritics(raw: string): string {
  return raw.replace(/[ـً-ٰٓ]/g, '');
}

/** True when the query holds Arabic letters. */
const HAS_ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

/** Normalise English text for matching: lower-case, punctuation to
 *  spaces, single spaces. */
function normalizeEnglish(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const edition = mushafEditionById(params.get('edition') as MushafEditionId | null).id;
  const limitParam = params.get('limit');
  const limitRaw = limitParam === null ? NaN : Number(limitParam);
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(MAX_RESULTS, Math.floor(limitRaw)))
    : MAX_RESULTS;
  const translationId = parseTranslationId(params.get('translation'));

  // Mode 1: one ayah -> its page.
  const verseParam = params.get('verse')?.trim() ?? '';
  if (verseParam) {
    const parsed = parseVerseKey(verseParam);
    const surah = parsed ? getSurahById(parsed.surah) : undefined;
    if (!parsed || !surah || parsed.ayah < 1 || parsed.ayah > surah.ayahCount) {
      return NextResponse.json({ error: 'verse must be a real reference like 2:255' }, { status: 400 });
    }
    const page = await pageForVerseKey(verseParam, edition);
    if (page === null) {
      return NextResponse.json({ error: 'could not find that ayah' }, { status: 502 });
    }
    const result: WordSearchResult = {
      verse_key: verseParam,
      surah: parsed.surah,
      surahName: surah.name,
      ayah: parsed.ayah,
      page,
      text: '',
      translation: '',
    };
    return NextResponse.json({ verse: result });
  }

  // Mode 2: word search.
  const q = params.get('q')?.trim() ?? '';
  if (!q) return NextResponse.json({ query: '', total: 0, totalMatches: 0, results: [] });
  // Overlong queries get an honest 200, never a 400: the UI shows
  // "that search is too long" and records nothing. (A 480-char
  // query used to 400 here — the only ≥400 in the 2026-11-30
  // verification runs. Truncating instead would return results
  // for a query the user never typed, so the route refuses
  // cleanly and says so.)
  if (q.length > MAX_QUERY_CHARS) {
    return NextResponse.json({ query: q, total: 0, totalMatches: 0, results: [], tooLong: true });
  }

  // Mode 2a: scoped to one surah — scan the whole surah locally, so
  // the count is complete. Quran.com search has no surah filter.
  const surahParam = Number(params.get('surah') ?? '');
  if (Number.isInteger(surahParam) && surahParam >= 1 && surahParam <= 114) {
    return scopedSearch(q, surahParam, edition, limit, translationId);
  }

  // Diacritics: a diacritized query is a different search upstream
  // (الله 2344 vs اللَّهُ 1567), so strip the marks before sending —
  // both spellings then return the same rows. The response still
  // echoes the query as typed.
  const upstreamQuery = HAS_ARABIC.test(q) ? stripArabicDiacritics(q) : q;

  // Upstream quirk (verified 2026-11-30): `size` is NOT the row
  // count returned — size=20 returns 7 rows for "mercy", size=50
  // returns 16, and no size returns more than the query's own
  // ceiling (16 for "mercy", all 45 for "الرحمن"). So ask for
  // three times the rows wanted and slice to `limit` — the route
  // returns what upstream actually gave, never more.
  const upstreamSize = Math.min(100, limit * 3);
  const data = await fetchJson(
    `${UPSTREAM}/search?q=${encodeURIComponent(upstreamQuery)}&size=${upstreamSize}&language=en`,
    SEARCH_TIMEOUT_MS,
    3600,
  );
  const search = (data as { search?: { total_results?: number; results?: unknown[] } } | null)?.search;
  if (!search || !Array.isArray(search.results)) {
    return NextResponse.json(
      { error: 'Word search is unavailable right now — try again in a moment.' },
      { status: 502 },
    );
  }

  type RawResult = {
    verse_key?: string;
    text?: string;
    words?: { highlight?: boolean }[];
    translations?: { text?: string }[];
  };
  const raw = search.results as RawResult[];

  // Exact-word matches first: Quran.com flags the matched word with
  // highlight=true. Stable sort keeps the upstream order within each
  // group. Dedupe by verse_key, just in case.
  const seen = new Set<string>();
  const ranked = raw
    .filter((r) => typeof r.verse_key === 'string' && !seen.has(r.verse_key) && seen.add(r.verse_key))
    .map((r, i) => ({
      r,
      exact: Array.isArray(r.words) && r.words.some((w) => w.highlight === true),
      i,
    }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.i - b.i)
    .map(({ r }) => r);

  const resolved = await Promise.all(
    ranked.map(async (r) => {
      const key = r.verse_key as string;
      const parsed = parseVerseKey(key);
      const surah = parsed ? getSurahById(parsed.surah) : undefined;
      if (!parsed || !surah) return null;
      const page = await pageForVerseKey(key, edition);
      if (page === null) return null;
      // Upstream search returns translations only when the query
      // matched the translation text — Arabic queries arrive with
      // translations: []. Fill the gap per verse, in the USER'S
      // translation (a failed fetch leaves '' — honest, never
      // invented). The embedded upstream translation is Saheeh, so
      // it is only trusted when the user asked for Saheeh.
      let translation = '';
      if (
        translationId === SAHEEH_TRANSLATION_ID &&
        Array.isArray(r.translations) &&
        typeof r.translations[0]?.text === 'string'
      ) {
        translation = cleanTranslation(r.translations[0].text as string);
      }
      if (!translation) translation = await translationForVerseKey(key, translationId);
      return {
        verse_key: key,
        surah: parsed.surah,
        surahName: surah.name,
        ayah: parsed.ayah,
        page,
        text: String(r.text ?? '').trim(),
        translation,
      } satisfies WordSearchResult;
    }),
  );
  const results = resolved.filter((r): r is WordSearchResult => r !== null).slice(0, limit);

  // `total` is what is actually returned; `totalMatches` is the
  // upstream total. Upstream pagination is ignored by Quran.com, so
  // there is no page 2 to fetch — the UI says how many more exist
  // instead of pretending Load more works.
  return NextResponse.json({
    query: q,
    total: results.length,
    totalMatches: typeof search.total_results === 'number' ? search.total_results : results.length,
    results,
  });
}

/** Word search inside one surah: every verse of the surah is fetched
 *  (verses/by_chapter, 50 per page) and matched locally, so the
 *  result set and its count are complete. Arabic queries match the
 *  Uthmani text diacritic-insensitively; English queries match the
 *  translation — the USER'S translation, so the match is in the text
 *  the row shows. Exact-word matches first, then surah order. */
async function scopedSearch(
  q: string,
  surahId: number,
  edition: MushafEditionId,
  limit: number,
  translationId: number,
): Promise<NextResponse> {
  const surah = getSurahById(surahId);
  if (!surah) return NextResponse.json({ error: 'no such surah' }, { status: 400 });
  const arabic = HAS_ARABIC.test(q);
  const needle = arabic ? normalizeArabic(q) : normalizeEnglish(q);
  if (!needle) return NextResponse.json({ query: q, total: 0, totalMatches: 0, results: [] });
  // Khattab (not a v4 resource): fetch the surah's Khattab text once
  // — it is both the displayed translation and, for English queries,
  // the text matched against. Null keeps the v4 translation instead.
  const khattab =
    translationId === KHATTAB_TRANSLATION_ID ? await fetchKhattabSurah(surahId) : null;

  type ChapterVerse = {
    verse_key?: string;
    verse_number?: number;
    page_number?: number;
    text_uthmani?: string;
    translations?: { text?: string }[];
  };
  const verses: ChapterVerse[] = [];
  let totalPages = 1;
  for (let page = 1; page <= totalPages; page++) {
    const data = await fetchJson(
      `${UPSTREAM}/verses/by_chapter/${surahId}?words=true&translations=${translationId === KHATTAB_TRANSLATION_ID ? SAHEEH_TRANSLATION_ID : translationId}&per_page=50&page=${page}&fields=text_uthmani`,
      SEARCH_TIMEOUT_MS,
      86400,
    );
    const body = data as { verses?: ChapterVerse[]; pagination?: { total_pages?: number } } | null;
    if (!body || !Array.isArray(body.verses)) {
      return NextResponse.json(
        { error: 'Word search is unavailable right now — try again in a moment.' },
        { status: 502 },
      );
    }
    verses.push(...body.verses);
    totalPages = Number(body.pagination?.total_pages ?? 1) || 1;
    if (page > 10) break; // safety net — no surah needs more than 6 pages at 50/page
  }

  const matched: { v: ChapterVerse; exact: boolean }[] = [];
  for (const v of verses) {
    const key = v.verse_key ?? '';
    const parsed = parseVerseKey(key);
    if (!parsed) continue;
    let exact = false;
    let hit = false;
    if (arabic) {
      const text = normalizeArabic(String(v.text_uthmani ?? ''));
      const words = text.split(/\s+/).filter(Boolean);
      if (words.includes(needle)) {
        exact = true;
        hit = true;
      } else if (text.includes(needle)) {
        hit = true;
      }
    } else {
      // English queries match the translation the row will show:
      // Khattab text when Khattab was fetched, else the v4 text.
      const khattabText =
        khattab && typeof v.verse_number === 'number' ? khattab[v.verse_number] : undefined;
      const shown =
        typeof khattabText === 'string' && khattabText.length > 0
          ? khattabText
          : Array.isArray(v.translations) && typeof v.translations[0]?.text === 'string'
            ? cleanTranslation(v.translations[0].text as string)
            : '';
      const trans = normalizeEnglish(shown);
      const words = trans.split(/\s+/).filter(Boolean);
      if (words.includes(needle)) {
        exact = true;
        hit = true;
      } else if (trans.includes(needle)) {
        hit = true;
      }
    }
    if (hit) matched.push({ v, exact });
  }
  matched.sort((a, b) => Number(b.exact) - Number(a.exact));

  const resolved = await Promise.all(
    matched.slice(0, limit).map(async ({ v }) => {
      const key = v.verse_key as string;
      const parsed = parseVerseKey(key);
      if (!parsed) return null;
      const page = await pageForVerseKey(key, edition, v.page_number);
      if (page === null) return null;
      // Displayed translation: Khattab when asked for it (v4 text
      // stays the fallback when the Khattab fetch failed), else the
      // v4 translation already fetched above.
      const khattabText =
        khattab && typeof parsed.ayah === 'number' ? khattab[parsed.ayah] : undefined;
      const rawTrans =
        typeof khattabText === 'string' && khattabText.length > 0
          ? cleanTranslation(khattabText)
          : Array.isArray(v.translations) && typeof v.translations[0]?.text === 'string'
            ? cleanTranslation(v.translations[0].text as string)
            : '';
      return {
        verse_key: key,
        surah: parsed.surah,
        surahName: surah.name,
        ayah: parsed.ayah,
        page,
        text: String(v.text_uthmani ?? '').trim(),
        translation: rawTrans,
      } satisfies WordSearchResult;
    }),
  );
  const results = resolved.filter((r): r is WordSearchResult => r !== null);
  return NextResponse.json({ query: q, total: results.length, totalMatches: matched.length, results });
}
