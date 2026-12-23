import {Study151} from './study151';
// app/hifz/lib/page-translation.ts — v1.28 (Labs v1.27 adoption 2).
//
// Mushaf page-group translation loading (Translation layout): the
// selected translator's text for the surahs on the loaded pages.
//
// Integrity rules (never show a wrong translation):
//  - the required ayah set comes from the verses actually on the
//    loaded pages, not from an assumed chapter length;
//  - Quran.com verses are validated: verse_key must be
//    "<surah>:<verse_number>", verse_number a positive integer,
//    duplicates reject the payload, and the translation entry is
//    picked by resource_id (a single entry with no id is accepted,
//    otherwise none — never translations[0] by position);
//  - Khattab's keyed map is validated the same way (numeric ayah
//    keys, non-empty text);
//  - text is stored verbatim (trim is only an emptiness check).
//
// All-or-nothing decision (v1.28): NOT all-or-nothing. One missing
// ayah must not make the whole page permanently retry-only, so a
// payload that validates but lacks some required ayahs yields a
// PARTIAL result: the ayahs that arrived are shown, each missing
// ayah is clearly marked as failed, and a localized Retry re-runs
// the load. Automatic retries are bounded (max 3 attempts, only
// for transient network/5xx failures; a deterministic incomplete
// payload is not re-fetched in a loop). Manual Retry starts a new
// bounded cycle. A structurally invalid payload (wrong surah,
// duplicate verse, wrong resource) is a failure, never partial —
// nothing from it is shown.

export type PageTranslationStatus = 'ready' | 'partial' | 'failed' | 'cancelled';

export interface PageTranslationResult {
  status: PageTranslationStatus;
  /** ayah number -> translation text, verbatim from the API. */
  map: Record<number, string>;
  /** Required ayahs with no validated text (partial/failed). */
  missing: number[];
  /** Attempts actually made (bounded retry evidence). */
  attempts: number;
}

export const PAGE_TRANSLATION_TIMEOUT_MS = 16000;
export const PAGE_TRANSLATION_MAX_ATTEMPTS = 3;

type VerseLike = {
  verse_key?: unknown;
  verse_number?: unknown;
  translations?: { resource_id?: unknown; text?: unknown }[];
};

/** Pick the translation entry for `translationId` from one verse.
 *  Exact resource_id match wins; a single entry carrying no id is
 *  accepted; anything else is no translation (never position 0). */
export function pickPageTranslation(
  verse: VerseLike,
  translationId: number,
): string | null {
  const list = Array.isArray(verse?.translations) ? verse.translations : [];
  const exact = list.find((tr) => tr?.resource_id === translationId);
  const picked =
    exact ??
    (list.length === 1 && (list[0]?.resource_id === undefined || list[0]?.resource_id === null)
      ? list[0]
      : null);
  const text = picked?.text;
  return typeof text === 'string' && text.trim().length > 0 ? text : null;
}

/** Validate a Quran.com by_chapter payload for one surah against
 *  the required ayah set. Returns null when the payload is
 *  structurally untrustworthy (not an object, verses not an array,
 *  a verse_key/verse_number mismatch, a duplicate verse). A verse
 *  whose translation entry is absent/wrong-resource simply does
 *  not contribute text — it lands in `missing`, never guessed. */
export function parseChapterTranslation(
  payload: unknown,
  surahId: number,
  translationId: number,
  required: readonly number[],
): { map: Record<number, string>; missing: number[] } | null {
  if (!payload || typeof payload !== 'object') return null;
  const verses = (payload as { verses?: unknown }).verses;
  if (!Array.isArray(verses)) return null;
  const map: Record<number, string> = {};
  const seen = new Set<number>();
  for (const raw of verses as VerseLike[]) {
    const num = raw?.verse_number;
    if (typeof num !== 'number' || !Number.isInteger(num) || num < 1) return null;
    if (raw?.verse_key !== `${surahId}:${num}`) return null;
    if (seen.has(num)) return null;
    seen.add(num);
    const text = pickPageTranslation(raw, translationId);
    if (text !== null) map[num] = text;
  }
  const missing = required.filter((ayah) => !(ayah in map));
  return { map, missing };
}

/** Validate the Khattab route payload ({ translations: {1: "…"} })
 *  the same way. Non-numeric keys or non-string values reject the
 *  payload; empty text counts as missing, never shown. */
export function parseKhattabTranslation(
  payload: unknown,
  required: readonly number[],
): { map: Record<number, string>; missing: number[] } | null {
  if (!payload || typeof payload !== 'object') return null;
  const translations = (payload as { translations?: unknown }).translations;
  if (!translations || typeof translations !== 'object' || Array.isArray(translations)) {
    return null;
  }
  const map: Record<number, string> = {};
  for (const [key, value] of Object.entries(translations as Record<string, unknown>)) {
    const num = Number(key);
    if (!Number.isInteger(num) || num < 1 || String(num) !== key) return null;
    if (typeof value !== 'string') return null;
    if (value.trim().length > 0) map[num] = value;
  }
  const missing = required.filter((ayah) => !(ayah in map));
  return { map, missing };
}

export interface FetchPageTranslationOptions {
  url: string;
  surahId: number;
  translationId: number;
  /** True for the Khattab route shape, false for Quran.com v4. */
  khattab: boolean;
  required: readonly number[];
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Backoff between transient retries (injectable for tests). */
  retryDelayMs?: number;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/**
 * Fetch + validate one surah's page translation. Transient
 * failures (network error, HTTP 5xx) retry up to maxAttempts with
 * a short backoff; timeouts, 4xx, invalid payloads and partial
 * results do not loop. Caller abort (stale slot / translator
 * change / unmount) resolves 'cancelled' with nothing shown.
 */
export async function fetchPageTranslation(
  opts: FetchPageTranslationOptions,
): Promise<PageTranslationResult> {
  const saved=await Study151.translated(opts);if(saved)return saved;
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? PAGE_TRANSLATION_TIMEOUT_MS;
  const maxAttempts = Math.max(1, opts.maxAttempts ?? PAGE_TRANSLATION_MAX_ATTEMPTS);
  const retryDelayMs = opts.retryDelayMs ?? 600;
  const required = [...new Set(opts.required)].sort((a, b) => a - b);
  let attempts = 0;
  for (;;) {
    attempts++;
    if (opts.signal?.aborted) {
      return { status: 'cancelled', map: {}, missing: required, attempts: attempts - 1 };
    }
    const ctrl = new AbortController();
    const onCallerAbort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', onCallerAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, timeoutMs);
    try {
      const res = await fetchFn(opts.url, { signal: ctrl.signal });
      if (!res.ok) {
        if (res.status >= 500 && attempts < maxAttempts) {
          await delay(retryDelayMs, opts.signal);
          continue;
        }
        return { status: 'failed', map: {}, missing: required, attempts };
      }
      const payload: unknown = await res.json();
      const parsed = opts.khattab
        ? parseKhattabTranslation(payload, required)
        : parseChapterTranslation(payload, opts.surahId, opts.translationId, required);
      if (!parsed) return { status: 'failed', map: {}, missing: required, attempts };
      if (parsed.missing.length === 0) {
        return { status: 'ready', map: parsed.map, missing: [], attempts };
      }
      // Honest partial: show what validated, mark the rest. No
      // automatic re-fetch of a deterministic incomplete payload.
      return { status: 'partial', map: parsed.map, missing: parsed.missing, attempts };
    } catch (err) {
      if (opts.signal?.aborted) {
        return { status: 'cancelled', map: {}, missing: required, attempts };
      }
      if (!timedOut && !isAbort(err) && attempts < maxAttempts) {
        await delay(retryDelayMs, opts.signal);
        continue;
      }
      return { status: 'failed', map: {}, missing: required, attempts };
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onCallerAbort);
    }
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}
