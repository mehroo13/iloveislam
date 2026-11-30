// app/hifz/lib/search-jump.ts — shared "jump" parsing for the search
// surfaces (2026-11-26, features-8 audit S1–S4; extended 2026-11-30
// for the one-search rebuild).
//
// ONE parser, so a query means the same thing on the hub and in the
// reader overlay:
//
//   "1:4" / "2:255"        → the ayah itself (validated against the
//                             surah's real ayah count)
//   "2:255-257"            → the range: lands on its first ayah
//   "2 255"                → "2:255" written with a space
//   "Al-Baqarah 4"         → ayah 4 of that surah
//   "ayah 4"               → ayah 4 of the surah in context (the surah
//                             open on the page the search was opened
//                             from); without a surah in context it is
//                             an honest dead end, never a word search
//   "Al-Baqarah"           → the surah (English name, with or without
//                             "Al-", or Arabic name; partial matches
//                             return every match, first 8)
//   "bakara"               → fuzzy match: the surah card, flagged
//                             fuzzy so the UI can say "Did you mean…"
//   "pg 40" / "page 604"   → the Mushaf page (1–604)
//   "juz 5" / "part 5"     → the Juz (1–30)
//   "67"                   → surah 67 (1–114); "200" → page 200
//                             (115–604)
//
// Anything else returns null and the caller falls back to word search.
// A query that LOOKS like a jump but names something that does not
// exist (1:8, pg 700, juz 31, "ayah 4" with no surah) is NOT a word
// search either — deadEndFor() explains why, honestly, instead of
// returning unrelated ayahs.

import { ALL_SURAHS, getSurahById, type HifzSurah } from '../surahs';

export type SearchJump =
  | { kind: 'ayah'; surah: HifzSurah; ayah: number }
  | { kind: 'ayahRange'; surah: HifzSurah; from: number; to: number }
  | { kind: 'surahs'; surahs: HifzSurah[]; fuzzy?: boolean }
  | { kind: 'page'; page: number }
  | { kind: 'juz'; juz: number };

/** A "S:A" reference, or null. */
export function parseRef(query: string): { surah: number; ayah: number } | null {
  const ref = query.trim().match(/^(\d{1,3})\s*:\s*(\d{1,3})$/);
  if (!ref) return null;
  return { surah: Number(ref[1]), ayah: Number(ref[2]) };
}

/** A "S:A-B" range reference, or null. */
export function parseRefRange(query: string): { surah: number; from: number; to: number } | null {
  const ref = query.trim().match(/^(\d{1,3})\s*:\s*(\d{1,3})\s*-\s*(\d{1,3})$/);
  if (!ref) return null;
  return { surah: Number(ref[1]), from: Number(ref[2]), to: Number(ref[3]) };
}

/** Normalise a surah-name query: lower-case, drop a leading "surah " /
 *  "surat " / "al-" so "Baqarah", "Al-Baqarah" and "Surah Al-Baqarah"
 *  all match the same surah. */
function normaliseSurahName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^surah\s+/, '')
    .replace(/^surat\s+/, '')
    .replace(/^al[-\s]/, '');
}

/** Surah-name matches (English or Arabic), first 8, or [] . */
export function matchSurahsByName(query: string): HifzSurah[] {
  const lower = query.trim().toLowerCase();
  const norm = normaliseSurahName(query);
  if (!lower) return [];
  return ALL_SURAHS.filter((s) => {
    if (s.arabic.includes(query.trim())) return true;
    const nameLower = s.name.toLowerCase();
    if (nameLower.includes(lower)) return true;
    if (norm.length >= 3 && normaliseSurahName(s.name).includes(norm)) return true;
    return false;
  }).slice(0, 8);
}

/** Strip the marks that make the same Arabic word look different:
//  tatweel, tashkeel, dagger alef — and fold alef / yeh / teh-marbuta
//  variants together. Matching only: the original text is never
//  changed. Shared with the word-search route (scoped search). */
export function normalizeArabic(raw: string): string {
  return raw
    .replace(/[ـً-ٰٓ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

/** Small edit distance for fuzzy surah-name matching ("bakara" →
//  "baqarah"). Plain dynamic programming; names are short. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let cur = i;
    let prevDiag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= n; j++) {
      const nextDiag = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, cur + 1, prevDiag + cost);
      prevDiag = nextDiag;
      cur = prev[j];
    }
  }
  return prev[n];
}

/** Letters-only form of a transliterated surah name, for fuzzy
 *  matching: "Al-Baqarah" → "baqarah". */
function fuzzyForm(raw: string): string {
  return normaliseSurahName(raw).replace(/[^a-z]/g, '');
}

/** Fuzzy surah-name matches (a misspelling, up to 2 edits away),
//  closest first, at most 3 — or [] . Used for did-you-mean, and as
//  a last-resort jump so "bakara" still lands on Al-Baqarah instead
//  of an empty word search. */
export function fuzzyMatchSurahs(query: string): HifzSurah[] {
  const form = fuzzyForm(query);
  if (form.length < 4) return [];
  const scored: { s: HifzSurah; d: number }[] = [];
  for (const s of ALL_SURAHS) {
    const d = levenshtein(form, fuzzyForm(s.name));
    if (d <= 2) scored.push({ s, d });
  }
  scored.sort((a, b) => a.d - b.d || a.s.id - b.s.id);
  return scored.slice(0, 3).map((x) => x.s);
}

/** Parse a jump query. Returns null when the query is not a jump
 *  (the caller then runs a word search, or asks deadEndFor() whether
 *  the query is a jump-shaped dead end). `contextSurahId` is the
 *  surah the search was opened from — it is what "ayah N" resolves
 *  against. */
export function parseSearchJump(raw: string, contextSurahId?: number): SearchJump | null {
  const query = raw.trim();
  if (!query) return null;
  const lower = query.toLowerCase();

  // Ayah range "S:A-B" — lands on its first ayah.
  const range = parseRefRange(query);
  if (range) {
    const s = getSurahById(range.surah);
    if (s && range.from >= 1 && range.to <= s.ayahCount && range.from < range.to) {
      return { kind: 'ayahRange', surah: s, from: range.from, to: range.to };
    }
    return null;
  }

  // Ayah reference "S:A" — only when the ayah really exists.
  const ref = parseRef(query);
  if (ref) {
    const s = getSurahById(ref.surah);
    if (s && ref.ayah >= 1 && ref.ayah <= s.ayahCount) {
      return { kind: 'ayah', surah: s, ayah: ref.ayah };
    }
    return null;
  }

  // "S N" — surah and ayah separated by a space ("2 255").
  const spaced = query.match(/^(\d{1,3})\s+(\d{1,3})$/);
  if (spaced) {
    const s = getSurahById(Number(spaced[1]));
    const a = Number(spaced[2]);
    if (s && a >= 1 && a <= s.ayahCount) return { kind: 'ayah', surah: s, ayah: a };
    return null;
  }

  // Page: "pg 62" / "page 62".
  const pg = lower.match(/^(?:pg|page)\s*(\d{1,3})$/);
  if (pg) {
    const n = Number(pg[1]);
    if (n >= 1 && n <= 604) return { kind: 'page', page: n };
    return null;
  }

  // Juz: "juz 5" / "part 5".
  const juz = lower.match(/^(?:juz|part)\s*(\d{1,2})$/);
  if (juz) {
    const n = Number(juz[1]);
    if (n >= 1 && n <= 30) return { kind: 'juz', juz: n };
    return null;
  }

  // Bare number: a surah number (1–114), else a mushaf page (115–604).
  if (/^\d{1,3}$/.test(query)) {
    const n = Number(query);
    if (n >= 1 && n <= 114) {
      const s = getSurahById(n);
      if (s) return { kind: 'surahs', surahs: [s] };
    }
    if (n >= 1 && n <= 604) return { kind: 'page', page: n };
    return null;
  }

  // "ayah N" — ayah N of the surah in context. Without one there is
  // nothing to resolve against, so this stays null and deadEndFor()
  // explains it instead of word-searching the digits.
  const ayahN = lower.match(/^ayah\s+(\d{1,3})$/);
  if (ayahN) {
    const s = contextSurahId != null ? getSurahById(contextSurahId) : undefined;
    const a = Number(ayahN[1]);
    if (s && a >= 1 && a <= s.ayahCount) return { kind: 'ayah', surah: s, ayah: a };
    return null;
  }

  // "SurahName N" — "Al-Baqarah 4", "Baqarah 4". The name part must
  // match exactly one surah, or the number is meaningless.
  const named = query.match(/^(.*\S)\s+(\d{1,3})$/);
  if (named) {
    const matches = matchSurahsByName(named[1]);
    if (matches.length === 1) {
      const s = matches[0];
      const a = Number(named[2]);
      if (a >= 1 && a <= s.ayahCount) return { kind: 'ayah', surah: s, ayah: a };
      return null;
    }
    // More than one surah matches the name part (or none): fall
    // through to the plain surah-name / word-search path below.
  }

  // Surah name — English or Arabic.
  const matches = matchSurahsByName(query);
  if (matches.length > 0) return { kind: 'surahs', surahs: matches };

  // Last resort: a misspelled surah name still jumps, flagged fuzzy
  // so the UI can say "Did you mean…".
  const fuzzy = fuzzyMatchSurahs(query);
  if (fuzzy.length > 0) return { kind: 'surahs', surahs: fuzzy, fuzzy: true };
  return null;
}

/** Honest dead-end message for a query that LOOKS like a jump but
 *  names something that does not exist — or null when the query is
 *  not jump-shaped at all (the caller then word-searches it). The
 *  message is the result: never a word search over the digits. */
export function deadEndFor(raw: string, contextSurahId?: number): string | null {
  const query = raw.trim();
  if (!query) return null;
  const lower = query.toLowerCase();

  const range = parseRefRange(query);
  if (range) {
    const s = getSurahById(range.surah);
    if (!s) return `There is no surah ${range.surah} — the Quran has 114 surahs.`;
    if (range.from < 1 || range.to > s.ayahCount || range.from >= range.to) {
      return `There is no range ${range.surah}:${range.from}-${range.to} — Surah ${s.name} has ${s.ayahCount} ayahs.`;
    }
    return null;
  }

  const ref = parseRef(query);
  if (ref) {
    const s = getSurahById(ref.surah);
    return s
      ? `There is no ayah ${ref.surah}:${ref.ayah} — Surah ${s.name} has ${s.ayahCount} ayahs.`
      : `There is no surah ${ref.surah} — the Quran has 114 surahs.`;
  }

  const spaced = query.match(/^(\d{1,3})\s+(\d{1,3})$/);
  if (spaced) {
    const s = getSurahById(Number(spaced[1]));
    const a = Number(spaced[2]);
    return s
      ? `There is no ayah ${spaced[1]}:${a} — Surah ${s.name} has ${s.ayahCount} ayahs.`
      : `There is no surah ${spaced[1]} — the Quran has 114 surahs.`;
  }

  const pg = lower.match(/^(?:pg|page)\s*(\d{1,3})$/);
  if (pg) {
    const n = Number(pg[1]);
    if (n < 1 || n > 604) return `There is no Mushaf page ${n} — the Mushaf has 604 pages.`;
    return null;
  }

  const juz = lower.match(/^(?:juz|part)\s*(\d{1,2})$/);
  if (juz) {
    const n = Number(juz[1]);
    if (n < 1 || n > 30) return `There is no Juz ${n} — the Quran has 30 juz.`;
    return null;
  }

  if (/^\d{1,3}$/.test(query)) {
    const n = Number(query);
    if (n > 604) return `There is no surah or Mushaf page ${n} — surahs run 1–114, pages 1–604.`;
    return null;
  }

  const ayahN = lower.match(/^ayah\s+(\d{1,3})$/);
  if (ayahN) {
    const s = contextSurahId != null ? getSurahById(contextSurahId) : undefined;
    const a = Number(ayahN[1]);
    if (!s) return `“Ayah ${a}” of which surah? Try “2:${a}” or “Al-Baqarah ${a}”.`;
    if (a < 1 || a > s.ayahCount) {
      return `There is no ayah ${a} — Surah ${s.name} has ${s.ayahCount} ayahs.`;
    }
    return null;
  }

  const named = query.match(/^(.*\S)\s+(\d{1,3})$/);
  if (named) {
    const matches = matchSurahsByName(named[1]);
    if (matches.length === 1) {
      const s = matches[0];
      const a = Number(named[2]);
      if (a < 1 || a > s.ayahCount) {
        return `There is no ayah ${a} — Surah ${s.name} has ${s.ayahCount} ayahs.`;
      }
    }
  }
  return null;
}
