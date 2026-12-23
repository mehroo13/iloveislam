import {complete148} from './complete148';
// app/hifz/lib/indopak-nastaleeq.ts — authentic Indo-Pak script
// text (text_indopak_nastaleeq) paired with the bundled QuranWBW
// IndoPak Nastaleeq font (v1.16). The QF API exposes Nastaleeq at
// verse level only (verified: it is not a word_field), so verse
// text is split into word tokens and aligned to the word positions
// the reader already has: standalone waqf-mark tokens merge into
// the preceding word, and the ayah-end marker (PUA, e.g. U+F501)
// rides on the last token. Alignment is exact for the overwhelming
// majority of verses (measured 2026-12-15: 612/614 verses across
// chapters 1,2,18,36,55,78,112,114); a verse whose token count
// still mismatches returns null and the caller renders that verse
// in the previous Indo-Pak text — never a guessed mapping.
// Chapter data is cached at most one week (QF terms).

import {
  fetchWithTimeout,
  getCachedDataEntry,
  listCachedDataKeys,
  putCachedData,
} from './mushaf-packs';
import {
  decideDownload,
  getNetworkStatus,
  readDownloadOver,
} from './download-network';

function isArabicLetter(ch: string): boolean {
  const n = ch.codePointAt(0) ?? 0;
  return (n >= 0x0621 && n <= 0x064a) || (n >= 0x066e && n <= 0x06d3) || n === 0x06ff;
}

/** Split verse Nastaleeq text into word tokens: mark-only tokens
 *  (waqf signs, end marker) merge into the preceding word. Pure. */
export function splitNastaleeqVerse(text: string): string[] {
  const merged: string[] = [];
  for (const tok of text.trim().split(/\s+/)) {
    if (!tok) continue;
    if ([...tok].some(isArabicLetter) || merged.length === 0) merged.push(tok);
    else merged[merged.length - 1] += ` ${tok}`;
  }
  return merged;
}

/** Trailing waqf/pause-mark cluster (U+0610–U+061A, U+06D6–U+06ED),
 *  usually space-separated in Nastaleeq text. A combining mark after
 *  a space has no base letter: some Android system fonts draw a
 *  tofu box for it (U+0615 on Mehran's phone, 2026-12-20) even
 *  though the bundled fonts contain the glyph. The renderer draws
 *  this cluster as inline SVG (lib/waqf-glyphs) with the canonical
 *  characters kept sr-only, so no device font is involved. Pure. */
export function splitTrailingWaqf(token: string): { base: string; marks: string } {
  const m = token.match(/^(.*?)\s+([\u0610-\u061A\u06D6-\u06ED]+)$/u);
  if (!m || !m[1]) return { base: token, marks: '' };
  return { base: m[1], marks: m[2] };
}

function isPua(ch: string): boolean {
  const n = ch.codePointAt(0) ?? 0;
  return n >= 0xe000 && n <= 0xf8ff;
}

/** Split a LAST-word token into word text + ayah-end marker
 *  (the PUA glyph the Nastaleeq font draws as the ayah circle).
 *  v1.21 CRITICAL FIX: text_indopak_nastaleeq uses PUA for two
 *  things — the ayah-end marker AND in-word glyphs (903 in-word
 *  occurrences, e.g. U+F64B inside 18:5:7, U+F61F starting
 *  4:37:1). The old implementation truncated at the FIRST PUA
 *  anywhere, deleting real letters from 882 words. Only the
 *  FINAL PUA char is the marker, and only when nothing but
 *  marks/spaces follows it (22:77: marker then U+06DF — the mark
 *  stays with the word). In-word PUA glyphs are font glyphs and
 *  must render. Callers must apply this ONLY to a verse's last
 *  token; every other token displays in full. Pure. */
export function splitEndMarker(token: string): { word: string; marker: string } {
  const chars = [...token];
  let idx = -1;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (isPua(chars[i])) { idx = i; break; }
  }
  if (idx === -1) return { word: token, marker: '' };
  // A marker sits in the trailing cluster: no Arabic letter may
  // follow it. Letters after the last PUA mean it is an in-word
  // glyph, not a marker — display the token untouched.
  if (chars.slice(idx + 1).some(isArabicLetter)) {
    return { word: token, marker: '' };
  }
  const word = (chars.slice(0, idx).join('') + chars.slice(idx + 1).join('')).trimEnd();
  return { word, marker: chars[idx] };
}

/**
 * Align Nastaleeq tokens to canonical word positions (v1.21).
 * Exact count match returns tokens unchanged. Two deterministic
 * repairs, applied ONLY when they make the count exact — never a
 * guessed mapping:
 *  1. Canonical word containing a space (e.g. 2:181 word 3
 *     "بَعْدَ مَا") split into two Nastaleeq tokens: merge the
 *     token pair at that word's position (2:181, 8:6, 13:37,
 *     37:130, 72:16).
 *  2. A whole word encoded as a lone PUA glyph token merged into
 *     the preceding token by splitNastaleeqVerse (73:20
 *     "مِنْ \uF666" = مِنْ + ثُلُثَيِ glyph; 18:19 "مِنْهُ \uF658"
 *     = مِنْهُ + وَلْيَتَلَطَّفْ glyph): split the trailing
 *     space+PUA segment back into its own token.
 * Anything else returns null and the caller renders the labelled
 * fallback. Pure; corpus-tested over all 6,236 verses.
 */
export function alignNastaleeqTokens(
  tokens: string[],
  wordCount: number,
  canonicalWords?: readonly (string | undefined)[],
): string[] | null {
  if (tokens.length === wordCount) return tokens;
  if (tokens.length > wordCount && canonicalWords) {
    // Merge pairs at canonical space-words, left to right. Each
    // merge consumes one extra token; positions shift accordingly.
    // A real joined word has Arabic letters on BOTH sides of the
    // space (13:37's last word carries a trailing space + BOMs —
    // not a joined word).
    const spaceAt = canonicalWords
      .map((w, i) => {
        if (!w) return -1;
        const parts = w.trim().split(/\s+/).filter((x) => [...x].some(isArabicLetter));
        return parts.length >= 2 ? i : -1;
      })
      .filter((i) => i >= 0);
    if (spaceAt.length === tokens.length - wordCount) {
      const out = [...tokens];
      let shift = 0;
      for (const i of spaceAt) {
        const at = i + shift;
        if (at + 1 >= out.length) return null;
        out.splice(at, 2, `${out[at]} ${out[at + 1]}`);
        shift++;
      }
      if (out.length === wordCount) return out;
    }
    return null;
  }
  if (tokens.length < wordCount) {
    const need = wordCount - tokens.length;
    const out: string[] = [];
    let split = 0;
    for (const tok of tokens) {
      const m = split < need ? tok.match(/^(.*\S)\s+([\uE000-\uF8FF]+)$/u) : null;
      // Only a mid-verse glyph segment splits: the last token's
      // trailing PUA is the ayah-end marker, never a word.
      if (m && tok !== tokens[tokens.length - 1]) {
        out.push(m[1], m[2]);
        split++;
      } else {
        out.push(tok);
      }
    }
    if (split === need && out.length === wordCount) return out;
    return null;
  }
  return null;
}

/** verse_key -> word tokens (null = alignment mismatch, fall back). */
export type NastaleeqMap = Record<string, string[] | null>;

const inflight = new Map<number, Promise<NastaleeqMap>>();

async function fetchChapter(chapter: number, bypassNetworkGate = false): Promise<NastaleeqMap> {
  // Verse text is edition-independent (the same Nastaleeq script is
  // laid out by the 13/15/16-line edition data); the cache is keyed
  // by script version + chapter, never by edition, and its shape is
  // validated before use so a corrupt entry re-fetches instead of
  // silently falling back for a week.
  const cacheKey = `nastaleeq/text_indopak_nastaleeq-v2/c${chapter}.json`;
  const cachedEntry = await getCachedDataEntry<NastaleeqMap>(cacheKey).catch(
    () => null,
  );
  const cached = cachedEntry?.data ?? null;
  const cachedValid = complete148(chapter,cached);
  if (cachedValid && cached && cachedEntry && !cachedEntry.expired) {
    return cached;
  }
  // v1.18 network gate + proxy: direct api.quran.com fails on
  // some networks (why the proxy exists); metered downloads obey
  // the Download-over preference. An expired copy is used while
  // offline/waiting rather than orphaning the page.
  const decision = bypassNetworkGate
    ? { allowed: true }
    : decideDownload({
        pref: readDownloadOver(),
        status: await getNetworkStatus(),
        kind: 'page',
      });
  if (!decision.allowed) {
    return cachedValid && cached ? cached : {};
  }
  const out: NastaleeqMap = {};
  try {
    const res = await fetchWithTimeout(
      `/api/quran/verses/by_chapter/${chapter}?words=true&word_fields=position,char_type_name,text_indopak&fields=text_indopak_nastaleeq&per_page=all`,
      20000,
    );
    if (!res.ok) return cachedValid && cached ? cached : out;
    const json = (await res.json()) as {
      verses?: {
        verse_key: string;
        text_indopak_nastaleeq?: string;
        words?: { char_type_name: string; text_indopak?: string }[];
      }[];
    };
    for (const v of json.verses ?? []) {
      const canon = (v.words ?? []).filter((w) => w.char_type_name !== 'end');
      const tokens = v.text_indopak_nastaleeq
        ? splitNastaleeqVerse(v.text_indopak_nastaleeq)
        : [];
      out[v.verse_key] = alignNastaleeqTokens(
        tokens,
        canon.length,
        canon.map((w) => w.text_indopak),
      );
    }
    // Never cache an all-mismatch/empty result: that is an API
    // failure shape, and caching it would suppress the authentic
    // script for a week. The reader labels the fallback + retry.
    if (complete148(chapter,out)) {
      await putCachedData(cacheKey, out);
    } else if(cachedValid && cached)return cached;
  } catch {
    /* offline / API down: expired copy beats fallback text */
    if (cachedValid && cached) return cached;
  }
  return out;
}

export function getNastaleeqChapter(chapter: number, bypassNetworkGate = false): Promise<NastaleeqMap> {
  let p = bypassNetworkGate ? undefined : inflight.get(chapter);
  if (!p) {
    p = fetchChapter(chapter, bypassNetworkGate).finally(() => inflight.delete(chapter));
    inflight.set(chapter, p);
  }
  return p;
}

/** Nastaleeq tokens for every verse key given (fetches the needed
 *  chapters in parallel; missing/mismatched verses map to null). */
export async function getNastaleeqForVerses(verseKeys: string[], bypassNetworkGate = false): Promise<NastaleeqMap> {
  const chapters = [...new Set(verseKeys.map((k) => Number(k.split(':')[0])))].filter(
    (n) => Number.isFinite(n) && n >= 1 && n <= 114,
  );
  const maps = await Promise.all(chapters.map((c) => getNastaleeqChapter(c, bypassNetworkGate)));
  const out: NastaleeqMap = {};
  for (const m of maps) Object.assign(out, m);
  return out;
}

/** Chapters whose Nastaleeq text is cached + valid (v1.25). */
export async function cachedNastaleeqChapters(): Promise<Set<number>> {
  const keys = await listCachedDataKeys('nastaleeq/text_indopak_nastaleeq-v2/').catch(
    () => [] as string[],
  );
  const out = new Set<number>();
  for (const k of keys) {
    const m = k.match(/\/c(\d+)\.json$/);
    if (m && complete148(Number(m[1]),(await getCachedDataEntry(k).catch(()=>null))?.data)) out.add(Number(m[1]));
  }
  return out;
}

/**
 * Seed every chapter's Nastaleeq text for offline Indo-Pak
 * reading (v1.25): bounded-parallel, resume-aware (valid cached
 * chapters skip the network inside fetchChapter), failures
 * reported. The caller has already applied the Download-over
 * gate for the whole text download, so the per-chapter page
 * gate is bypassed here.
 */
export async function seedNastaleeqChapters(opts: {
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
} = {}): Promise<{ done: number; total: number; failures: number[] }> {
  const total = 114;
  const failures: number[] = [];
  let done = 0;
  let next = 1;
  const worker = async () => {
    while (next <= total) {
      if (opts.signal?.aborted) return;
      const chapter = next++;
      await fetchChapter(chapter, true).catch(() => null);
      const map=(await getCachedDataEntry(`nastaleeq/text_indopak_nastaleeq-v2/c${chapter}.json`).catch(()=>null))?.data;
      if (complete148(chapter,map)) done++;
      else failures.push(chapter);
      // Progress counts settled chapters (done + failed) so the
      // bar reaches the end even when some chapters fail; the
      // result's done/failures still report success honestly.
      opts.onProgress?.(done + failures.length, total);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(opts.concurrency ?? 4, total) }, worker),
  );
  return { done, total, failures };
}
