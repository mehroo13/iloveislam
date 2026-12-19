// app/hifz/lib/study-fetch.ts — surah/ayah study fetch integrity
// (v1.27, adopted from the Labs v1.26 behaviour in our source).
//
// The study screens fetch a whole chapter (audio + translation)
// per_page=all — that shape already shipped (Al-Baqarah = 286
// ayahs in one response, cached 7 days by the service worker's
// API cache), so the data cost is unchanged; what is new is that
// nothing renders or plays until it proves it is what was asked
// for:
//  - translation/reciter ids validated against the catalogues;
//  - every verse validated (chapter, verse_number sequence,
//    verse_key, non-empty Uthmani AND IndoPak text);
//  - incomplete chapter / missing translation detected as its
//    own status, never silently rendered partial;
//  - translation picked by resource_id, never blindly [0];
//  - in-flight dedupe + abort + stale-job guard;
//  - status machine: loading / ready / missing / failed /
//    cancelled, with localized retry in the UI.
// Play is disabled by callers while the loaded audio's reciter
// differs from the selected reciter (no wrong-reciter playback).

import {
  KHATTAB_TRANSLATION_ID,
  RECITERS,
  TRANSLATIONS,
  type Verse,
} from '../../quran/lib';

export type StudyStatus = 'loading' | 'ready' | 'missing' | 'failed' | 'cancelled';

export interface StudyResult {
  status: Exclude<StudyStatus, 'loading'>;
  verses: Verse[];
  /** Reciter the loaded audio actually belongs to. */
  loadedReciterId: number;
  /** Translation the loaded text actually belongs to. */
  loadedTranslationId: number;
  problems: string[];
}

export function isValidTranslationId(id: number): boolean {
  return TRANSLATIONS.some((t) => t.id === id);
}
export function isValidReciterId(id: number): boolean {
  return RECITERS.some((r) => r.id === id);
}

interface TranslationEntry {
  resource_id?: number;
  text?: string;
}

/**
 * Pick the requested translation by resource_id. Entries carrying
 * ids must match; an entry with no id (Khattab substitution,
 * already verified by verse) is accepted only when it is the
 * sole entry. Returns null when the requested translation is
 * missing — never another translation dressed as the picked one.
 */
export function pickTranslation(
  verse: { translations?: TranslationEntry[] },
  translationId: number,
): string | null {
  const entries = verse.translations ?? [];
  const match = entries.find((e) => e.resource_id === translationId);
  if (match && typeof match.text === 'string' && match.text.trim()) return match.text;
  if (entries.length === 1 && entries[0].resource_id === undefined) {
    const text = entries[0].text;
    return typeof text === 'string' && text.trim() ? text : null;
  }
  return null;
}

/** Validate one verse against its expected key. Problems listed. */
export function validateStudyVerse(
  verse: Verse,
  surahId: number,
  ayah: number,
  translationId: number,
): string[] {
  const problems: string[] = [];
  if (verse.verse_key !== `${surahId}:${ayah}`) {
    problems.push(`verse_key ${String(verse.verse_key)} != ${surahId}:${ayah}`);
  }
  if (verse.verse_number !== ayah) {
    problems.push(`verse_number ${String(verse.verse_number)} != ${ayah}`);
  }
  if (!verse.text_uthmani?.trim()) problems.push(`${surahId}:${ayah} empty Uthmani`);
  if (!verse.text_indopak?.trim()) problems.push(`${surahId}:${ayah} empty IndoPak`);
  if (pickTranslation(verse, translationId) === null) {
    problems.push(`${surahId}:${ayah} translation ${translationId} missing`);
  }
  return problems;
}

/**
 * Validate a whole-chapter payload: exact ayah count, exact
 * sequence, every verse valid. `missing` = payload arrived but
 * is incomplete / a translation is absent; `failed` = payload
 * is not a chapter at all. Verses are returned with translations
 * narrowed to the picked resource only.
 */
export function validateChapterVerses(
  data: unknown,
  surahId: number,
  ayahCount: number,
  translationId: number,
): { status: 'ready' | 'missing' | 'failed'; verses: Verse[]; problems: string[] } {
  const verses = (data as { verses?: unknown } | null)?.verses;
  if (!Array.isArray(verses)) {
    return { status: 'failed', verses: [], problems: ['no verses array'] };
  }
  const problems: string[] = [];
  if (verses.length !== ayahCount) {
    problems.push(`chapter incomplete: ${verses.length} of ${ayahCount} ayahs`);
  }
  const out: Verse[] = [];
  verses.forEach((raw, i) => {
    const v = raw as Verse;
    problems.push(...validateStudyVerse(v, surahId, i + 1, translationId));
    const text = pickTranslation(v, translationId);
    out.push({ ...v, translations: text ? [{ text }] : [] });
  });
  return {
    status: problems.length === 0 ? 'ready' : 'missing',
    verses: problems.length === 0 ? out : [],
    problems,
  };
}

/** Validate a by_key payload for exactly the requested ayah. */
export function validateVerseByKey(
  data: unknown,
  key: string,
  translationId: number,
): { status: 'ready' | 'missing' | 'failed'; verse: Verse | null; problems: string[] } {
  const verse = (data as { verse?: Verse } | null)?.verse;
  if (!verse) return { status: 'failed', verse: null, problems: ['no verse'] };
  const [surahId, ayah] = key.split(':').map(Number);
  const problems = validateStudyVerse(verse, surahId, ayah, translationId);
  if (problems.length > 0) return { status: 'missing', verse: null, problems };
  const text = pickTranslation(verse, translationId);
  return {
    status: 'ready',
    verse: { ...verse, translations: text ? [{ text }] : [] },
    problems: [],
  };
}

/* ---------------- fetch with dedupe + abort ---------------- */

const inFlight = new Map<string, Promise<StudyResult>>();

export interface FetchChapterStudyOptions {
  apiBase: string;
  surahId: number;
  ayahCount: number;
  translationId: number;
  reciterId: number;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Fetch + validate a whole chapter for study. Concurrent calls
 * for the same surah+translation+reciter share one request
 * (dedupe); an aborted signal resolves `cancelled`, never a
 * stale render. Khattab (131) substitutes from its own route
 * and each substituted text is keyed by verse_number against
 * the validated verse sequence.
 */
export function fetchChapterStudy(opts: FetchChapterStudyOptions): Promise<StudyResult> {
  const { surahId, translationId, reciterId } = opts;
  if (!isValidTranslationId(translationId) || !isValidReciterId(reciterId)) {
    return Promise.resolve({
      status: 'failed',
      verses: [],
      loadedReciterId: reciterId,
      loadedTranslationId: translationId,
      problems: ['invalid translation/reciter id'],
    });
  }
  const dedupeKey = `${surahId}:${translationId}:${reciterId}`;
  const pending = inFlight.get(dedupeKey);
  if (pending && !opts.signal) return pending;
  const run = (async (): Promise<StudyResult> => {
    const fetchFn = opts.fetchFn ?? fetch;
    const base: Omit<StudyResult, 'status' | 'verses' | 'problems'> = {
      loadedReciterId: reciterId,
      loadedTranslationId: translationId,
    };
    try {
      const res = await fetchFn(
        `${opts.apiBase}/verses/by_chapter/${surahId}?fields=text_indopak,text_uthmani&translations=${translationId === KHATTAB_TRANSLATION_ID ? 20 : translationId}&audio=${reciterId}&per_page=all`,
        { signal: opts.signal },
      );
      if (!res.ok) return { ...base, status: 'failed', verses: [], problems: [`HTTP ${res.status}`] };
      const data: unknown = await res.json();
      if (translationId === KHATTAB_TRANSLATION_ID) {
        // Substitute Khattab text keyed by verse_number; the
        // verse sequence itself is validated below, so a text
        // can only land on its own ayah.
        try {
          const kRes = await fetchFn(
            `https://www.iloveislam.life/api/quran/khattab/${surahId}`,
            { signal: opts.signal },
          );
          if (kRes.ok) {
            const kData = (await kRes.json()) as { translations?: Record<number, string> };
            const verses = (data as { verses?: Verse[] }).verses ?? [];
            for (const v of verses) {
              const text = kData.translations?.[v.verse_number];
              v.translations =
                typeof text === 'string' && text.trim() ? [{ text }] : [];
            }
          }
        } catch (err) {
          if (opts.signal?.aborted) throw err;
          /* Khattab route down: validation reports missing */
        }
      }
      const checked = validateChapterVerses(data, surahId, opts.ayahCount, translationId);
      return { ...base, status: checked.status, verses: checked.verses, problems: checked.problems };
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return { ...base, status: 'cancelled', verses: [], problems: ['aborted'] };
      }
      return { ...base, status: 'failed', verses: [], problems: [String(err)] };
    }
  })();
  if (!opts.signal) {
    inFlight.set(dedupeKey, run);
    void run.finally(() => {
      if (inFlight.get(dedupeKey) === run) inFlight.delete(dedupeKey);
    });
  }
  return run;
}
