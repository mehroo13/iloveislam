// app/hifz/lib/fetch.ts — server-side Quran.com fetching for the Hifz hub.
// Server components use UPSTREAM_API directly (same pattern as app/quran/page.tsx).
// Quran text is NEVER pasted into the repo — it always comes from Quran.com.
// Word-by-word: the words payload's `text` is a Uthmani code glyph (not
// readable Arabic), so display words always come from the verse's own
// Indo-Pak text, split by whitespace, paired with the words payload by
// position for translation + transliteration.

import { API, UPSTREAM_API, TAFSIR_ID, TAFSIR_NAME, TRANSLATIONS, TAFSIRS, KHATTAB_TRANSLATION_ID, type Verse } from '../../quran/lib';
import { cleanIndopak } from '../../quran/lib';
import type { HifzSurah } from '../surahs';
import { validateTafsirResponse } from './tafsir';

export const SITE_URL = 'https://www.iloveislam.life';

/** Website SSR gate (SEO, 2026-12-25): on Vercel the surah/ayah pages
 *  server-render the real Arabic + translation (surahs prerendered,
 *  ayahs generated on demand and ISR-cached — prerendering all 6,236
 *  ayah pages at build time would mean ~12k upstream requests and a
 *  1.1 GB build output). Everywhere else — the Capacitor static
 *  export above all — the pages stay prerendered shells that fetch
 *  on mount, exactly as before, so the packaged app and its AAB size
 *  are untouched. VERCEL=1 is set by Vercel in every build/runtime;
 *  ILI_WEB_SSR=1 forces the website behaviour for local verification. */
export const WEB_SSR =
  process.env.VERCEL === '1' || process.env.ILI_WEB_SSR === '1';

/** Open Graph + Twitter card for one indexable page (SEO 2026-12-25).
 *  Pages that set only title/description/canonical inherit the root
 *  layout's og:url/og:title — i.e. they share as the homepage. Every
 *  indexable page must carry its own, so they all build it here. */
export function ogTwitter(title: string, description: string, url: string) {
  return {
    openGraph: {
      title,
      description,
      url,
      siteName: 'I Love Islam',
      type: 'website' as const,
      images: [
        {
          url: '/optimized/og-image.webp',
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image' as const,
      title,
      description,
      images: ['/optimized/og-image.webp'],
    },
  };
}

/** Licence credits — shown in Settings -> Credits (v1.22: moved
 *  off every reading page at Mehran's request; kept, not deleted).
 *  The default
 *  translation is Khattab, The Clear Quran (DEFAULT_TRANSLATION_ID in
 *  progress.ts) — NOT Saheeh International (audit m5: the footer said
 *  Saheeh while every page showed Khattab). Use attributionFor() below
 *  when the reader picked a different translation/tafsir. */
export const ATTRIBUTION =
  'Quran text, translation (Dr. Mustafa Khattab, The Clear Quran) and tafsir (Ibn Kathir Abridged) via Quran.com. UthmanicHafs and QPC mushaf fonts by KFGQPC via Quran Foundation; surah-names font and mushaf layout data via Quranic Universal Library (QUL) / Quran Foundation; Indo-Pak Nastaleeq font by QuranWBW (Ayman Siddiqui). Recitation recognition by Tilawa v6 (tilawa.dev), MIT; Quran reference text by Tanzil Project (tanzil.net), CC BY 3.0.';

/** Attribution naming the translation/tafsir actually selected, so the
 *  credit always matches what is on screen. Quran text, translations and
 *  tafsirs are served freely by Quran.com's public API with attribution;
 *  nothing is pasted into the repo. */
export function attributionFor(translationId = KHATTAB_TRANSLATION_ID, tafsirId: number = TAFSIR_ID): string {
  const tName = TRANSLATIONS.find((t) => t.id === translationId)?.name ?? 'Dr. Mustafa Khattab, The Clear Quran';
  const fName = TAFSIRS.find((t) => t.id === tafsirId)?.name ?? TAFSIR_NAME;
  return `Quran text, translation (${tName}) and tafsir (${fName}) via Quran.com. UthmanicHafs and QPC mushaf fonts by KFGQPC via Quran Foundation; surah-names font and mushaf layout data via Quranic Universal Library (QUL) / Quran Foundation; Indo-Pak Nastaleeq font by QuranWBW (Ayman Siddiqui). Recitation recognition by Tilawa v6 (tilawa.dev), MIT; Quran reference text by Tanzil Project (tanzil.net), CC BY 3.0.`;
}

export interface WordInfo {
  position: number;
  translation: string;
  transliteration: string;
  audioUrl?: string;
}

export interface VerseWithWords extends Verse {
  words?: WordInfo[];
}

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    // ISR Writes (2026-12-05): Quran text never changes, so this is
    // cached for the deployment lifetime — a deploy is the invalidation
    // event. The old 86400 (daily) revalidate made every visited
    // ayah/surah/mushaf page re-render daily (the fetch revalidate sets
    // the whole route's revalidation interval), writing ~8K ISR units
    // per 12h across hundreds of pages and pushing the team to
    // 199K/200K writes. `false` = cache indefinitely (Next.js docs:
    // "Semantically equivalent to revalidate: Infinity").
    const res = await fetch(url, { next: { revalidate: false } });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/** All verses of a surah: Indo-Pak text + Saheeh International + reciter audio.
 *  When translationId is Khattab (131 — not a v4 resource), the Arabic +
 *  audio still come from v4 (fetched with the default translation so the
 *  Verse shape stays complete) and the translation text is substituted
 *  from the open quran-api dataset (same source as /api/quran/khattab).
 *  A missing Khattab file leaves the default translation in place
 *  rather than failing the whole surah. */
export async function fetchSurahVerses(
  surahId: number,
  translationId = 20,
  reciterId = 7,
): Promise<Verse[]> {
  const data = await fetchJson(
    `${UPSTREAM_API}/verses/by_chapter/${surahId}?fields=text_indopak,text_uthmani&translations=${translationId === KHATTAB_TRANSLATION_ID ? 20 : translationId}&audio=${reciterId}&per_page=all`,
  );
  const verses = (data as { verses?: Verse[] } | null)?.verses;
  if (!Array.isArray(verses)) return [];
  if (translationId === KHATTAB_TRANSLATION_ID) {
    const khattab = await fetchKhattabSurah(surahId);
    if (khattab) {
      for (const v of verses) {
        const text = khattab[v.verse_number];
        if (typeof text === 'string' && text.length > 0) {
          v.translations = [{ text }];
        }
      }
    }
  }
  return verses;
}

/** Khattab text for one surah, keyed by verse number, from the open
 *  quran-api dataset (eng-mustafakhattaba) via jsDelivr. Null on any
 *  failure — callers fall back to the v4 translation already fetched.
 *  Exported for the word-search route, which substitutes Khattab the
 *  same way so search rows show the coach's translation. */
export async function fetchKhattabSurah(surahId: number): Promise<Record<number, string> | null> {
  try {
    const res = await fetch(
      `https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/eng-mustafakhattaba/${surahId}.json`,
      { next: { revalidate: false }, signal: AbortSignal.timeout(12000) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { chapter?: { verse?: number; text?: string }[] };
    const out: Record<number, string> = {};
    for (const v of Array.isArray(data?.chapter) ? data.chapter : []) {
      if (typeof v?.verse === 'number' && typeof v?.text === 'string') out[v.verse] = v.text;
    }
    return out;
  } catch {
    return null;
  }
}

/** One verse by canonical key, e.g. "67:1". Khattab (131) substitutes
 *  the same way as fetchSurahVerses. */
export async function fetchVerseByKey(
  key: string,
  translationId = 20,
  reciterId = 7,
): Promise<Verse | null> {
  const data = await fetchJson(
    `${UPSTREAM_API}/verses/by_key/${key}?fields=text_indopak,text_uthmani&translations=${translationId === KHATTAB_TRANSLATION_ID ? 20 : translationId}&audio=${reciterId}`,
  );
  const verse = (data as { verse?: Verse } | null)?.verse;
  if (!verse) return null;
  if (translationId === KHATTAB_TRANSLATION_ID) {
    const surah = Number(key.split(':')[0]);
    const khattab = await fetchKhattabSurah(surah);
    const text = khattab?.[verse.verse_number];
    if (typeof text === 'string' && text.length > 0) verse.translations = [{ text }];
  }
  return verse;
}

/** Word-by-word data for one verse, paired with the verse's Indo-Pak words by position. */
export async function fetchVerseWords(key: string): Promise<WordInfo[]> {
  const data = await fetchJson(
    `${UPSTREAM_API}/verses/by_key/${key}?fields=text_indopak,text_uthmani&words=true`,
  );
  const raw = (data as { verse?: { words?: Record<string, unknown>[] } } | null)?.verse?.words;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((w) => w.char_type_name === 'word')
    .map((w) => ({
      position: Number(w.position ?? 0),
      translation: String(
        (w.translation as { text?: string } | undefined)?.text ?? '',
      ),
      transliteration: String(
        (w.transliteration as { text?: string } | undefined)?.text ?? '',
      ),
      audioUrl:
        typeof w.audio_url === 'string' ? w.audio_url : undefined,
    }));
}

/** Word-by-word data for a whole surah, keyed by verse number. Client code
 *  fetches this through the proxy instead; this server helper is for the
 *  single-ayah pages. Kept here so the pairing logic lives in one place. */
export interface PairedWord {
  arabic: string;
  translation: string;
  transliteration: string;
  audioUrl?: string;
}

/** A display token that carries no word identity: only small-high pause
 *  marks (ۚ ؕ …), possibly with zero-width/format controls attached
 *  (Quran.com ships "​ۚ" as its own token on 2:255). */
function isPauseOnlyToken(token: string): boolean {
  const bare = token.replace(/[\u200B\u200C\u200D\uFEFF\u200F]/g, '');
  return isPauseMarkOnly(bare);
}

/** Pair the verse's own Indo-Pak words (display) with the words payload
 *  (translation + transliteration + audio) by position — with two
 *  corrections the naive 1:1 pairing gets wrong (audit C4, 2:255):
 *  1. Standalone pause-mark tokens (ۚ, ​ۚ) exist in the verse text but
 *     have NO entry in the words payload, so they used to consume a
 *     slot and shift every following word's meaning by one. They now
 *     pair with nothing: the row stays (same position in the list, so
 *     word-by-word playback indices still match the Arabic line) but
 *     carries no translation, transliteration or audio.
 *  2. Indo-Pak splits a prefixed و off its word ("وَ" + "هُوَ") where
 *     the payload has one word ("wahuwa"). When — and only when — the
 *     display has exactly one more consumable word than the payload
 *     after pause marks are skipped, a bare "وَ" token is merged with
 *     the following word into the one payload word ("وَهُوَ"). The
 *     count guard means the merge never fires when the lists already
 *     agree (the common case: 1:1 is untouched), and a mismatch with
 *     no bare و falls back to plain positional pairing (no worse than
 *     before). */
export function pairWordRows(
  indopakText: string,
  infos: { translation: string; transliteration: string; audioUrl?: string }[],
): PairedWord[] {
  const display = cleanIndopak(indopakText).split(/\s+/).filter(Boolean);
  // Consumable words: everything except standalone pause marks.
  const consumableIdx: number[] = [];
  display.forEach((tok, i) => {
    if (!isPauseOnlyToken(tok)) consumableIdx.push(i);
  });
  // Merge a bare و with the next word when that is exactly the
  // discrepancy between the two lists (see doc comment above).
  let mergeAt = -1; // display index of the bare و to merge
  if (consumableIdx.length === infos.length + 1) {
    for (let k = 0; k < consumableIdx.length - 1; k++) {
      const tok = display[consumableIdx[k]];
      // Strip diacritics: "وَ" -> "و".
      const bare = tok.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '').replace(/[\u200B\u200C\u200D\uFEFF\u200F]/g, '');
      if (bare === 'و') {
        mergeAt = consumableIdx[k];
        break;
      }
    }
  }
  const rows: PairedWord[] = [];
  let infoPos = 0;
  for (let i = 0; i < display.length; i++) {
    const arabic = display[i];
    if (isPauseOnlyToken(arabic)) {
      rows.push({ arabic, translation: '', transliteration: '', audioUrl: undefined });
      continue;
    }
    if (mergeAt === i) {
      // Consume the next display token into this row and pair the
      // joined word ("وَ" + "هُوَ" -> "وَهُوَ") with one payload word.
      const next = display[i + 1] ?? '';
      const info = infos[infoPos++];
      rows.push({ arabic: arabic + next, translation: info?.translation ?? '', transliteration: info?.transliteration ?? '', audioUrl: info?.audioUrl });
      i++; // skip the merged token (the loop's own i++ moves past it)
      continue;
    }
    const info = infos[infoPos++];
    rows.push({
      arabic,
      translation: info?.translation ?? '',
      transliteration: info?.transliteration ?? '',
      audioUrl: info?.audioUrl,
    });
  }
  return rows;
}

export function pairWords(indopakText: string, words: WordInfo[]): PairedWord[] {
  return pairWordRows(indopakText, words);
}

/** One Madani mushaf page (verses/by_page) with word positions — for the
 *  Mushaf reading mode. Words carry text_uthmani, line_number and
 *  char_type_name ('word' | 'end' for the ayah-end marker). */
export interface MushafWord {
  text_uthmani: string;
  /** Indo-Pak form of the same word (Quran.com word_fields=text_indopak). */
  text_indopak?: string;
  line_number: number;
  page_number: number;
  position: number;
  char_type_name: string;
}

export interface MushafVerse {
  /** Full raw-word transcript only for a split verse. The word array stays page-local. */
  readerReference?: string;
  readerFirstToken?: number;
  verse_key: string;
  /** Full ayah Uthmani text when the payload carries it
   *  (fields=text_uthmani) — canonical word-identity seeding for
   *  continuation ayahs (v1.17, lib/reader-words.ts). */
  text_uthmani?: string;
  juz_number: number;
  /** Hizb (1–60) the verse falls in — for the reader top bar. */
  hizb_number?: number;
  words: MushafWord[];
}

export async function fetchMushafPage(page: number): Promise<MushafVerse[]> {
  // This one runs in the BROWSER too (MushafTypeScreen fetches page 1
  // for its edition previews), so it must not call api.quran.com
  // directly: the direct host bypasses the same-origin proxy (and the
  // service worker's 7-day cache of it) and fails on networks that
  // block the direct host — the live verification caught two such
  // failures. Browser calls go through /api/quran; server calls keep
  // the direct host (a relative URL has no base on the server).
  const base = typeof window === 'undefined' ? UPSTREAM_API : API;
  const data = await fetchJson(
    `${base}/verses/by_page/${page}?words=true&word_fields=text_uthmani,text_indopak,line_number,page_number,position,char_type_name&fields=text_uthmani,hizb_number`,
  );
  const verses = (data as { verses?: MushafVerse[] } | null)?.verses;
  return Array.isArray(verses) ? verses : [];
}

/* ------------------------------------------------------------------ */
/*  Mushaf word cleaning (spec §21)                                     */
/* ------------------------------------------------------------------ */

/* Small high pause marks (U+06D6–U+06DC, U+06DF–U+06E8, U+06EA–U+06ED):
   Quran.com's Uthmani word text carries them after a space ("رَيْبَ ۛ"),
   which renders as a tiny floating mark above the line. Attaching the
   mark to the preceding letter puts it above the word, as in the printed
   mushaf. Quran.com's Indo-Pak words already carry the marks attached. */
const SMALL_HIGH_MARK = /[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/;
/** Invisible direction/format controls that trail Quran.com words — they
 *  can be separated by a space (e.g. "…\u200F \uFEFF\uFEFF"), so spaces
 *  are stripped with them. */
const TRAILING_CONTROLS = /[\s\u200B\u200F\uFEFF]+$/;

/** Uthmani word text for the mushaf: PUA stripped, pause marks attached
 *  to the preceding letter, trailing controls stripped. */
export function cleanMushafUthmani(text: string): string {
  return text
    .replace(/[\uE000-\uF8FF]/g, '')
    .replace(/\s+(?=[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED])/g, '')
    .replace(TRAILING_CONTROLS, '')
    .trim();
}

/** Indo-Pak word text for the mushaf: PUA markers (spec §15.7) and
 *  trailing direction controls stripped. */
export function cleanMushafIndopak(text: string): string {
  return text
    .replace(/[\uE000-\uF8FF]/g, '')
    .replace(TRAILING_CONTROLS, '')
    .trim();
}

/** True when a cleaned word is only small-high pause marks (no letters). */
export function isPauseMarkOnly(text: string): boolean {
  return text.length > 0 && [...text].every((ch) => SMALL_HIGH_MARK.test(ch));
}

/** Tafsir for one ayah — server-side, for the ayah page. tafsirId defaults
 *  to Ibn Kathir (Abridged, 169); any id from TAFSIRS in app/quran/lib.ts
 *  works (all 20 were verified live to return text for 2:255). */
export async function fetchTafsir(key: string, tafsirId: number = TAFSIR_ID): Promise<string> {
  const data = await fetchJson(`${UPSTREAM_API}/tafsirs/${tafsirId}/by_ayah/${key}`);
  // v1.25: never render a tafsir that does not prove it is the
  // requested tafsir + ayah (group passages accepted) — empty
  // text, honestly, beats misattributed text.
  return validateTafsirResponse(data, tafsirId, key)?.text ?? '';
}

export { TAFSIR_NAME };

/* ------------------------------------------------------------------ */
/*  JSON-LD helpers (spec §9.1)                                       */
/* ------------------------------------------------------------------ */

export function breadcrumbJsonLd(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** Shared Article fields (SEO audit 2026-11-30, findings S3/S4):
 *  datePublished = the 2026-11-21 refocus, when these pages first went
 *  live as the single-purpose Hifz app; dateModified = the last build
 *  that changed the template (this round, 2026-11-30). image = the
 *  site's OG image. author/publisher reference the root layout's
 *  Organization via {"@id": "#organization"} instead of re-declaring
 *  a second, anonymous Organization node. */
export const JSON_LD_DATE_PUBLISHED = '2026-11-21';
export const JSON_LD_DATE_MODIFIED = '2026-12-25';
export const JSON_LD_IMAGE = `${SITE_URL}/optimized/og-image.webp`;
const ORG_REF = { '@id': '#organization' };

export function surahJsonLd(surah: HifzSurah, description: string) {
  const pageUrl = `${SITE_URL}/hifz/${surah.slug}`;
  const revelation = surah.revelation === 'Makki' ? 'Meccan' : 'Medinan';
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: `Surah ${surah.name} (${surah.meaning}) — Read, Listen & Memorise`,
      description,
      inLanguage: ['ar', 'en'],
      author: ORG_REF,
      publisher: ORG_REF,
      datePublished: JSON_LD_DATE_PUBLISHED,
      dateModified: JSON_LD_DATE_MODIFIED,
      image: JSON_LD_IMAGE,
      // 2026-12-03 (audit NEW-4): mainEntityOfPage used to be an inline
      // {'@type': 'WebPage'} object — a second WebPage node beside the
      // standalone one below (one without inLanguage, one with). A
      // plain URL keeps the link with exactly one WebPage node; the
      // guides already do it this way (guideJsonLd).
      mainEntityOfPage: pageUrl,
    },
    // WebPage for the page itself. The root layout @graph already carries
    // WebSite + Organization + WebApplication — those are NOT repeated here.
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': pageUrl,
      url: pageUrl,
      name: `Surah ${surah.name} (${surah.meaning}) — Read, Listen & Memorise | I Love Islam`,
      description,
      inLanguage: ['ar', 'en'],
    },
    // The Surah itself, as a chapter of the Quran (the Quran as a Book).
    // alternateName carries the transliteration variants people search
    // (Surat / Sura) plus the Arabic name — head-only, nothing visible.
    // All values come from the app's own surah catalogue; nothing invented.
    {
      '@context': 'https://schema.org',
      '@type': 'Chapter',
      name: `Surah ${surah.name}`,
      alternateName: [`Surat ${surah.name}`, `Sura ${surah.name}`, surah.arabic],
      inLanguage: 'ar',
      position: surah.id,
      isPartOf: {
        '@type': 'Book',
        name: 'The Holy Quran',
        alternateName: ['Quran', "Qur'an"],
        inLanguage: 'ar',
      },
      description: `Surah ${surah.name} (${surah.meaning}) — ${surah.ayahCount} ayahs, ${revelation} revelation. Surah ${surah.id} of 114 in the Quran.`,
    },
    breadcrumbJsonLd([
      { name: 'Home', url: SITE_URL },
      { name: 'Hifz', url: `${SITE_URL}/hifz` },
      { name: `Surah ${surah.name}`, url: pageUrl },
    ]),
  ];
}

export function ayahJsonLd(opts: {
  surah: HifzSurah;
  ayah: number;
  key: string;
  description: string;
  arabicText: string;
  /** Canonical URL of the page carrying this JSON-LD, when it is not
   *  the ayah page itself (Ayat al-Kursi landing). The Article/WebPage/
   *  breadcrumb must describe the page they sit on, not another URL. */
  pageUrl?: string;
  pageName?: string;
}) {
  const { surah, ayah, key, description, arabicText } = opts;
  const ayahUrl = `${SITE_URL}/hifz/${surah.slug}/${surah.id}-${ayah}`;
  const pageUrl = opts.pageUrl ?? ayahUrl;
  const pageName =
    opts.pageName ?? `Surah ${surah.name} Ayah ${ayah} (${key}) | I Love Islam`;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: `Surah ${surah.name} Ayah ${ayah} (${key})`,
      description,
      inLanguage: ['ar', 'en'],
      author: ORG_REF,
      publisher: ORG_REF,
      datePublished: JSON_LD_DATE_PUBLISHED,
      dateModified: JSON_LD_DATE_MODIFIED,
      image: JSON_LD_IMAGE,
      // 2026-12-03 (audit NEW-4): see surahJsonLd — plain URL, not a
      // second inline WebPage node, so the page carries exactly one.
      mainEntityOfPage: pageUrl,
    },
    // WebPage for the page itself (audit S5: ayah pages were the only
    // page type without one; the 6,236 ayah pages are the bulk of the
    // sitemap, so this was the most-repeated gap by count).
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': pageUrl,
      url: pageUrl,
      name: pageName,
      description,
      inLanguage: ['ar', 'en'],
    },
    // Quotation only when the Arabic text was actually fetched — an
    // empty-text Quotation node (shell prerender / upstream failure)
    // is invalid structured data claiming a quote that is not there.
    ...(arabicText
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'Quotation',
            text: arabicText,
            // Audit S9: the quotation is the Quran text as served on
            // this site, so isBasedOn points at this site's own ayah
            // page (the Quran as a Book), not off-site to quran.com.
            isBasedOn: { '@type': 'Book', name: 'The Holy Quran', url: ayahUrl },
            inLanguage: 'ar',
          },
        ]
      : []),
    breadcrumbJsonLd([
      { name: 'Home', url: SITE_URL },
      { name: 'Hifz', url: `${SITE_URL}/hifz` },
      { name: `Surah ${surah.name}`, url: `${SITE_URL}/hifz/${surah.slug}` },
      { name: `Ayah ${ayah}`, url: pageUrl },
    ]),
  ];
}

/** Prev/next surah within the whole Quran, in mushaf order. */
export function prevNextSurah(all: HifzSurah[], currentId: number) {
  const sorted = [...all].sort((a, b) => a.id - b.id);
  const idx = sorted.findIndex((s) => s.id === currentId);
  return {
    prev: idx > 0 ? sorted[idx - 1] : null,
    next: idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1] : null,
  };
}
