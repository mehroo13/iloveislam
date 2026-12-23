// app/hifz/lib/reader-page-seed.ts — v1.25 offline page-text
// seeding (see the block below). Standalone module (structural
// types only) so it unit-tests without the server fetch graph;
// it writes the same ili-reader-pages-v1 cache, same URL keys
// and same trimmed shape as lib/reader-page-cache, which remains
// the read path.
import { validateReaderPage } from './reader-page-integrity';

export const READER_PAGE_CACHE = 'ili-reader-pages-v1';

export interface SeededReaderPage {
  page: number;
  verses: {
    verse_key: string;
    text_uthmani?: string;
    juz_number?: number;
    hizb_number?: number;
    words?: {
      text_uthmani?: string;
      text_indopak?: string;
      line_number?: number;
      page_number?: number;
      position?: number;
      char_type_name?: string;
    }[];
  }[];
  tajweed?: unknown;
  meta?: unknown;
}

export function readerPageUrl(page: number, edition: string): string {
  return `/api/quran/reader-page/${page}?edition=${edition}`;
}

/** Same trim as reader-page-cache: only fields the render reads. */
export function trimSeededReaderPage(data: SeededReaderPage): SeededReaderPage {
  return {
    page: data.page,
    meta: data.meta,
    tajweed: data.tajweed,
    verses: data.verses.map((v) => ({
      verse_key: v.verse_key,
      text_uthmani: v.text_uthmani,
      juz_number: v.juz_number,
      hizb_number: v.hizb_number,
      words: (v.words ?? []).map((w) => ({
        text_uthmani: w.text_uthmani,
        text_indopak: w.text_indopak,
        line_number: w.line_number,
        page_number: w.page_number,
        position: w.position,
        char_type_name: w.char_type_name,
      })),
    })),
  };
}

async function openPageCache(): Promise<Cache | null> {
  try {
    if (typeof caches !== 'undefined') return await caches.open(READER_PAGE_CACHE);
  } catch {
    /* Cache API unavailable */
  }
  return null;
}

async function cachedPage(
  cache: Cache,
  page: number,
  edition: string,
): Promise<SeededReaderPage | null> {
  try {
    const hit = await cache.match(readerPageUrl(page, edition));
    if (hit) {
      const data = (await hit.json()) as SeededReaderPage;
      return validateReaderPage(data, page).ok ? data : null;
    }
  } catch {
    /* fall through */
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  v1.25 offline page-text seeding.                                    */
/*                                                                      */
/*  The truth the pack wording now matches: fonts + glyph codes     */
/*  alone do NOT render a page — the word text lives here, in       */
/*  ili-reader-pages-v1, and pages only landed here when read. A    */
/*  "complete offline Mushaf" therefore seeds EVERY page's text     */
/*  during the pack download (and bundled editions get the same     */
/*  seeding as a text download), so a never-opened page renders     */
/*  in airplane mode. Resume skips valid cached pages; a corrupt    */
/*  entry is re-fetched and overwritten; failures retry once and    */
/*  are reported, never silently counted.                           */
/* ------------------------------------------------------------------ */

/** Estimated stored bytes of one edition's seeded page text
 *  (trimmed JSON, ~15 KB/page measured shape). Used only as the
 *  progress denominator / size estimate; progress itself counts
 *  real stored bytes. */
export const READER_TEXT_BYTES_PER_PAGE_ESTIMATE = 15_000;
export function readerTextBytesEstimate(totalPages: number): number {
  return totalPages * READER_TEXT_BYTES_PER_PAGE_ESTIMATE;
}

/** One valid cached page, or null (missing/corrupt). This is the
 *  airplane-mode read path: no network is touched. */
export async function getCachedReaderPage(
  page: number,
  edition: string,
): Promise<SeededReaderPage | null> {
  const cache = await openPageCache();
  if (!cache) return null;
  return cachedPage(cache, page, edition);
}

async function scanCachedReaderPages(
  cache: Cache,
  edition: string,
  totalPages: number,
): Promise<Map<number, number>> {
  const found = new Map<number, number>();
  let keys: readonly Request[] = [];
  try {
    keys = await cache.keys();
  } catch {
    return found;
  }
  const prefix = '/api/quran/reader-page/';
  const suffix = `?edition=${edition}`;
  const present: number[] = [];
  for (const req of keys) {
    let pathname = req.url;
    try { pathname = new URL(req.url).pathname + new URL(req.url).search; } catch { /* keep raw */ }
    if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) continue;
    const page = Number(pathname.slice(prefix.length, pathname.length - suffix.length));
    if (Number.isInteger(page) && page >= 1 && page <= totalPages) present.push(page);
  }
  let next = 0;
  const worker = async () => {
    while (next < present.length) {
      const page = present[next++];
      try {
        const hit = await cache.match(readerPageUrl(page, edition));
        if (!hit) continue;
        const text = await hit.text();
        const data = JSON.parse(text) as SeededReaderPage;
        if (validateReaderPage(data, page).ok) {
          found.set(page, new TextEncoder().encode(text).length);
        }
      } catch {
        /* corrupt entry: not counted; seeding re-fetches it */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, present.length || 1) }, worker));
  return found;
}

/** Pages whose text is already stored + valid for this edition. */
export async function cachedReaderPages(
  edition: string,
  totalPages: number,
): Promise<Set<number>> {
  const cache = await openPageCache();
  if (!cache) return new Set();
  return new Set((await scanCachedReaderPages(cache, edition, totalPages)).keys());
}

export interface SeedReaderPagesResult {
  done: number;
  total: number;
  /** Real stored bytes of the seeded text (cached + new). */
  bytes: number;
  failures: number[];
}

export interface SeedReaderPagesOptions {
  concurrency?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  /** Return false to stop dispatching (pause / metered switch). */
  shouldContinue?: () => boolean;
  onProgress?: (done: number, bytes: number, page: number) => void;
}

/**
 * Seed every page's text for an edition into the reader-page
 * cache: bounded-parallel, resume-aware, validated before store,
 * real-byte progress, one retry pass for failures. Throws only
 * on abort/quota/no-storage; per-page failures are returned.
 */
export async function seedReaderPages(
  edition: string,
  totalPages: number,
  opts: SeedReaderPagesOptions = {},
): Promise<SeedReaderPagesResult> {
  const cache = await openPageCache();
  if (!cache) throw new Error('reader page cache unavailable');
  const fetchFn = opts.fetchFn ?? fetch;
  const stored = await scanCachedReaderPages(cache, edition, totalPages);
  let bytes = [...stored.values()].reduce((a, b) => a + b, 0);
  const report = (page: number) => opts.onProgress?.(stored.size, bytes, page);
  report(0);

  const fetchOne = async (page: number): Promise<boolean> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const onAbort = () => ctrl.abort();
    if (opts.signal?.aborted) ctrl.abort();
    else opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      let data: SeededReaderPage | null = null;
      if (!opts.fetchFn && edition === 'madani-1405' && typeof window !== 'undefined') {
        const {localPage} = await import('./local-reader');
        data = await localPage(page);
      }
      if (ctrl.signal.aborted) return false;
      if (!data) {
        const res = await fetchFn(readerPageUrl(page, edition), { signal: ctrl.signal });
        if (!res.ok) return false;
        data = (await res.json()) as SeededReaderPage;
      }
      if (!validateReaderPage(data, page).ok) return false;
      const json = JSON.stringify(trimSeededReaderPage(data));
      await cache.put(
        readerPageUrl(page, edition),
        new Response(json, { headers: { 'Content-Type': 'application/json' } }),
      );
      const size = new TextEncoder().encode(json).length;
      if (!stored.has(page)) bytes += size;
      stored.set(page, size);
      report(page);
      return true;
    } catch (err) {
      if (err instanceof Error && (err.name === 'QuotaExceededError' || /quota/i.test(err.message))) {
        throw err;
      }
      return false;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  };

  const runPass = async (pages: number[]): Promise<number[]> => {
    const failures: number[] = [];
    let next = 0;
    const worker = async () => {
      while (next < pages.length) {
        if (opts.signal?.aborted || (opts.shouldContinue && !opts.shouldContinue())) return;
        const page = pages[next++];
        if (!(await fetchOne(page))) failures.push(page);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(opts.concurrency ?? 4, Math.max(1, pages.length)) }, worker),
    );
    return failures;
  };

  const missing: number[] = [];
  for (let page = 1; page <= totalPages; page++) {
    if (!stored.has(page)) missing.push(page);
  }
  let failures = await runPass(missing);
  if (failures.length > 0 && !opts.signal?.aborted) {
    failures = await runPass(failures);
  }
  return { done: stored.size, total: totalPages, bytes, failures };
}
