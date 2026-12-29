// app/api/quran/[...path]/route.ts — same-origin proxy for Quran.com API v4.
//
// Why this exists: the reader used to fetch verses straight from the user's
// browser to api.quran.com, and that direct connection fails/times out for
// some users (the Juz view failed outright with "Could not load the Quran
// text"). The Quran.com API itself is healthy from a server. So the browser
// now talks only to iloveislam.life, and this route fetches from Quran.com
// server-side with a timeout, one retry, and caching.
//
// Only whitelisted Quran.com v4 paths are proxied — this is not an open proxy.
//
// Resilience (2026-12-28, 47 production timeouts / 32 users): a slow
// api.quran.com used to burn 2 x 12s attempts and fail the reader, and a
// Juz retry restarted every page. Now: shorter per-attempt timeout, three
// attempts with backoff, retry inside each Juz page fetch, in-flight
// request coalescing (many readers, one upstream call), and a last-good
// in-memory cache served stale when upstream still fails — Quran text,
// chapters and tafsir never change, so stale is always correct here.
import { NextResponse } from 'next/server';

const UPSTREAM = 'https://api.quran.com/api/v4';

/* Paths the reader actually uses. Anything else gets a 404.
 *  `search` is NOT here: the old hub / voice search used this proxy
 *  for word search, but Quran.com's search ignores `page` (page 2
 *  repeats page 1) and returns no translations for Arabic queries —
 *  the one search backend is /api/quran/word-search instead, which
 *  fixes both. Retired 2026-11-30. */
const ALLOWED_PATH = /^(?:verses\/(?:by_chapter\/\d+|by_juz\/\d+|by_page\/\d+|by_key\/\d+:\d+)|chapters|tafsirs\/\d+\/by_ayah\/\d+:\d+)$/;

const TIMEOUT_MS = 7000;
const MAX_ATTEMPTS = 3;
const STATIC_REVALIDATE = 86400; // Quran text, chapters, tafsir never change
// max-age (browser) added 2026-12-29 speed audit: s-maxage alone
// left browsers revalidating every Quran text fetch. 3600 matches
// the reader-page route; CDN keeps the day-long s-maxage.
const CACHE_CONTROL = `public, max-age=3600, s-maxage=${STATIC_REVALIDATE}, stale-while-revalidate=${STATIC_REVALIDATE}, stale-if-error=${STATIC_REVALIDATE}`;
const STALE_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=86400, stale-if-error=86400';

/* Last-good responses per warm instance. Bounded; oldest evicted first. */
const lastGood = new Map<string, unknown>();
const LAST_GOOD_MAX = 256;
function remember(key: string, data: unknown) {
  if (lastGood.size >= LAST_GOOD_MAX) {
    const oldest = lastGood.keys().next().value;
    if (oldest !== undefined) lastGood.delete(oldest);
  }
  lastGood.delete(key);
  lastGood.set(key, data);
}

/* Coalesce identical in-flight requests into one upstream call. */
const inFlight = new Map<string, Promise<unknown>>();
function coalesce(key: string, work: () => Promise<unknown>): Promise<unknown> {
  const existing = inFlight.get(key);
  if (existing) return existing;
  const promise = work().finally(() => {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* One upstream JSON fetch with bounded retries: timeout, network error,
   429 and 5xx retry with backoff; other 4xx fail immediately. */
async function fetchUpstreamJson(url: string, revalidate: number): Promise<unknown> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(attempt * 400 + Math.random() * 300);
    try {
      const res = await fetch(url, {
        next: { revalidate },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      });
      if (res.ok) return await res.json();
      lastError = new Error(`Quran.com returned ${res.status}`);
      if (res.status !== 429 && res.status < 500) throw lastError;
    } catch (err) {
      lastError = err;
      // Non-retryable client error thrown above: stop.
      if (err instanceof Error && /^Quran\.com returned 4(?!29)/.test(err.message)) throw err;
    }
  }
  throw lastError ?? new Error('Could not reach Quran.com');
}

/* by_juz needs server-side pagination: Quran.com rejects per_page=all on
   this endpoint with a 404 ("Surah number or slug is invalid"), and the
   default page holds only 10 verses. So fetch every page (per_page=50,
   a few pages per juz) and merge them into one response for the client.
   Each page retries on its own — one slow page no longer restarts all. */
async function fetchJuzMerged(baseUrl: string, revalidate: number): Promise<unknown> {
  const firstData = (await fetchUpstreamJson(`${baseUrl}&page=1`, revalidate)) as {
    verses?: unknown[];
    pagination?: { total_pages?: number; total_records?: number };
  };
  const verses: unknown[] = Array.isArray(firstData?.verses) ? [...firstData.verses] : [];
  const totalPages: number = Number(firstData?.pagination?.total_pages ?? 1);
  const totalRecords: number = Number(firstData?.pagination?.total_records ?? verses.length);

  const remaining: number[] = [];
  for (let p = 2; p <= totalPages; p++) remaining.push(p);
  for (let i = 0; i < remaining.length; i += 6) {
    const batch = remaining.slice(i, i + 6);
    const pages = await Promise.all(
      batch.map((p) => fetchUpstreamJson(`${baseUrl}&page=${p}`, revalidate)),
    );
    for (const page of pages) {
      const v = (page as { verses?: unknown[] })?.verses;
      if (Array.isArray(v)) verses.push(...v);
    }
  }
  return {
    verses,
    pagination: { current_page: 1, per_page: 50, total_pages: totalPages, total_records: totalRecords },
  };
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const joined = path.join('/');
  if (!ALLOWED_PATH.test(joined)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const incoming = new URL(req.url);
  const isJuz = joined.startsWith('verses/by_juz/');
  let upstreamUrl = `${UPSTREAM}/${joined}${incoming.search}`;
  if (isJuz) {
    const q = new URLSearchParams(incoming.searchParams);
    q.delete('per_page');
    q.set('per_page', '50');
    upstreamUrl = `${UPSTREAM}/${joined}?${q.toString()}`;
  }
  const cacheKey = upstreamUrl;

  try {
    const data = await coalesce(cacheKey, () =>
      isJuz
        ? fetchJuzMerged(upstreamUrl, STATIC_REVALIDATE)
        : fetchUpstreamJson(upstreamUrl, STATIC_REVALIDATE),
    );
    remember(cacheKey, data);
    return NextResponse.json(data, { headers: { 'Cache-Control': CACHE_CONTROL } });
  } catch (err) {
    // Upstream still failing after retries: serve the last good copy from
    // this instance if we have one (Quran text never changes), else 502 so
    // the reader shows its "Try again" state instead of hanging.
    const stale = lastGood.get(cacheKey);
    if (stale !== undefined) {
      return NextResponse.json(stale, {
        headers: { 'Cache-Control': STALE_CACHE_CONTROL, 'X-Quran-Proxy': 'stale' },
      });
    }
    console.error('Quran proxy failed:', upstreamUrl, err);
    return NextResponse.json({ error: 'Could not reach Quran.com' }, { status: 502 });
  }
}
