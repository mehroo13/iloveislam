import { t as translate } from './i18n';
// app/hifz/lib/qpc-glyphs.ts — printed-page data (QPC code_v2
// glyph codes) for the Madani 1421 (V2) / 1441 (V4) page fonts.
//
// v1.18 ROOT-CAUSE FIXES (diagnosis 2026-12-15):
//  1. The v1.17 validator assumed every page starts exactly at
//     U+FC41 with no spaces and rejected ~22% of all pages on any
//     network. Real API data (verified live via the proxy,
//     pp.100/144/145/565/585/586):
//       - internal spaces inside a code (p100 4:135:1 =
//         FC41 0020 FC42) — strip ALL whitespace;
//       - offset starts (p145 first returned word = U+FC4C;
//         line 1 is the tail of 6:131, omitted from by_page/145
//         but present in by_page/144 with page_number=145);
//       - spill words whose codes belong to a NEIGHBOURING page's
//         font (p585 includes 80:41-42 with page_number=586 and
//         codes resetting to U+FC41; p565 includes 68:16 with
//         page_number=564). Spill codes must NEVER render in the
//         current page font — they are partitioned out by the
//         word's page_number and merged into their own page's map
//         from the neighbouring response.
//     So a page's map is built from the prev/current/next
//     by_page responses, keeping only words whose page_number is
//     this page, then validated: whitespace-stripped, consecutive
//     +1 steps, first code >= U+FC41, all in the PUA range.
//  2. Fetches go through the iloveislam.life proxy (same base as
//     the rest of the app) — direct api.quran.com fails on some
//     user networks, which is why the proxy exists. The proxy
//     already whitelists verses/by_page and forwards the query
//     (verified 200, 2026-12-15; no website change needed).
//  3. Typed failure reasons (network/http/parse/validation/
//     offline/metered/quota) + fetch timeout, instead of null.
//  4. Cache durability aligned with fonts: expired entries
//     refresh when online but are never hidden while offline
//     (see licence note in mushaf-packs data-cache section).

import {
  MUSHAF_ID_BY_EDITION,
  deleteCachedData,
  fetchWithTimeout,
  getCachedDataEntry,
  glyphDataVersionFor,
  isQuotaError,
  listCachedDataKeys,
  acquirePackFetchSlot,
  putCachedData,
  safeSha256Hex,
  type GlyphEdition,
} from './mushaf-packs';
import {
  decideDownload,
  getNetworkStatus,
  readDownloadOver,
} from './download-network';

export { MUSHAF_ID_BY_EDITION };

/** verse_key:position -> code_v2 glyph string (end markers too,
 *  keyed by their position = words+1). Own-page words only. */
export type GlyphMap = Record<string, string>;

export type GlyphFailureReason =
  | 'network'
  | 'network-timeout'
  | 'http'
  | 'parse'
  | 'validation'
  | 'offline'
  | 'metered'
  | 'unknown-connection'
  | 'data-saver'
  | 'quota'
  | 'config';

export type GlyphResult =
  | { ok: true; map: GlyphMap; source: 'cache' | 'network' | 'stale-cache'; bytes: number }
  | { ok: false; reason: GlyphFailureReason; error: string; httpStatus?: number };

interface StoredGlyphMap {
  edition: GlyphEdition;
  mushafId: number;
  page: number;
  glyphVersion: string;
  checksum: string;
  map: GlyphMap;
}

/** One raw word entry from a by_page response. */
export interface GlyphWordEntry {
  key: string;
  code: string;
  pageNumber: number | null;
  lineNumber: number | null;
}

const inflight = new Map<string, Promise<GlyphResult>>();

/** Strip ALL whitespace from a code (internal spaces are real:
 *  p100 4:135:1). Pure. */
export function normalizeGlyphCode(code: string): string {
  return code.replace(/\s+/g, '');
}

/**
 * Validate a page's own glyph sequence in reading order:
 * whitespace-stripped codes, consecutive +1 steps, first code at
 * or above U+FC41 (offset starts are real — the omitted head of
 * the page carries the lower codes), every code in the Arabic
 * Presentation Forms-A block (U+FC41…). A mid-sequence reset/gap is invalid here because
 * spill words are partitioned out BEFORE validation; a reset
 * inside the own-page set means corrupt/foreign data. Pure.
 */
export function glyphsAreSequential(codesInOrder: string[]): boolean {
  let expect: number | null = null;
  for (const raw of codesInOrder) {
    const code = normalizeGlyphCode(raw);
    if (!code) return false;
    for (const ch of code) {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp < 0xfc41 || cp > 0xfeff) return false; // Arabic Presentation Forms-A block
      if (expect !== null && cp !== expect) return false;
      expect = cp + 1;
    }
  }
  return expect !== null;
}

/** Edition-aware cache key: edition + Mushaf ID + data version +
 *  page. No cross-edition sharing. Pure; unit-tested. */
export function glyphCacheKey(edition: GlyphEdition, page: number): string {
  return `qpc-glyphs/${edition}/mushaf-${MUSHAF_ID_BY_EDITION[edition]}/${glyphDataVersionFor(edition)}/p${page}.json`;
}

/** Proxy URL naming the edition's Mushaf ID explicitly. The
 *  page_number word field is what makes spill partitioning
 *  possible; line_number is kept for diagnostics. */
export function glyphApiUrl(edition: GlyphEdition, page: number): string {
  return (
    `https://www.iloveislam.life/api/quran/verses/by_page/${page}` +
    `?mushaf=${MUSHAF_ID_BY_EDITION[edition]}` +
    `&words=true&word_fields=code_v2,position,char_type_name,line_number,page_number&per_page=all`
  );
}

/**
 * Parse one by_page payload into word entries. Returns a typed
 * failure instead of throwing/null. Pure; unit-tested with real
 * recorded fixtures.
 */
export function parseGlyphPayload(
  json: unknown,
): { ok: true; entries: GlyphWordEntry[] } | { ok: false; reason: 'parse' | 'validation'; error: string } {
  const verses = (json as { verses?: unknown })?.verses;
  if (!Array.isArray(verses) || verses.length === 0) {
    return { ok: false, reason: 'parse', error: translate('pack.err.noVerses') };
  }
  const entries: GlyphWordEntry[] = [];
  const seen = new Set<string>();
  for (const v of verses as {
    verse_key?: string;
    words?: {
      position?: number;
      code_v2?: string;
      line_number?: number;
      page_number?: number;
    }[];
  }[]) {
    if (!v || typeof v.verse_key !== 'string' || !Array.isArray(v.words)) {
      return { ok: false, reason: 'parse', error: translate('pack.err.malformed') };
    }
    for (const w of v.words) {
      const code = normalizeGlyphCode(w.code_v2 ?? '');
      if (!code || typeof w.position !== 'number') {
        return { ok: false, reason: 'validation', error: translate('pack.err.dataIncomplete') };
      }
      const key = `${v.verse_key}:${w.position}`;
      if (seen.has(key)) {
        return { ok: false, reason: 'validation', error: translate('pack.err.duplicateWord') };
      }
      seen.add(key);
      entries.push({
        key,
        code,
        pageNumber: typeof w.page_number === 'number' ? w.page_number : null,
        lineNumber: typeof w.line_number === 'number' ? w.line_number : null,
      });
    }
  }
  if (entries.length === 0) {
    return { ok: false, reason: 'validation', error: translate('pack.err.dataEmpty') };
  }
  return { ok: true, entries };
}

/**
 * Build one page's glyph map from the entries of the prev /
 * current / next by_page responses: keep only words whose
 * page_number is this page (spill codes belong to the neighbour
 * page's font and are excluded explicitly), order by verse +
 * position, validate the sequence. Entries without page_number
 * (older payloads) are accepted only from the current response
 * and only if the whole sequence validates — never guessed.
 * Pure; unit-tested.
 */
export function buildGlyphMap(
  page: number,
  responses: { responsePage: number; entries: GlyphWordEntry[] }[],
): { ok: true; map: GlyphMap; spillKeys: string[] } | { ok: false; reason: 'validation'; error: string } {
  const own = new Map<string, GlyphWordEntry>();
  const spillKeys: string[] = [];
  for (const { responsePage, entries } of responses) {
    for (const e of entries) {
      const belongs =
        e.pageNumber !== null ? e.pageNumber === page : responsePage === page;
      if (!belongs) {
        if (responsePage === page) spillKeys.push(e.key);
        continue;
      }
      const prev = own.get(e.key);
      if (prev && prev.code !== e.code) {
        return {
          ok: false,
          reason: 'validation',
          error: translate('pack.err.dataDisagreed'),
        };
      }
      own.set(e.key, e);
    }
  }
  const ordered = [...own.values()].sort((a, b) => {
    const [as, aa, ap] = a.key.split(':').map(Number);
    const [bs, ba, bp] = b.key.split(':').map(Number);
    return as - bs || aa - ba || ap - bp;
  });
  if (ordered.length === 0) {
    return { ok: false, reason: 'validation', error: translate('pack.err.noPageData') };
  }
  if (!glyphsAreSequential(ordered.map((e) => e.code))) {
    return {
      ok: false,
      reason: 'validation',
      error: translate('pack.err.dataMismatch'),
    };
  }
  const map: GlyphMap = {};
  for (const e of ordered) map[e.key] = e.code;
  return { ok: true, map, spillKeys };
}

async function checksumOfMap(map: GlyphMap): Promise<string> {
  const canonical = Object.keys(map)
    .sort()
    .map((k) => `${k}=${map[k]}`)
    .join('\n');
  // Non-fatal: '' when SubtleCrypto is unavailable.
  return safeSha256Hex(new TextEncoder().encode(canonical).buffer as ArrayBuffer);
}

function orderedCodes(map: GlyphMap): string[] {
  return Object.entries(map)
    .sort(([a], [b]) => {
      const [as, aa, ap] = a.split(':').map(Number);
      const [bs, ba, bp] = b.split(':').map(Number);
      return as - bs || aa - ba || ap - bp;
    })
    .map(([, v]) => v);
}

async function readCachedGlyphMap(
  edition: GlyphEdition,
  page: number,
): Promise<{ map: GlyphMap; expired: boolean } | null> {
  const key = glyphCacheKey(edition, page);
  const entry = await getCachedDataEntry<StoredGlyphMap>(key);
  if (!entry) return null;
  const stored = entry.data;
  const validShape =
    stored &&
    stored.edition === edition &&
    stored.mushafId === MUSHAF_ID_BY_EDITION[edition] &&
    stored.page === page &&
    stored.glyphVersion === glyphDataVersionFor(edition) &&
    stored.map &&
    typeof stored.map === 'object';
  if (!validShape) {
    await deleteCachedData(key);
    return null;
  }
  // Checksum + sequence re-verified on every read: a corrupted or
  // hand-edited cache entry is evicted and re-fetched, never used.
  // A cached FAILURE is never stored, so it can never read back
  // as valid.
  const checksum = await checksumOfMap(stored.map);
  if (
    (stored.checksum && checksum && checksum !== stored.checksum) ||
    !glyphsAreSequential(orderedCodes(stored.map))
  ) {
    await deleteCachedData(key);
    return null;
  }
  return { map: stored.map, expired: entry.expired };
}

/** Pages whose glyph data is cached (pack status / resume). */
export async function cachedGlyphPages(edition: GlyphEdition): Promise<Set<number>> {
  const prefix = `qpc-glyphs/${edition}/mushaf-${MUSHAF_ID_BY_EDITION[edition]}/${glyphDataVersionFor(edition)}/p`;
  const out = new Set<number>();
  for (const key of await listCachedDataKeys(prefix)) {
    const m = key.match(/\/p(\d+)\.json$/);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 604) out.add(n);
    }
  }
  return out;
}

export interface GlyphFetchOptions {
  /** Explicit user tap ("Download this page" / Retry) — allows a
   *  metered download for this page only. */
  userConfirmedMetered?: boolean;
  /** Background prefetch: never prompts, unmetered only. */
  prefetch?: boolean;
  signal?: AbortSignal;
}

async function fetchGlyphPageDetailed(
  edition: GlyphEdition,
  page: number,
  opts: GlyphFetchOptions,
): Promise<GlyphResult> {
  let cached: { map: GlyphMap; expired: boolean } | null = null;
  try {
    cached = await readCachedGlyphMap(edition, page);
  } catch {
    cached = null; // cache read failure must not strand the reader
  }
  // Reopening an installed page needs no network (P1 satisfied
  // from cache). Expired entries refresh below when allowed.
  if (cached && !cached.expired) {
    return { ok: true, map: cached.map, source: 'cache', bytes: 0 };
  }
  const decision = decideDownload({
    pref: readDownloadOver(),
    status: await getNetworkStatus(),
    kind: opts.prefetch ? 'prefetch' : 'page',
    userConfirmedMetered: opts.userConfirmedMetered,
  });
  if (!decision.allowed) {
    if (cached) {
      // Offline / waiting-for-Wi-Fi with an expired copy: use it
      // rather than orphaning the downloaded pack.
      return { ok: true, map: cached.map, source: 'stale-cache', bytes: 0 };
    }
    const reason = (decision.reason ?? 'metered') as GlyphFailureReason;
    return {
      ok: false,
      reason,
      error:
        reason === 'offline'
          ? translate('pack.err.offlinePage')
          : translate('pack.err.waitingWifi'),
    };
  }
  // Prev/current/next in parallel: head-spill codes live in the
  // previous response, tail-spill is partitioned out by
  // page_number. Neighbour failures only matter if the merge
  // then fails validation.
  const pages = [page - 1, page, page + 1].filter((p) => p >= 1 && p <= 604);
  type PageResult =
    | { responsePage: number; entries: GlyphWordEntry[]; bytes: number }
    | {
        responsePage: number;
        failure: { reason: GlyphFailureReason; status: number };
      };
  const results: PageResult[] = await Promise.all(
    pages.map(async (p): Promise<PageResult> => {
      try {
        const res = await fetchWithTimeout(glyphApiUrl(edition, p), 15000, opts.signal);
        if (!res.ok) {
          return { responsePage: p, failure: { reason: 'http' as const, status: res.status } };
        }
        const text = await res.text();
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          return { responsePage: p, failure: { reason: 'parse' as const, status: 0 } };
        }
        const parsed = parseGlyphPayload(json);
        if (!parsed.ok) {
          return {
            responsePage: p,
            failure: {
              reason: (parsed as { reason: 'parse' | 'validation' }).reason,
              status: 0,
            },
          };
        }
        return { responsePage: p, entries: parsed.entries, bytes: text.length };
      } catch (err) {
        const timeout = err instanceof Error && err.name === 'AbortError';
        return {
          responsePage: p,
          failure: { reason: timeout ? ('network-timeout' as const) : ('network' as const), status: 0 },
        };
      }
    }),
  );
  const current = results.find((r) => r.responsePage === page);
  const good = results.filter(
    (r): r is { responsePage: number; entries: GlyphWordEntry[]; bytes: number } =>
      'entries' in r,
  );
  const built = good.length > 0 ? buildGlyphMap(page, good) : null;
  if (!built || !built.ok) {
    if (cached) {
      return { ok: true, map: cached.map, source: 'stale-cache', bytes: 0 };
    }
    const f = current && 'failure' in current ? current.failure : undefined;
    if (f) {
      return {
        ok: false,
        reason: f.reason === 'http' ? 'http' : f.reason,
        httpStatus: f.status || undefined,
        error:
          f.reason === 'http'
            ? `This page could not be downloaded (${f.status}).`
            : f.reason === 'parse'
              ? translate('pack.err.dataUnreadable')
              : translate('pack.err.pageDownload'),
      };
    }
    return {
      ok: false,
      reason: 'validation',
      error:
        built && !built.ok
          ? (built as { error: string }).error
          : translate('pack.err.dataMismatch'),
    };
  }
  const stored: StoredGlyphMap = {
    edition,
    mushafId: MUSHAF_ID_BY_EDITION[edition],
    page,
    glyphVersion: glyphDataVersionFor(edition),
    checksum: await checksumOfMap(built.map),
    map: built.map,
  };
  try {
    await putCachedData(glyphCacheKey(edition, page), stored);
  } catch (err) {
    if (isQuotaError(err)) {
      // Data is in hand for this session; report quota honestly
      // via diagnostics but do not fail the page.
      console.warn('[mushaf] glyph cache quota exceeded', edition, page);
    }
  }
  return {
    ok: true,
    map: built.map,
    source: 'network',
    bytes: good.reduce((a, r) => a + r.bytes, 0),
  };
}

/** Glyph map with typed result (v1.18). Single-flight per
 *  edition+page. */
export function getGlyphMapDetailed(
  edition: GlyphEdition,
  page: number,
  opts: GlyphFetchOptions = {},
): Promise<GlyphResult> {
  const key = `${edition}:${page}:${opts.userConfirmedMetered ? 'confirmed' : ''}`;
  let p = inflight.get(key);
  if (!p) {
    p = fetchGlyphPageDetailed(edition, page, opts).finally(() =>
      inflight.delete(key),
    );
    inflight.set(key, p);
  }
  return p;
}

/** Back-compat boolean-map form. Null = caller renders the
 *  labelled text fallback. Prefer getGlyphMapDetailed. */
export async function getGlyphMap(
  edition: GlyphEdition,
  page: number,
): Promise<GlyphMap | null> {
  const r = await getGlyphMapDetailed(edition, page);
  return r.ok ? r.map : null;
}

/**
 * v1.21 pack-mode chunked glyph fetch: fetch each unique by_page
 * response ONCE for a chunk of pages (+1 boundary page each side
 * for spill), build every page's map with the same buildGlyphMap
 * spill logic as the single-page path, cache per page. The old
 * pack path called the single-page fetch per page, downloading
 * every response 3x (1,810 requests where 604 suffice).
 * Network decision is the caller's (pack coordinator); the pause
 * signal reaches every fetch. Global pack semaphore caps total
 * in-flight fetches across editions.
 */
export async function fetchGlyphChunk(
  edition: GlyphEdition,
  pages: number[],
  opts: { signal?: AbortSignal } = {},
): Promise<{ okPages: number[]; failures: { page: number; reason: string }[] }> {
  const want = [...new Set(pages)].filter((p) => p >= 1 && p <= 604).sort((a, b) => a - b);
  if (want.length === 0) return { okPages: [], failures: [] };
  // Each unique response once: the wanted pages plus one spill
  // boundary each side (a set, so scattered resume pages do not
  // drag in the whole range between them).
  const fetchSet = new Set<number>();
  for (const p of want) {
    for (const q of [p - 1, p, p + 1]) {
      if (q >= 1 && q <= 604) fetchSet.add(q);
    }
  }
  const fetchPages = [...fetchSet].sort((a, b) => a - b);
  type R =
    | { responsePage: number; entries: GlyphWordEntry[] }
    | { responsePage: number; failure: string };
  const results = new Map<number, R>();
  let next = 0;
  const worker = async () => {
    while (next < fetchPages.length) {
      const p = fetchPages[next++];
      if (opts.signal?.aborted) {
        results.set(p, { responsePage: p, failure: 'network' });
        continue;
      }
      let release: (() => void) | null = null;
      try {
        release = await acquirePackFetchSlot(opts.signal);
        const res = await fetchWithTimeout(glyphApiUrl(edition, p), 20000, opts.signal);
        if (!res.ok) {
          results.set(p, { responsePage: p, failure: 'http' });
          continue;
        }
        const text = await res.text();
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          results.set(p, { responsePage: p, failure: 'parse' });
          continue;
        }
        const parsed = parseGlyphPayload(json);
        if (!parsed.ok) {
          results.set(p, { responsePage: p, failure: (parsed as { reason: string }).reason });
          continue;
        }
        results.set(p, { responsePage: p, entries: parsed.entries });
      } catch (err) {
        results.set(p, {
          responsePage: p,
          failure:
            err instanceof Error && err.name === 'AbortError'
              ? 'network-timeout'
              : 'network',
        });
      } finally {
        release?.();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, fetchPages.length) }, worker));
  const okPages: number[] = [];
  const failures: { page: number; reason: string }[] = [];
  for (const page of want) {
    const good = [page - 1, page, page + 1]
      .map((p) => results.get(p))
      .filter((r): r is { responsePage: number; entries: GlyphWordEntry[] } =>
        Boolean(r && 'entries' in r),
      );
    const built = good.length > 0 ? buildGlyphMap(page, good) : null;
    if (!built || !built.ok) {
      const cur = results.get(page);
      failures.push({
        page,
        reason: cur && 'failure' in cur ? cur.failure : 'validation',
      });
      continue;
    }
    const stored: StoredGlyphMap = {
      edition,
      mushafId: MUSHAF_ID_BY_EDITION[edition],
      page,
      glyphVersion: glyphDataVersionFor(edition),
      checksum: await checksumOfMap(built.map),
      map: built.map,
    };
    try {
      await putCachedData(glyphCacheKey(edition, page), stored);
      okPages.push(page);
    } catch (err) {
      failures.push({ page, reason: isQuotaError(err) ? 'quota' : 'config' });
    }
  }
  return { okPages, failures };
}
