// app/hifz/lib/reader-page-cache.ts — offline cache for reader pages
// (v1.15; v1.16 offline construction). Previously read mushaf pages
// open with no network: every successful reader-page response is
// stored in its own Cache API store (`ili-reader-pages-v1`),
// network-first so a server-side data correction is picked up when
// online. Cached copies are trimmed to the fields the mushaf render
// actually uses (word translation/transliteration/audio payloads
// dropped) to keep the offline store small.
//
// v1.16: when an edition page was never read but the Madani 1405
// pages supplying it are cached, the page is CONSTRUCTED offline
// from the bundled layout map (lib/mushaf-layout-client, lazily
// loaded) — downloaded/read editions stay fully readable offline,
// and edition switches land on the equivalent ayah without network.

import {localPage, localReaderAvailable} from './local-reader';
import type { ReaderPageData } from './reader-page';
import type { MushafEditionId } from './mushaf-edition';
import { getSurahById } from '../surahs';
import { validateReaderPage } from './reader-page-integrity';

export const READER_PAGE_CACHE = 'ili-reader-pages-v1';

export function readerPageUrl(page: number, edition: MushafEditionId): string {
  return `/api/quran/reader-page/${page}?edition=${edition}`;
}

/** Drop payload fields the mushaf render never reads, so the offline
 *  store holds the page, not the API's full word objects. Pure. */
export function trimReaderPageData(data: ReaderPageData): ReaderPageData {
  return {
    page: data.page,
    meta: data.meta,
    tajweed: data.tajweed,
    verses: data.verses.map((v) => ({
      verse_key: v.verse_key,
      text_uthmani: v.text_uthmani,
      readerReference:v.readerReference, readerFirstToken:v.readerFirstToken,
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
  edition: MushafEditionId,
): Promise<ReaderPageData | null> {
  try {
    const hit = await cache.match(readerPageUrl(page, edition));
    if (hit) {
      const data = (await hit.json()) as ReaderPageData;
      // v1.24 gated integrity: legacy entries (continued ayahs,
      // trimmed verse text) stay valid offline; only structurally
      // broken entries (duplicates, empty words, wrong page) are
      // refused, so a corrupt entry can never render wrong words.
      return validateReaderPage(data, page).ok ? data : null;
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** Construct an edition page offline from cached Madani 1405 pages +
 *  the bundled layout map. Null when any supplying page is missing. */
async function constructOfflinePage(
  cache: Cache | null,
  page: number,
  edition: MushafEditionId,
): Promise<ReaderPageData | null> {
  if (edition === 'madani-1405') return null;
  try {
    const { loadEditionLayout, regroupEditionPageClient } = await import(
      './mushaf-layout-client'
    );
    const layout = await loadEditionLayout(edition);
    if (!layout) return null;
    const v1Pages = layout.v1Pages[String(page)] ?? [page];
    const supplied: ReaderPageData['verses'][] = [];
    let tajweed: ReaderPageData['tajweed'] = {};
    const inputs = await Promise.all(v1Pages.map(vp =>
      cache ? cachedPage(cache, vp, 'madani-1405') : localPage(vp)));
    for (const hit of inputs) {
      if (!hit) return null;
      supplied.push(hit.verses);
      // Each compact page includes only its own ayahs. A surah often
      // spans both inputs, so merging solely by surah loses colours.
      for (const [id,s] of Object.entries(hit.tajweed ?? {})) {
        const old = tajweed[Number(id)];
        tajweed[Number(id)] = old ? {...s, ayahs:{...old.ayahs,...s.ayahs}} : s;
      }
    }
    const verses = regroupEditionPageClient(layout, page, supplied);
    if (verses.length === 0) return null;
    if (!validateReaderPage({ page, verses }, page).ok) return null;
    const first = verses[0];
    const firstSurahId = Number(first.verse_key.split(':')[0]) || 1;
    return {
      page,
      verses,
      tajweed,
      meta: {
        surahId: firstSurahId,
        surahName: getSurahById(firstSurahId)?.name ?? 'Al-Fatihah',
        juz: first.juz_number ?? 1,
        hizb: first.hizb_number ?? 1,
      },
    };
  } catch {
    return null;
  }
}

/** Fetch one reader page, caching it for offline re-reading. Throws
 *  only when the network fails AND no cached/constructible copy
 *  exists. Concurrent requests for the same page+edition coalesce
 *  into one fetch (v1.24 smoothness: prefetch + swipe + restore can
 *  ask for the same page in the same tick). */
const local147 = new Map<string, ReaderPageData>();
const inFlight = new Map<string, Promise<ReaderPageData>>();
/** fetch with a hard timeout: a hung connection must never wedge
 *  the reader's one-at-a-time range extension forever (the
 *  in-flight coalescing map would otherwise hand every later
 *  caller the same never-settling promise). */
async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function fetchReaderPageCached(
  page: number,
  edition: MushafEditionId,
): Promise<ReaderPageData> {
  const url = readerPageUrl(page, edition);
  const pending = inFlight.get(url);
  if (pending) return pending;
  const request = fetchReaderPageUncoalesced(page, edition, url).finally(() => {
    if (inFlight.get(url) === request) inFlight.delete(url);
  });
  inFlight.set(url, request);
  return request;
}

async function fetchReaderPageUncoalesced(
  page: number,
  edition: MushafEditionId,
  url: string,
): Promise<ReaderPageData> {
  if (localReaderAvailable()) {
    if(local147.has(url))return local147.get(url)!;
    const local = edition === 'madani-1405'
      ? await localPage(page) : await constructOfflinePage(null,page,edition);
    if (local) {local147.set(url,local);if(local147.size>4)local147.delete(local147.keys().next().value!);return local;}
  }
  const cache = await openPageCache();
  /* Pre-V6 loading restored 2026-12-26: network-first, cached
   * copy only as offline/failure fallback. The V6 cache-first +
   * background-revalidate change is removed; only a bounded
   * timeout + one retry remain so a hung connection cannot wedge
   * page loading forever. */
  try {
    /* Bounded wait + one retry (2026-12-26): a hung or dropped
     * connection previously left this promise unsettled forever,
     * wedging the reader's one-at-a-time extension — pages simply
     * stopped loading in both directions until reload. */
    let res: Response;
    try {
      res = await fetchWithTimeout(url, 12000);
      if (res.status >= 500) throw new Error(`reader page ${page}: ${res.status}`);
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 500));
      res = await fetchWithTimeout(url, 12000).catch(() => {
        throw firstErr;
      });
    }
    if (!res.ok) throw new Error(`reader page ${page}: ${res.status}`);
    const data = (await res.json()) as ReaderPageData;
    // v1.24 gated integrity: a structurally invalid payload is
    // never cached; a valid cached copy is preferred over it.
    // A valid payload is cached and returned as before. No layout
    // load blocks this path and no timeout rejects slow networks.
    if (!validateReaderPage(data, page).ok) {
      // v1.25: an invalid fetched page is NEVER rendered (wrong
      // words under a page number). Fall back to a valid cached
      // copy, then an offline-constructed page, then fail so the
      // caller's retry/fallback runs instead.
      if (cache) {
        const hit = await cachedPage(cache, page, edition);
        if (hit) return hit;
        const constructed = await constructOfflinePage(cache, page, edition);
        if (constructed) return constructed;
      }
      throw new Error(`reader page ${page}: invalid payload`);
    }
    if (cache) {
      try {
        await cache.put(
          url,
          new Response(JSON.stringify(trimReaderPageData(data)), {
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      } catch {
        /* quota/serialisation failure — page still renders */
      }
    }
    return data;
  } catch (err) {
    if (cache) {
      const hit = await cachedPage(cache, page, edition);
      if (hit) return hit;
      const constructed = await constructOfflinePage(cache, page, edition);
      if (constructed) return constructed;
    }
    throw err;
  }
}

