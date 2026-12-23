// app/hifz/lib/search-jump.ts — shared "jump" parsing + the offline
// surah index for the search surfaces (2026-11-26, features-8 audit
// S1–S4; extended 2026-11-30 for the one-search rebuild; extended
// v1.34 for fast offline search).
//
// ONE parser, so a query means the same thing on the hub and in the
// reader overlay. Everything in this file is local data + pure
// functions — no network — so every query below resolves offline,
// instantly, before any word search is attempted:
//
//   "1:4" / "2:255" / "2.255" / "2-255" → the ayah itself
//                             (validated against the surah's real
//                             ayah count; Arabic-Indic and Urdu
//                             digits work too: "٢:٢٥٥", "۷۹:۲")
//   "2:255-257"            → the range: lands on its first ayah
//   "2 255"                → "2:255" written with a space
//   "surah 79 ayah 2"      → the same, spelled out
//   "Al-Baqarah 4" / "Baqra 4" / "البقرة ٤" / "سورہ بقرہ آیت 4"
//                          → ayah 4 of that surah
//   "ayah 4"               → ayah 4 of the surah in context (the surah
//                             open on the page the search was opened
//                             from); without a surah in context it is
//                             an honest dead end, never a word search
//   "Ayatul Kursi" / "آية الكرسي" / "آیت الکرسی" → 2:255
//   "Al-Baqarah" / "Baqra" / "Naziat" / "Naziyat" / "An Naziat" /
//   "Yaseen" / "النازعات" / "البقره" (no diacritics, ة typed as ه) /
//   "سورہ نازعات" / "یسین"  → the surah. Transliteration aliases and
//                             spelling folds (ee→i, oo→u, iy→i, doubled
//                             letters, sun-letter article dropped)
//                             make the common spellings EXACT matches,
//                             not fuzzy guesses. Partial matches return
//                             every match, exact first, first 8.
//   "bakara"               → fuzzy match: the surah card, flagged
//                             fuzzy so the UI can say "Did you mean…"
//   "pg 40" / "page 604"   → the Mushaf page (1–edition total)
//   "juz 5" / "part 5"     → the Juz (1–30)
//   "67"                   → surah 67 (1–114); "200" → page 200
//                             (115–edition total)
//
// Anything else returns null and the caller falls back to word search
// (the one online part). A query that LOOKS like a jump but names
// something that does not exist (1:8, pg 700, juz 31, "ayah 4" with no
// surah) is NOT a word search either — deadEndFor() explains why,
// honestly, instead of returning unrelated ayahs. Malformed input
// (empty, punctuation, emoji, non-string at runtime) never throws:
// it returns null and the caller shows its clear empty state.
//
// No search library: the index is 114 surahs with precomputed
// normalised keys, built once at module load. A general full-text
// engine (MiniSearch et al.) would add a dependency to rank 114 rows
// a linear scan already covers in well under a millisecond.

import { ALL_SURAHS, getSurahById, type HifzSurah } from '../surahs';
import { totalPagesForEdition, type MushafEditionId } from './mushaf-edition';
import { t } from './i18n';

export type SearchJump =
  | { kind: 'ayah'; surah: HifzSurah; ayah: number }
  | { kind: 'ayahRange'; surah: HifzSurah; from: number; to: number }
  | { kind: 'surahs'; surahs: HifzSurah[]; fuzzy?: boolean }
  | { kind: 'page'; page: number }
  | { kind: 'juz'; juz: number };

/** Arabic-Indic (٠-٩) and Eastern Arabic / Urdu (۰-۹) digits → ASCII,
 *  so "٢:٢٥٥" and "۷۹:۲" parse exactly like "2:255" and "79:2". */
export function normalizeDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** A "S:A" reference, or null. "S.A" and "S-A" (the URL ref form)
 *  count too. */
export function parseRef(query: string): { surah: number; ayah: number } | null {
  if (typeof query !== 'string') return null;
  const ref = normalizeDigits(query).trim().match(/^(\d{1,4})\s*[:.-]\s*(\d{1,4})$/);
  if (!ref) return null;
  return { surah: Number(ref[1]), ayah: Number(ref[2]) };
}

/** A "S:A-B" range reference, or null. */
export function parseRefRange(query: string): { surah: number; from: number; to: number } | null {
  if (typeof query !== 'string') return null;
  const ref = normalizeDigits(query).trim().match(/^(\d{1,4})\s*:\s*(\d{1,4})\s*-\s*(\d{1,4})$/);
  if (!ref) return null;
  return { surah: Number(ref[1]), from: Number(ref[2]), to: Number(ref[3]) };
}

/** Strip the marks that make the same Arabic word look different and
 *  fold the letter variants together, for Arabic AND Urdu script:
 *  tatweel, tashkeel (incl. dagger alef and Quranic annotation marks),
 *  zero-width joiners; alef variants → ا, ة → ه, ى/ی/ے → ي, ئ → ي,
 *  ؤ → و, Urdu ہ/ھ → ه, ک → ك. Matching only: the original text is
 *  never changed. Shared with the word-search route (scoped search). */
export function normalizeArabic(raw: string): string {
  if (typeof raw !== 'string') return '';
  return normalizeDigits(raw)
    .replace(/ٰ/g, 'ا')
    .replace(/[ـً-ٟۖ-ۭ࣓-ࣿ‌‍‎‏]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىیےئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/[ہھۃۀ]/g, 'ه')
    .replace(/ک/g, 'ك')
    .replace(/[^\u0600-\u06FF0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Arabic/Urdu matching key: normalised, "سورة/سورہ" prefix dropped,
 *  the definite article ال dropped per word (النازعات ≡ نازعات,
 *  البقرة ≡ بقرہ), words joined. */
function arabicKey(raw: string): string {
  const tokens = normalizeArabic(raw)
    .split(' ')
    .filter((w) => w && w !== 'سوره' && w !== 'نمبر');
  return tokens
    .map((w) => (w.length > 3 && w.startsWith('ال') ? w.slice(2) : w))
    .join('');
}

/** Key variants: the key itself plus its alef-less skeleton, so the
 *  Uthmani dagger-alef spelling (ٱلرَّحْمَٰن → الرحمان) and the imlaei
 *  spelling (الرحمن) meet, and vice versa (ٱلنَّٰزِعَٰت ≡ النازعات). */
function arabicKeyVariants(raw: string): string[] {
  const k = arabicKey(raw);
  if (!k) return [];
  const skeleton = k.replace(/ا/g, '');
  return skeleton && skeleton !== k ? [k, skeleton] : [k];
}

const ARTICLE_TOKENS = new Set([
  'al', 'an', 'ar', 'as', 'ash', 'at', 'adh', 'az', 'ad', 'ul', 'ur',
]);

/** Latin matching key for a transliterated name: accents and
 *  punctuation gone, "surah" and the (assimilated) article dropped,
 *  common spelling folds applied (ee→i so Yaseen ≡ Ya-Sin, oo/ou→u
 *  so Noor ≡ Nur and Nooh ≡ Nuh, iy→i so Naziyat ≡ Nazi'at, ph→f,
 *  doubled letters collapsed so Muzammil ≡ Muzzammil, trailing -ah
 *  → -a so Baqarah ≡ Baqara). The same fold runs on the stored name,
 *  every alias and the query, so a fold can only merge spellings of
 *  the same name — exactness is decided after folding. */
export function latinNameKey(raw: string): string {
  if (typeof raw !== 'string') return '';
  const tokens = raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter((w, i) => !(i === 0 && (w === 'surah' || w === 'surat' || w === 'sura')));
  const kept = tokens.filter((w, i) => !(i === 0 && ARTICLE_TOKENS.has(w)));
  return kept
    .join('')
    .replace(/ph/g, 'f')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/ou/g, 'u')
    .replace(/iy/g, 'i')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/ah$/, 'a')
    .replace(/h$/, '');
}

/** Transliteration aliases + Arabic/Urdu-script alternate names, by
 *  surah id. Only spellings the folds above do NOT already produce;
 *  every entry is folded through the same key function as the query,
 *  so "Baqra" here matches "baqra", "BAQRA" and "Surah Baqra". Script
 *  entries cover names Urdu/Arabic speakers actually type that differ
 *  from the stored Arabic name (یسین, بنی اسرائیل, آیت الکرسی is a
 *  named ayah below). */
const SURAH_ALIASES: Record<number, string[]> = {
  1: ['fateha', 'fatiha'],
  2: ['baqra', 'bakara', 'baqarah'],
  3: ['aal-e-imran', 'ale imran', 'al-e-imran', 'imran'],
  4: ['nisaa'],
  5: ['maida', 'maidah'],
  6: ['anaam', 'anam'],
  7: ['aaraaf', 'araf'],
  8: ['anfaal'],
  9: ['tauba', 'tawba', 'baraah', 'براءه'],
  10: ['younus', 'younas'],
  11: ['hood'],
  12: ['yousuf', 'yusaf'],
  13: ['raad'],
  14: ['ibraheem'],
  15: ['hijar'],
  17: ['bani israil', 'bani israel', 'israa', 'بنی اسرائيل', 'اسراء'],
  18: ['kahaf'],
  20: ['ta ha'],
  21: ['anbiya', 'ambiya'],
  23: ['muminoon', 'mominun', 'mominoon', 'muminun'],
  24: ['noor'],
  26: ['shuara', 'shoara'],
  29: ['ankaboot', 'ankabut'],
  30: ['room'],
  31: ['lukman'],
  32: ['sajda'],
  33: ['ahzaab'],
  34: ['sabaa'],
  36: ['yaseen', 'yasin', 'ya seen', 'يسين', 'يس'],
  37: ['saaffaat'],
  38: ['saad', 'swad'],
  40: ['momin', 'mumin', 'مومن'],
  41: ['ha meem sajda', 'حم سجده'],
  42: ['shura', 'shoora'],
  44: ['dukhaan'],
  45: ['jathiya', 'jasiya'],
  48: ['fatah'],
  49: ['hujuraat'],
  50: ['qaaf'],
  51: ['zariyat', 'dhariyaat'],
  52: ['toor'],
  55: ['rehman', 'rahmaan'],
  56: ['waqia', 'waqiah', 'waqea'],
  57: ['hadeed'],
  58: ['mujadala', 'mujadilah'],
  60: ['mumtahina', 'mumtahinah'],
  61: ['saff'],
  62: ['jumma', 'jummah', 'jumuah'],
  63: ['munafiqoon', 'munafiqun'],
  65: ['talaaq'],
  66: ['tahreem'],
  67: ['mulk'],
  69: ['haqqa', 'haqqah'],
  70: ['maarij', 'ma arij'],
  71: ['nooh'],
  73: ['muzammil', 'muzzamil'],
  74: ['mudassir', 'muddassir'],
  75: ['qiyama', 'qiyamat', 'قيامت'],
  76: ['dahr', 'dahar', 'دهر'],
  78: ['nabaa', 'naba'],
  79: ['naziat', 'naziyat', 'naziaat'],
  83: ['tatfif', 'تطفيف'],
  85: ['burooj'],
  87: ['aala', 'alaa'],
  88: ['ghashiya', 'ghashiyah'],
  91: ['shams'],
  92: ['lail', 'layl', 'laili'],
  93: ['zuha', 'duha'],
  94: ['inshirah', 'alam nashrah', 'انشراح'],
  95: ['teen'],
  96: ['iqra', 'اقرا'],
  97: ['qadar', 'lailatul qadr'],
  98: ['bayyina', 'bayyinah'],
  99: ['zilzal', 'zalzala'],
  100: ['aadiyat'],
  101: ['qaria', 'qariah'],
  103: ['asar'],
  104: ['humaza', 'humazah'],
  105: ['feel'],
  106: ['quraish', 'quresh'],
  107: ['maoon'],
  108: ['kausar', 'kawthar', 'kauthar'],
  109: ['kafiroon'],
  111: ['lahab', 'لهب'],
  114: ['naas'],
};

/** Named ayahs people search by name. Latin keys and Arabic/Urdu keys
 *  are both folded with the same functions as the query. */
const NAMED_AYAHS: { surah: number; ayah: number; names: string[] }[] = [
  {
    surah: 2,
    ayah: 255,
    names: [
      'ayatul kursi', 'ayat al kursi', 'ayah al kursi', 'ayat ul kursi',
      'ayatul-kursi', 'kursi ayah', 'اية الكرسي', 'آية الكرسي',
      'آیت الکرسی', 'ايت الكرسي',
    ],
  },
];

interface IndexEntry {
  surah: HifzSurah;
  latinKeys: string[];
  arabicKeys: string[];
}

/** The offline index: every surah with its precomputed matching keys
 *  (stored name, slug, Arabic name, aliases). Built once. */
const SURAH_INDEX: IndexEntry[] = ALL_SURAHS.map((surah) => {
  const aliases = SURAH_ALIASES[surah.id] ?? [];
  const latin = new Set<string>();
  const arabic = new Set<string>();
  for (const raw of [surah.name, surah.slug, ...aliases]) {
    if (/[؀-ۿ]/.test(raw)) {
      for (const k of arabicKeyVariants(raw)) arabic.add(k);
    } else {
      const k = latinNameKey(raw);
      if (k) latin.add(k);
    }
  }
  for (const k of arabicKeyVariants(surah.arabic)) arabic.add(k);
  return { surah, latinKeys: [...latin], arabicKeys: [...arabic] };
});

const NAMED_AYAH_KEYS = NAMED_AYAHS.map((n) => ({
  surah: n.surah,
  ayah: n.ayah,
  latin: new Set(n.names.filter((x) => !/[؀-ۿ]/.test(x)).map(latinNameKey)),
  arabic: new Set(n.names.filter((x) => /[؀-ۿ]/.test(x)).flatMap(arabicKeyVariants)),
}));

type MatchTier = 0 | 1 | 2; // exact, prefix, contains

function tierFor(keys: string[], queryKey: string): MatchTier | null {
  if (!queryKey) return null;
  let best: MatchTier | null = null;
  for (const k of keys) {
    if (k === queryKey) return 0;
    if (queryKey.length >= 2 && k.startsWith(queryKey)) best = 1;
    else if (queryKey.length >= 3 && k.includes(queryKey) && best === null) best = 2;
  }
  return best;
}

/** Ranked surah-name matches (English transliteration, aliases, or
 *  Arabic/Urdu script), exact first. When an exact match exists only
 *  exact matches return ("Nas" → An-Nas, not also An-Nasr; "Naziat" →
 *  An-Nazi'at alone) unless `exactOnly:false` (the surah-list filter,
 *  where incremental typing should keep near matches visible). */
const matchCache = new Map<string, HifzSurah[]>();

export function matchSurahsByName(
  query: string,
  limit = 8,
  opts?: { exactOnly?: boolean },
): HifzSurah[] {
  if (typeof query !== 'string') return [];
  // Suggestions + submit parse the same query twice; cache the scan.
  const cacheKey = `${limit}|${opts?.exactOnly === false ? 0 : 1}|${query}`;
  const cached = matchCache.get(cacheKey);
  if (cached) return [...cached];
  const trimmed = query.trim();
  if (!trimmed) return [];
  const isScript = /[؀-ۿ]/.test(trimmed);
  const queryKeys = isScript ? arabicKeyVariants(trimmed) : [latinNameKey(trimmed)];
  const scored: { surah: HifzSurah; tier: MatchTier }[] = [];
  for (const entry of SURAH_INDEX) {
    let tier: MatchTier | null = null;
    for (const qk of queryKeys) {
      const t = tierFor(isScript ? entry.arabicKeys : entry.latinKeys, qk);
      if (t !== null && (tier === null || t < tier)) tier = t;
    }
    if (tier !== null) scored.push({ surah: entry.surah, tier });
  }
  // Legacy partial behaviour for very short Latin queries the key
  // fold empties or shortens ("al", "an"): substring of the raw name.
  if (scored.length === 0 && !isScript) {
    const lower = trimmed.toLowerCase();
    for (const s of ALL_SURAHS) {
      if (s.name.toLowerCase().includes(lower)) scored.push({ surah: s, tier: 2 });
    }
  }
  scored.sort((a, b) => a.tier - b.tier || a.surah.id - b.surah.id);
  const exact = scored.filter((x) => x.tier === 0);
  const pool = exact.length > 0 && opts?.exactOnly !== false ? exact : scored;
  const result = pool.slice(0, limit).map((x) => x.surah);
  if (matchCache.size >= 64) matchCache.clear();
  matchCache.set(cacheKey, result);
  return [...result];
}

/** Does this surah match the query (any tier)? For list filters that
 *  keep their own ordering — one matcher, every surface. */
export function surahMatchesQuery(surah: HifzSurah, query: string): boolean {
  if (typeof query !== 'string' || !query.trim()) return true;
  return matchSurahsByName(query, ALL_SURAHS.length, { exactOnly: false })
    .some((s) => s.id === surah.id);
}

/** The one surah a name part unambiguously names (exact tier), or
 *  undefined — what "Baqra 4" / "نازعات 2" resolve against. */
function exactSurahForName(namePart: string): HifzSurah | undefined {
  const matches = matchSurahsByName(namePart);
  // matchSurahsByName returns exact-only when an exact match exists;
  // a lone prefix/contains match is still unambiguous ("baqar 4").
  return matches.length === 1 ? matches[0] : undefined;
}

/** Small edit distance for fuzzy surah-name matching ("bakara" →
 *  "baqarah"). Plain dynamic programming; names are short. */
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

/** Fuzzy surah-name matches (a misspelling, up to 2 edits away from
 *  the name or any alias), closest first, at most 3 — or [] . Used
 *  for did-you-mean, and as a last-resort jump so "bakara" still
 *  lands on Al-Baqarah instead of an empty word search. */
export function fuzzyMatchSurahs(query: string): HifzSurah[] {
  if (typeof query !== 'string') return [];
  const form = latinNameKey(query);
  if (form.length < 4) return [];
  const scored: { s: HifzSurah; d: number }[] = [];
  for (const entry of SURAH_INDEX) {
    let d = Infinity;
    for (const k of entry.latinKeys) {
      if (Math.abs(k.length - form.length) <= 2) d = Math.min(d, levenshtein(form, k));
    }
    if (d <= 2) scored.push({ s: entry.surah, d });
  }
  scored.sort((a, b) => a.d - b.d || a.s.id - b.s.id);
  return scored.slice(0, 3).map((x) => x.s);
}

/** "SurahName N" / "سورة الاسم آية N" / "سورہ نام آیت N" split, or
 *  null. The name part may itself contain spaces ("Aal-e-Imran 10",
 *  "بنی اسرائیل 5"); an optional ayah word (ayah/ayat/آية/آیت) may
 *  sit before the number. */
function splitNamedAyah(query: string): { name: string; ayah: number } | null {
  const m = normalizeDigits(query)
    .trim()
    .match(/^(.+?)\s+(?:ayah|ayat|verse|آية|اية|آیت|ایت)?\s*(\d{1,3})$/i);
  if (!m) return null;
  const name = m[1].trim();
  if (!name || /^\d+$/.test(name)) return null;
  return { name, ayah: Number(m[2]) };
}

/** Parse a jump query. Returns null when the query is not a jump
 *  (the caller then runs a word search, or asks deadEndFor() whether
 *  the query is a jump-shaped dead end). `contextSurahId` is the
 *  surah the search was opened from — it is what "ayah N" resolves
 *  against. Never throws, whatever it is handed. */
export function parseSearchJump(raw: string, contextSurahId?: number, edition: MushafEditionId = 'madani-1405'): SearchJump | null {
  if (typeof raw !== 'string') return null;
  const totalPages = totalPagesForEdition(edition);
  const query = normalizeDigits(raw).trim();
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
  const spaced = query.match(/^(\d{1,4})\s+(\d{1,4})$/);
  if (spaced) {
    const s = getSurahById(Number(spaced[1]));
    const a = Number(spaced[2]);
    if (s && a >= 1 && a <= s.ayahCount) return { kind: 'ayah', surah: s, ayah: a };
    return null;
  }

  // Spelled-out reference: "surah 79 ayah 2", "79 ayah 2",
  // "ayah 2 surah 79", "سورہ 79 آیت 2".
  const spelled =
    lower.match(/^(?:surah|surat|sura|سورة|سوره|سورہ|سورۃ)\s*(\d{1,3})\s*(?:ayah|ayat|verse|آية|اية|آیت|ایت)\s*(\d{1,3})$/) ??
    lower.match(/^(\d{1,3})\s+(?:ayah|ayat|verse|آية|اية|آیت|ایت)\s*(\d{1,3})$/);
  const spelledRev = spelled
    ? null
    : lower.match(/^(?:ayah|ayat|verse|آية|اية|آیت|ایت)\s*(\d{1,3})\s+(?:surah|surat|sura|سورة|سوره|سورہ|سورۃ)\s*(\d{1,3})$/);
  if (spelled || spelledRev) {
    const surahNo = Number(spelled ? spelled[1] : spelledRev![2]);
    const a = Number(spelled ? spelled[2] : spelledRev![1]);
    const s = getSurahById(surahNo);
    if (s && a >= 1 && a <= s.ayahCount) return { kind: 'ayah', surah: s, ayah: a };
    return null;
  }

  // Named ayah: "Ayatul Kursi", "آية الكرسي", "آیت الکرسی" → 2:255.
  const isScript = /[؀-ۿ]/.test(query);
  const namedKeys = isScript ? arabicKeyVariants(query) : [latinNameKey(query)];
  for (const n of NAMED_AYAH_KEYS) {
    if (namedKeys.some((k) => (isScript ? n.arabic : n.latin).has(k))) {
      const s = getSurahById(n.surah);
      if (s) return { kind: 'ayah', surah: s, ayah: n.ayah };
    }
  }

  // Page: "pg 62" / "page 62".
  const pg = lower.match(/^(?:pg|page)\s*(\d{1,5})$/);
  if (pg) {
    const n = Number(pg[1]);
    if (n >= 1 && n <= totalPages) return { kind: 'page', page: n };
    return null;
  }

  // Juz: "juz 5" / "part 5".
  const juz = lower.match(/^(?:juz|part)\s*(\d{1,3})$/);
  if (juz) {
    const n = Number(juz[1]);
    if (n >= 1 && n <= 30) return { kind: 'juz', juz: n };
    return null;
  }

  // Bare number: a surah number (1–114), else a mushaf page in the current edition.
  if (/^\d{1,5}$/.test(query)) {
    const n = Number(query);
    if (n >= 1 && n <= 114) {
      const s = getSurahById(n);
      if (s) return { kind: 'surahs', surahs: [s] };
    }
    if (n >= 1 && n <= totalPages) return { kind: 'page', page: n };
    return null;
  }

  // "ayah N" — ayah N of the surah in context. Without one there is
  // nothing to resolve against, so this stays null and deadEndFor()
  // explains it instead of word-searching the digits.
  const ayahN = lower.match(/^(?:ayah|ayat|verse|آية|اية|آیت|ایت)\s+(\d{1,3})$/);
  if (ayahN) {
    const s = contextSurahId != null ? getSurahById(contextSurahId) : undefined;
    const a = Number(ayahN[1]);
    if (s && a >= 1 && a <= s.ayahCount) return { kind: 'ayah', surah: s, ayah: a };
    return null;
  }

  // "SurahName N" — "Al-Baqarah 4", "Baqra 4", "نازعات 2". The name
  // part must name exactly one surah, or the number is meaningless.
  const named = splitNamedAyah(query);
  if (named) {
    const s = exactSurahForName(named.name);
    if (s) {
      if (named.ayah >= 1 && named.ayah <= s.ayahCount) {
        return { kind: 'ayah', surah: s, ayah: named.ayah };
      }
      return null;
    }
    // No single surah matches the name part: fall through to the
    // plain surah-name / word-search path below.
  }

  // Surah name — transliteration, alias, or Arabic/Urdu script.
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
export function deadEndFor(raw: string, contextSurahId?: number, edition: MushafEditionId = 'madani-1405'): string | null {
  if (typeof raw !== 'string') return null;
  const totalPages = totalPagesForEdition(edition);
  const query = normalizeDigits(raw).trim();
  if (!query) return null;
  const lower = query.toLowerCase();

  const range = parseRefRange(query);
  if (range) {
    const s = getSurahById(range.surah);
    if (!s) return t('search.deadNoSurah').replace('{n}', String(range.surah));
    if (range.from < 1 || range.to > s.ayahCount || range.from >= range.to) {
      return t('search.deadNoRange').replace('{range}', `${range.surah}:${range.from}-${range.to}`).replace('{name}', s.name).replace('{n}', String(s.ayahCount));
    }
    return null;
  }

  const ref = parseRef(query);
  if (ref) {
    const s = getSurahById(ref.surah);
    if (s && ref.ayah >= 1 && ref.ayah <= s.ayahCount) return null;
    return s
      ? t('search.deadNoAyahRef').replace('{ref}', `${ref.surah}:${ref.ayah}`).replace('{name}', s.name).replace('{n}', String(s.ayahCount))
      : t('search.deadNoSurah').replace('{n}', String(ref.surah));
  }

  const spaced = query.match(/^(\d{1,4})\s+(\d{1,4})$/);
  if (spaced) {
    const s = getSurahById(Number(spaced[1]));
    const a = Number(spaced[2]);
    if (s && a >= 1 && a <= s.ayahCount) return null;
    return s
      ? t('search.deadNoAyahRef').replace('{ref}', `${spaced[1]}:${a}`).replace('{name}', s.name).replace('{n}', String(s.ayahCount))
      : t('search.deadNoSurah').replace('{n}', spaced[1]);
  }

  const pg = lower.match(/^(?:pg|page)\s*(\d{1,5})$/);
  if (pg) {
    const n = Number(pg[1]);
    if (n < 1 || n > totalPages) return t('search.deadNoPage').replace('{n}', String(n)).replace('{total}', String(totalPages));
    return null;
  }

  const juz = lower.match(/^(?:juz|part)\s*(\d{1,3})$/);
  if (juz) {
    const n = Number(juz[1]);
    if (n < 1 || n > 30) return t('search.deadNoJuz').replace('{n}', String(n));
    return null;
  }

  if (/^\d{1,5}$/.test(query)) {
    const n = Number(query);
    if (n > totalPages) return t('search.deadNoSurahPage').replace('{n}', String(n)).replace('{total}', String(totalPages));
    return null;
  }

  const ayahN = lower.match(/^(?:ayah|ayat|verse|آية|اية|آیت|ایت)\s+(\d{1,3})$/);
  if (ayahN) {
    const s = contextSurahId != null ? getSurahById(contextSurahId) : undefined;
    const a = Number(ayahN[1]);
    if (!s) return t('search.deadWhichSurah').split('{n}').join(String(a));
    if (a < 1 || a > s.ayahCount) {
      return t('search.deadNoAyah').replace('{n}', String(a)).replace('{name}', s.name).replace('{total}', String(s.ayahCount));
    }
    return null;
  }

  const named = splitNamedAyah(query);
  if (named) {
    const s = exactSurahForName(named.name);
    if (s && (named.ayah < 1 || named.ayah > s.ayahCount)) {
      return t('search.deadNoAyah').replace('{n}', String(named.ayah)).replace('{name}', s.name).replace('{total}', String(s.ayahCount));
    }
  }
  return null;
}
