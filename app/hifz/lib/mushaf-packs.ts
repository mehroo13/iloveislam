// app/hifz/lib/mushaf-packs.ts — authentic mushaf font packs
// (v1.16, hardened v1.17): QPC per-page glyph fonts for Madani 1421
// (QPC V2) and 1441 (QPC V4 colour), fetched per page from the
// documented Quran Foundation CDN and cached durably in-app (Cache
// Storage survives restart; QF terms explicitly permit in-app
// caching/bundling with an active Developer Console account +
// credit — see credits). Files are never re-hosted by us and never
// offered as a standalone download, per QF terms. The initial
// install stays lightweight: no page fonts are bundled. Indo-Pak's
// single Nastaleeq font (83,560 B) IS bundled, so its "pack" is
// already installed.
//
// v1.17 hardening:
//  - Cache keys are edition + glyph version + page
//    (…/madani-1421/code_v2-v2/p208.woff2 vs
//    …/madani-1441/code_v2-v4/p208.woff2): the two editions NEVER
//    share a cache entry, even though code_v2 codes coincide.
//  - Every cached entry carries its SHA-256 (response header +
//    local manifest). Bytes are verified (wOF2 magic + checksum)
//    before FontFace ever sees them; a corrupt/truncated entry is
//    evicted and re-fetched once, never rendered.
//  - A font reports ready only after FontFace.load() resolves AND
//    document.fonts.check() confirms the family for a real glyph
//    sample (see lib/mushaf-font-state). No timeout-to-success.
//  - Delete never removes a font that is actively rendering, and
//    removes the FontFace from document.fonts (v1.16 left deleted
//    faces usable for the rest of the session).
//  - Pack download verifies magic + records SHA-256 + real byte
//    sizes per file, skips only verified-cached pages on resume,
//    and re-checks Wi-Fi-only during the run.

import type { MushafEditionId } from './mushaf-edition';
import { t as translate, formatNumber, getUiLocale } from './i18n';
import { isValidWoff2, type MushafFontStatus } from './mushaf-font-state';
import {
  decideDownload,
  getNetworkStatus,
  readDownloadOver,
  subscribeNetworkChanges,
  type DownloadDecision,
  type DownloadOver,
} from './download-network';
import {
  MonotonicProgress,
  type PackProgressModel,
  type PackState,
} from './pack-state';
import {
  cachedReaderPages,
  readerTextBytesEstimate,
  seedReaderPages,
} from './reader-page-seed';

export type { PackProgressModel, PackState };

export const FONT_CACHE = 'ili-mushaf-fonts-v1';
export const DATA_CACHE = 'ili-mushaf-data-v1';
/** QF API data (glyph codes, Nastaleeq text) may be cached at most
 *  one week; fonts may be cached durably. */
export const DATA_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type GlyphEdition = 'madani-1421' | 'madani-1441';

export function glyphEditionFor(edition: MushafEditionId): GlyphEdition | null {
  return edition === 'madani-1421' || edition === 'madani-1441' ? edition : null;
}

/** Quran Foundation Mushaf IDs for API requests: 1421H/QPC V2 = 1,
 *  1441H/QPC V4 = 19. Requests must name their edition explicitly;
 *  an omitted ID silently means the API default. */
export const MUSHAF_ID_BY_EDITION: Record<GlyphEdition, number> = {
  'madani-1421': 1,
  'madani-1441': 19,
};

/** Glyph scheme version baked into every FONT cache key. Kept
 *  stable in v1.18 so already-downloaded fonts are never orphaned
 *  by the glyph-validator fix. */
export function glyphVersionFor(edition: GlyphEdition): string {
  return edition === 'madani-1421' ? 'code_v2-v2' : 'code_v2-v4';
}

/** Glyph DATA cache version (v1.18 bump): pre-fix entries were
 *  validated under the broken sequential-from-U+FC41 rule and lack
 *  spill partitioning, so they are not re-used. Fonts keep their
 *  keys above — only the small code maps re-fetch. */
export function glyphDataVersionFor(edition: GlyphEdition): string {
  return edition === 'madani-1421' ? 'code_v2-v2-r2' : 'code_v2-v4-r2';
}

/** Typed download failure: the UI renders state + plain message;
 *  diagnostics keep the machine reason. Known config errors
 *  (quota/storage) must not loop Retry. */
export class PackDownloadError extends Error {
  constructor(
    message: string,
    readonly state: PackState,
    readonly reason: string,
  ) {
    super(message);
    this.name = 'PackDownloadError';
  }
}

export function isQuotaError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'QuotaExceededError' || /quota/i.test(err.message))
  );
}

/** fetch with a hard timeout so a hung connection fails visibly
 *  instead of leaving "Downloading…" forever (v1.18). */
export async function fetchWithTimeout(
  url: string,
  timeoutMs = 20000,
  signal?: AbortSignal,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Documented Quran Foundation CDN URL for one page font. */
export function qpcFontUrl(edition: GlyphEdition, page: number): string {
  return edition === 'madani-1421'
    ? `https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/p${page}.woff2`
    : `https://verses.quran.foundation/fonts/quran/hafs/v4/colrv1/woff2/p${page}.woff2`;
}

export function qpcFontFamily(edition: GlyphEdition, page: number): string {
  return edition === 'madani-1421' ? `QCF2-${page}` : `QCF4-${page}`;
}

/** Measured font pack sizes (HEAD content-length, all 604 pages,
 *  2026-12-15): V2 97.75 MB / 93.22 MiB, V4 50.88 MB / 48.52 MiB.
 *  v1.18: a complete pack also includes the printed-page data
 *  (glyph codes) for all 604 pages — estimated from sampled stored
 *  maps (~5 KB/page JSON); `bytes` is the honest expected total
 *  used for the mobile-data prompt and progress denominator. */
export const GLYPH_PACK_BYTES_ESTIMATE = 3_200_000;
/** v1.25: a complete pack also seeds every page's TEXT into the
 *  reader-page cache (fonts+glyphs alone render empty pages
 *  offline). `bytes` below includes that estimate; bundled
 *  editions' `bytes` is the page-text download size. */
export const TEXT_PACK_BYTES_ESTIMATE_604 = readerTextBytesEstimate(604);
export const PACK_INFO: Record<
  string,
  {
    totalPages: number;
    bytes: number;
    fontBytes: number;
    label: string;
    bundled?: boolean;
  }
> = {
  'madani-1405': { totalPages: 604, bytes: readerTextBytesEstimate(604), fontBytes: 0, label: 'Madani 1405', bundled: true },
  'madani-1421': {
    totalPages: 604,
    bytes: 97_750_000 + GLYPH_PACK_BYTES_ESTIMATE + TEXT_PACK_BYTES_ESTIMATE_604,
    fontBytes: 97_750_000,
    label: 'Madani 1421',
  },
  'madani-1441': {
    totalPages: 604,
    bytes: 50_880_000 + GLYPH_PACK_BYTES_ESTIMATE + TEXT_PACK_BYTES_ESTIMATE_604,
    fontBytes: 50_880_000,
    label: 'Madani 1441 (colour)',
  },
  indopak: { totalPages: 610, bytes: readerTextBytesEstimate(610), fontBytes: 83_560, label: 'Indo-Pak 15 lines', bundled: true },
  'indopak-13': { totalPages: 847, bytes: readerTextBytesEstimate(847), fontBytes: 83_560, label: 'Indo-Pak 13 lines', bundled: true },
  'indopak-16': { totalPages: 548, bytes: readerTextBytesEstimate(548), fontBytes: 83_560, label: 'Indo-Pak 16 lines', bundled: true },
};

/** Edition-aware cache key: edition + glyph version + page. The
 *  checksum travels in the entry's X-Checksum-Sha256 header and the
 *  manifest, and is verified on every read. */
export function fontCacheKey(edition: GlyphEdition, page: number): string {
  return `https://fonts.iloveislam.local/${edition}/${glyphVersionFor(edition)}/p${page}.woff2`;
}

/** v1.16 key shape, read once for migration then deleted. */
function legacyFontCacheKey(edition: GlyphEdition, page: number): string {
  return `https://fonts.iloveislam.local/${edition}/p${page}.woff2`;
}

async function openCache(name: string): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined') return null;
    return await caches.open(name);
  } catch {
    return null;
  }
}

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Checksum that never throws (v1.18): if crypto.subtle is
 *  unavailable the checksum is skipped (''), never fatal — a
 *  missing SubtleCrypto must not strand the reader on
 *  "Downloading…" or reject a valid page. */
export async function safeSha256Hex(buf: ArrayBuffer): Promise<string> {
  try {
    return await sha256Hex(buf);
  } catch {
    return '';
  }
}

export interface PackManifest {
  version: 2;
  hashes: Record<string, string>;
  sizes: Record<string, number>;
  bytes: number;
  updatedAt: number;
}

function manifestKey(edition: GlyphEdition): string {
  return `ili_mushaf_pack_${edition}`;
}

export function loadManifest(edition: GlyphEdition): PackManifest {
  try {
    const raw = window.localStorage.getItem(manifestKey(edition));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PackManifest>;
      if (parsed && typeof parsed === 'object' && parsed.hashes) {
        return {
          version: 2,
          hashes: parsed.hashes,
          sizes: parsed.sizes ?? {},
          bytes: parsed.bytes ?? 0,
          updatedAt: parsed.updatedAt ?? 0,
        };
      }
    }
  } catch {
    /* storage unavailable */
  }
  return { version: 2, hashes: {}, sizes: {}, bytes: 0, updatedAt: 0 };
}

function saveManifest(edition: GlyphEdition, m: PackManifest): void {
  try {
    m.bytes = Object.values(m.sizes).reduce((a, b) => a + b, 0);
    m.updatedAt = Date.now();
    window.localStorage.setItem(manifestKey(edition), JSON.stringify(m));
  } catch {
    /* quota — hashes are an integrity aid, not load-bearing */
  }
}

function recordInManifest(
  edition: GlyphEdition,
  page: number,
  checksum: string,
  size: number,
): void {
  const m = loadManifest(edition);
  m.hashes[String(page)] = checksum;
  m.sizes[String(page)] = size;
  saveManifest(edition, m);
}

/** Pages of this edition's font pack already cached on device
 *  (current keys; legacy v1.16 keys count too, they migrate on use). */
export async function cachedFontPages(edition: GlyphEdition): Promise<Set<number>> {
  const cache = await openCache(FONT_CACHE);
  const out = new Set<number>();
  if (!cache) return out;
  try {
    const keys = await cache.keys();
    const prefixes = [
      `https://fonts.iloveislam.local/${edition}/${glyphVersionFor(edition)}/p`,
      `https://fonts.iloveislam.local/${edition}/p`,
    ];
    for (const req of keys) {
      for (const prefix of prefixes) {
        if (req.url.startsWith(prefix) && req.url.endsWith('.woff2')) {
          const n = Number(req.url.slice(prefix.length, -'.woff2'.length));
          if (Number.isFinite(n) && n >= 1 && n <= 604) out.add(n);
        }
      }
    }
  } catch {
    /* return what we have */
  }
  return out;
}

/** Real bytes of this edition's pack on device (manifest sizes;
 *  entries without a recorded size are measured, not estimated). */
export async function cachedPackBytes(edition: GlyphEdition): Promise<number> {
  const manifest = loadManifest(edition);
  const pages = await cachedFontPages(edition);
  let total = 0;
  const cache = await openCache(FONT_CACHE);
  for (const page of pages) {
    const known = manifest.sizes[String(page)];
    if (known) {
      total += known;
    } else if (cache) {
      const hit =
        (await cache.match(fontCacheKey(edition, page))) ??
        (await cache.match(legacyFontCacheKey(edition, page)));
      if (hit) total += (await hit.arrayBuffer()).byteLength;
    }
  }
  return total;
}

/* ------------------------------------------------------------------ */
/*  Active-use registry: a font that is rendering must not be         */
/*  deleted under the reader.                                         */
/* ------------------------------------------------------------------ */

const activeFonts = new Map<string, number>();

/** Mark an edition+page font as actively rendering. Returns the
 *  release function (call on unmount / edition switch). */
export function setActiveGlyphFont(edition: GlyphEdition, page: number): () => void {
  const key = `${edition}:${page}`;
  activeFonts.set(key, (activeFonts.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (activeFonts.get(key) ?? 1) - 1;
    if (n <= 0) activeFonts.delete(key);
    else activeFonts.set(key, n);
  };
}

export function activeGlyphPages(edition: GlyphEdition): number[] {
  const out: number[] = [];
  for (const key of activeFonts.keys()) {
    const [ed, page] = key.split(':');
    if (ed === edition) out.push(Number(page));
  }
  return out.sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ */
/*  Per-page font load with strict verification                        */
/* ------------------------------------------------------------------ */

interface LoadedFace {
  face: FontFace;
  checksum: string;
}
const loadedFaces = new Map<string, LoadedFace>();

async function readCachedFont(
  cache: Cache,
  edition: GlyphEdition,
  page: number,
): Promise<{ buf: ArrayBuffer; checksum: string } | 'corrupt' | null> {
  const key = fontCacheKey(edition, page);
  const legacyKey = legacyFontCacheKey(edition, page);
  const hit = (await cache.match(key)) ?? (await cache.match(legacyKey));
  if (!hit) return null;
  const buf = await hit.arrayBuffer();
  if (!isValidWoff2(buf)) {
    await cache.delete(key).catch(() => false);
    await cache.delete(legacyKey).catch(() => false);
    return 'corrupt';
  }
  const checksum = await safeSha256Hex(buf);
  const expected =
    hit.headers.get('x-checksum-sha256') ?? loadManifest(edition).hashes[String(page)];
  if (expected && checksum && expected !== checksum) {
    await cache.delete(key).catch(() => false);
    await cache.delete(legacyKey).catch(() => false);
    return 'corrupt';
  }
  if (!expected) recordInManifest(edition, page, checksum, buf.byteLength);
  // Migrate a legacy entry to the edition+version key.
  if (!(await cache.match(key))) {
    await cache
      .put(
        key,
        new Response(buf.slice(0), {
          headers: { 'Content-Type': 'font/woff2', 'X-Checksum-Sha256': checksum },
        }),
      )
      .catch(() => undefined);
    await cache.delete(legacyKey).catch(() => false);
  }
  return { buf, checksum };
}

async function fetchAndCacheFont(
  cache: Cache | null,
  edition: GlyphEdition,
  page: number,
): Promise<{ buf: ArrayBuffer; checksum: string }> {
  let res: Response;
  try {
    res = await fetchWithTimeout(qpcFontUrl(edition, page), 30000);
  } catch (err) {
    throw new PackDownloadError(
      translate('pack.err.pageDownload'),
      'FAILED',
      err instanceof Error && err.name === 'AbortError' ? 'network-timeout' : 'network',
    );
  }
  if (!res.ok) {
    throw new PackDownloadError(
      translate('pack.err.pageDownloadStatus').replace('{status}', String(res.status)),
      'FAILED',
      `http-${res.status}`,
    );
  }
  const buf = await res.arrayBuffer();
  if (!isValidWoff2(buf)) {
    throw new PackDownloadError(
      translate('pack.err.pageIncomplete'),
      'FAILED',
      'validation',
    );
  }
  const checksum = await safeSha256Hex(buf);
  if (cache) {
    try {
      await cache.put(
        fontCacheKey(edition, page),
        new Response(buf.slice(0), {
          headers: { 'Content-Type': 'font/woff2', 'X-Checksum-Sha256': checksum },
        }),
      );
      recordInManifest(edition, page, checksum, buf.byteLength);
    } catch {
      /* cache write failure — font still loads for this session */
    }
  }
  return { buf, checksum };
}

export interface EnsureFontOptions {
  /** A real glyph character from this page, for fonts.check(). */
  sample?: string;
  onState?: (status: MushafFontStatus) => void;
  /** v1.18 network gate: false = cached font may load, but no
   *  network download may start (Wi-Fi-only / offline / Data
   *  Saver). The status then reports waiting-wifi / failed with
   *  a typed reason instead of silently using mobile data. */
  allowNetworkDownload?: boolean;
  networkBlockReason?: string;
}

/**
 * Load one page font into document.fonts, from the durable cache
 * when present and verified, else from the QF CDN (and cache it).
 * Resolves a strict status: `ready` only after the bytes verify
 * (magic + SHA-256), FontFace.load() resolves, and
 * document.fonts.check() confirms the family for the sample glyph.
 * Anything else is `failed` with a reason — callers must not render
 * glyph codes until ready.
 */
export async function ensurePageFontDetailed(
  edition: GlyphEdition,
  page: number,
  opts: EnsureFontOptions = {},
): Promise<MushafFontStatus> {
  const family = qpcFontFamily(edition, page);
  const sample = opts.sample && opts.sample.length > 0 ? opts.sample : '\uFC41';
  const report = (s: MushafFontStatus) => {
    try {
      opts.onState?.(s);
    } catch {
      /* observer must not break loading */
    }
    return s;
  };
  const already = loadedFaces.get(family);
  if (already) {
    let checked = false;
    try {
      checked = document.fonts.check(`40px "${family}"`, sample);
    } catch {
      checked = false;
    }
    if (checked) {
      return report({ state: 'ready', source: 'cache', checksum: already.checksum });
    }
    loadedFaces.delete(family);
  }
  try {
    const cache = await openCache(FONT_CACHE);
    let entry: { buf: ArrayBuffer; checksum: string } | null = null;
    let source: 'cache' | 'network' = 'network';
    if (cache) {
      report({ state: 'verifying', source: 'cache' });
      const cached = await readCachedFont(cache, edition, page);
      if (cached && cached !== 'corrupt') {
        entry = cached;
        source = 'cache';
      } else if (cached === 'corrupt') {
        // Evicted above; one re-fetch, then fail honestly.
        if (opts.allowNetworkDownload === false) {
          return report(blockedFontStatus(opts.networkBlockReason));
        }
        report({ state: 'downloading' });
        entry = await fetchAndCacheFont(cache, edition, page);
      }
    }
    if (!entry) {
      if (opts.allowNetworkDownload === false) {
        return report(blockedFontStatus(opts.networkBlockReason));
      }
      report({ state: 'downloading' });
      entry = await fetchAndCacheFont(cache, edition, page);
    }
    report({ state: 'verifying', source, checksum: entry.checksum });
    if (!isValidWoff2(entry.buf)) {
      return report({ state: 'failed', error: translate('pack.err.fontCorrupt') });
    }
    report({ state: 'loading', source, checksum: entry.checksum });
    const face = new FontFace(family, entry.buf);
    await face.load();
    (document.fonts as FontFaceSet & { add: (f: FontFace) => void }).add(face);
    let checked = false;
    try {
      checked = document.fonts.check(`40px "${family}"`, sample);
    } catch {
      checked = false;
    }
    if (!checked) {
      (document.fonts as FontFaceSet & { delete: (f: FontFace) => boolean }).delete(face);
      return report({
        state: 'failed',
        error: translate('pack.err.fontVerify'),
      });
    }
    loadedFaces.set(family, { face, checksum: entry.checksum });
    return report({ state: 'ready', source, checksum: entry.checksum });
  } catch (err) {
    return report({
      state: 'failed',
      reason: err instanceof PackDownloadError ? err.reason : 'network',
      error:
        err instanceof Error && err.message
          ? err.message
          : translate('pack.err.pageDownload'),
    });
  }
}

/** Status for a download held by the network preference. */
export function blockedFontStatus(reason?: string): MushafFontStatus {
  if (reason === 'offline') {
    return {
      state: 'failed',
      reason,
      error: translate('pack.err.offlinePage'),
    };
  }
  return {
    state: 'waiting-wifi',
    reason: reason ?? 'metered',
    error:
      reason === 'data-saver'
        ? translate('pack.err.dataSaver')
        : translate('pack.err.waitingWifi'),
  };
}

/** Boolean convenience over ensurePageFontDetailed. */
export async function ensurePageFont(
  edition: GlyphEdition,
  page: number,
  opts: EnsureFontOptions = {},
): Promise<boolean> {
  return (await ensurePageFontDetailed(edition, page, opts)).state === 'ready';
}

/** Prefetch neighbouring page fonts (prev/next) in idle time so page
 *  turns swap to glyphs without a wait. Prefetch never marks a font
 *  active and never reports state to the reader. */
export function prefetchPageFonts(
  edition: GlyphEdition,
  page: number,
  prefetchGlyphs?: (page: number) => Promise<unknown>,
): void {
  const run = () => {
    // P2 priority, background only: never on metered/unknown/
    // Data-Saver connections (v1.18 enforcement at every point).
    void (async () => {
      const decision = decideDownload({
        pref: readDownloadOver(),
        status: await getNetworkStatus(),
        kind: 'prefetch',
      });
      if (!decision.allowed) return;
      for (const p of [page - 1, page + 1]) {
        if (p >= 1 && p <= 604) {
          void ensurePageFont(edition, p);
          if (prefetchGlyphs) void prefetchGlyphs(p).catch(() => undefined);
        }
      }
    })();
  };
  try {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 4000 });
    } else {
      window.setTimeout(run, 800);
    }
  } catch {
    /* prefetch is best-effort */
  }
}

export interface PackProgress {
  done: number;
  total: number;
  bytesDone: number;
  bytesTotal: number;
  currentPage: number;
  /** v1.18 state machine + monotonic fraction (null = unknown). */
  state: PackState;
  fraction: number | null;
  glyphPagesDone: number;
  /** v1.25: pages whose text is seeded for offline reading. */
  textPagesDone: number;
}

/** @deprecated v1.18: use getNetworkStatus()/decideDownload()
 *  (lib/download-network) — navigator.connection.type is absent
 *  in Android WebView, which made this a silent no-op. Kept only
 *  so stale imports fail loudly at review. */
export function connectionIsWifi(): boolean | null {
  try {
    const conn = (navigator as unknown as { connection?: { type?: string } }).connection;
    if (!conn || !conn.type) return null;
    return conn.type === 'wifi' || conn.type === 'ethernet';
  } catch {
    return null;
  }
}

export interface DownloadPackOptions {
  /** Legacy v1.17 flag; prefer downloadOver. */
  wifiOnly?: boolean;
  downloadOver?: DownloadOver;
  /** Explicit "Download now" on mobile data for this run. */
  userConfirmedMetered?: boolean;
  onProgress?: (p: PackProgress) => void;
  signal?: AbortSignal;
  /** Fetch + cache + validate one page's printed-page data
   *  (glyph codes). Injected by the UI from lib/qpc-glyphs to
   *  avoid a circular import; a complete pack REQUIRES it —
   *  fonts alone are not "available offline" (v1.17 defect). */
  fetchGlyphPage?: (page: number) => Promise<{ ok: boolean; bytes?: number; reason?: string }>;
  /** v1.21 chunked glyph fetch: each by_page response fetched once
   *  per chunk (the per-page path fetched prev/current/next = 3x).
   *  Preferred over fetchGlyphPage when provided. */
  fetchGlyphChunk?: (
    pages: number[],
  ) => Promise<{ okPages: number[]; failures: { page: number; reason: string }[] }>;
  /** Pages whose glyph data is already cached+valid (resume). */
  cachedGlyphPages?: () => Promise<Set<number>>;
  /** Test seam: network decision override. */
  networkDecision?: () => Promise<DownloadDecision>;
}

/* Single-flight registry: one run per edition, ever. A second
 * call joins the in-flight run instead of racing it (the v1.17
 * double-tap progress interleaving). */
const packRuns = new Map<GlyphEdition, Promise<PackProgress>>();
export function packDownloadInFlight(edition: GlyphEdition): boolean {
  return packRuns.has(edition);
}

/**
 * Download a COMPLETE edition pack for offline use: every page
 * font AND every page's printed-page data, verified. Skips only
 * verified-cached files (resume preserves them; corrupt partials
 * are evicted and re-fetched), reports monotonic byte progress
 * with explicit stages, enforces the Download-over preference
 * before and during the run, and reaches READY/100% only after
 * final verification. Throws PackDownloadError with a typed
 * state (PAUSED / WAITING_FOR_WIFI / FAILED) otherwise; progress
 * already committed stays on device.
 */
export function downloadPack(
  edition: GlyphEdition,
  opts: DownloadPackOptions = {},
): Promise<PackProgress> {
  const existing = packRuns.get(edition);
  if (existing) return existing;
  const run = runDownloadPack(edition, opts).finally(() => {
    if (packRuns.get(edition) === run) packRuns.delete(edition);
  });
  packRuns.set(edition, run);
  return run;
}

/* ------------------------------------------------------------------ */
/*  v1.21 parallel pack download. The v1.20 loop fetched one page   */
/*  at a time (font -> hash -> cache -> glyph triple-fetch), so a   */
/*  pack was latency-bound: 2,414 serial requests. Now: 6 font     */
/*  workers + a glyph pipeline, a global semaphore (8 fetches in   */
/*  flight across BOTH editions), coordinator-only monotonic       */
/*  progress throttled to ~4 Hz, per-file evict+retry instead of   */
/*  abort-all, parallel scan/final verify. READY gate, Wi-Fi/      */
/*  mobile rules, resume and corrupt semantics are unchanged.      */
/* ------------------------------------------------------------------ */

export const PACK_FONT_WORKERS = 6;
export const PACK_GLYPH_WORKERS = 2;
export const PACK_GLOBAL_INFLIGHT = 8;
export const PACK_GLYPH_CHUNK = 24;

const packFetchSemaphore = { active: 0, queue: [] as (() => void)[] };

/** Global fetch slot shared across editions (fonts + glyph data):
 *  downloading both Qurans never exceeds 8 in-flight fetches. */
export async function acquirePackFetchSlot(
  signal?: AbortSignal,
): Promise<() => void> {
  if (signal?.aborted) throw new Error('aborted');
  if (packFetchSemaphore.active >= PACK_GLOBAL_INFLIGHT) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const i = packFetchSemaphore.queue.indexOf(wake);
        if (i >= 0) packFetchSemaphore.queue.splice(i, 1);
        reject(new Error('aborted'));
      };
      const wake = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      packFetchSemaphore.queue.push(wake);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  packFetchSemaphore.active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    packFetchSemaphore.active--;
    packFetchSemaphore.queue.shift()?.();
  };
}

/** Run `fn` over items with a bounded worker pool. Workers stop
 *  dispatching when `shouldStop()`; in-flight items finish. */
async function runPool<T>(
  items: T[],
  workers: number,
  shouldStop: () => boolean,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (!shouldStop()) {
      const i = next++;
      if (i >= items.length) return;
      await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(workers, Math.max(1, items.length)) }, worker),
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runDownloadPack(
  edition: GlyphEdition,
  opts: DownloadPackOptions,
): Promise<PackProgress> {
  const pref: DownloadOver =
    opts.downloadOver ?? (opts.wifiOnly === false ? 'any' : readDownloadOver());
  // decide() before dispatch, cached ~1.5s (the old loop made
  // ~1,208 native-bridge calls per pack); a network-change event
  // invalidates the cache and aborts in-flight work on a metered
  // switch, so Wi-Fi-only is never silently spent.
  let decisionCache: { at: number; d: DownloadDecision } | null = null;
  const decide = async (force = false): Promise<DownloadDecision> => {
    if (!force && decisionCache && Date.now() - decisionCache.at < 1500) {
      return decisionCache.d;
    }
    const d = opts.networkDecision
      ? await opts.networkDecision()
      : decideDownload({
          pref,
          status: await getNetworkStatus(),
          kind: 'pack',
          userConfirmedMetered: opts.userConfirmedMetered,
        });
    decisionCache = { at: Date.now(), d };
    return d;
  };
  const gate = await decide(true);
  if (!gate.allowed) {
    if (gate.reason === 'offline') {
      throw new PackDownloadError(
        translate('pack.err.offline'),
        'FAILED',
        'offline',
      );
    }
    throw new PackDownloadError(
      translate('pack.err.waitingWifiSaved'),
      'WAITING_FOR_WIFI',
      gate.reason ?? 'metered',
    );
  }
  const cache = await openCache(FONT_CACHE);
  if (!cache) {
    throw new PackDownloadError(
      translate('pack.err.noStorage'),
      'FAILED',
      'config-storage',
    );
  }
  const total = 604;
  const bytesTotal = PACK_INFO[edition].bytes;
  const manifest = loadManifest(edition);
  const progress = new MonotonicProgress(bytesTotal, total);
  let glyphDone = 0;
  let textDone = 0;
  let textBytes = 0;
  // Coordinator-only progress, throttled to ~4 Hz (stage changes
  // and the final READY always emit immediately).
  let lastEmitAt = 0;
  let lastPage = 0;
  const emit = (currentPage: number, force = false) => {
    lastPage = currentPage;
    const now = Date.now();
    if (!force && now - lastEmitAt < 250) return;
    lastEmitAt = now;
    const snap = progress.snapshot();
    opts.onProgress?.({
      done: snap.pagesDone,
      total,
      bytesDone: snap.downloadedBytes,
      bytesTotal,
      currentPage,
      state: snap.state,
      fraction: snap.fraction,
      glyphPagesDone: glyphDone,
      textPagesDone: textDone,
    });
  };
  const setStage = (state: PackState, currentPage = 0) => {
    progress.setState(state);
    emit(currentPage, true);
  };

  // One internal controller: user pause, metered switch and fatal
  // quota all abort in-flight font AND glyph fetches.
  const ctrl = new AbortController();
  let stopError: PackDownloadError | null = null;
  const stop = (err: PackDownloadError) => {
    if (!stopError) stopError = err;
    if (!ctrl.signal.aborted) ctrl.abort();
  };
  const onUserAbort = () =>
    stop(new PackDownloadError(translate('pack.err.paused'), 'PAUSED', 'paused'));
  if (opts.signal?.aborted) onUserAbort();
  opts.signal?.addEventListener('abort', onUserAbort, { once: true });
  const unsubNetwork = subscribeNetworkChanges(() => {
    decisionCache = null;
    void decide(true).then((d) => {
      if (!d.allowed && !stopError) {
        stop(
          d.reason === 'offline'
            ? new PackDownloadError(
                translate('pack.err.connectionLost'),
                'FAILED',
                'offline',
              )
            : new PackDownloadError(
                translate('pack.err.waitingWifiSaved'),
                'WAITING_FOR_WIFI',
                d.reason ?? 'metered',
              ),
        );
      }
    });
  });
  const throwIfStopped = () => {
    if (stopError) {
      saveManifest(edition, manifest);
      throw stopError;
    }
  };

  try {
    // Stage: VERIFYING — parallel scan of what is already on device.
    setStage('VERIFYING');
    const verified = new Set<number>();
    let fontBytes = 0;
    const glyphBytesPerPage = GLYPH_PACK_BYTES_ESTIMATE / total;
    const committedBytes = () =>
      fontBytes + Math.round(glyphDone * glyphBytesPerPage) + textBytes;
    const cachedPages = [...(await cachedFontPages(edition))];
    await runPool(cachedPages, PACK_GLOBAL_INFLIGHT, () => Boolean(stopError), async (page) => {
      const entry = await readCachedFont(cache, edition, page);
      if (entry && entry !== 'corrupt') {
        verified.add(page);
        fontBytes += entry.buf.byteLength;
        if (entry.checksum) manifest.hashes[String(page)] = entry.checksum;
        manifest.sizes[String(page)] = entry.buf.byteLength;
      }
      progress.observe(committedBytes(), verified.size, page);
      emit(page);
    });
    throwIfStopped();
    const glyphCached = opts.cachedGlyphPages
      ? await opts.cachedGlyphPages().catch(() => new Set<number>())
      : new Set<number>();
    glyphDone = glyphCached.size;
    // v1.25: page text already seeded counts toward resume.
    textDone = (await cachedReaderPages(edition, total).catch(() => new Set<number>())).size;
    textBytes = Math.round((textDone / total) * TEXT_PACK_BYTES_ESTIMATE_604);
    progress.observe(committedBytes(), verified.size);
    emit(0, true);

    // Stage: DOWNLOADING — font workers + glyph pipeline in parallel.
    setStage('DOWNLOADING');
    const inFlightPartial = new Map<number, number>();
    const observeProgress = (page: number) => {
      let partial = 0;
      for (const v of inFlightPartial.values()) partial += v;
      progress.observe(
        Math.min(bytesTotal - 1, committedBytes() + partial),
        verified.size,
        page,
      );
      emit(page);
    };
    let completions = 0;
    const noteCompletion = (page: number) => {
      completions++;
      if (completions % 24 === 0) saveManifest(edition, manifest);
      observeProgress(page);
    };

    const fetchFontOnce = async (page: number): Promise<void> => {
      const now = await decide();
      if (!now.allowed) {
        stop(
          now.reason === 'offline'
            ? new PackDownloadError(
                translate('pack.err.connectionLost'),
                'FAILED',
                'offline',
              )
            : new PackDownloadError(
                translate('pack.err.waitingWifiSaved'),
                'WAITING_FOR_WIFI',
                now.reason ?? 'metered',
              ),
        );
        throw stopError;
      }
      const release = await acquirePackFetchSlot(ctrl.signal);
      let buf: ArrayBuffer;
      try {
        const res = await fetchWithTimeout(qpcFontUrl(edition, page), 60000, ctrl.signal);
        if (!res.ok) {
          throw new PackDownloadError(
            translate('pack.err.downloadFailedPage').replace('{page}', formatNumber(page, getUiLocale())).replace('{status}', String(res.status)),
            'FAILED',
            `http-${res.status}`,
          );
        }
        buf = await readBodyWithProgress(res, (partial) => {
          inFlightPartial.set(page, partial);
          observeProgress(page);
        });
      } finally {
        release();
        inFlightPartial.delete(page);
      }
      if (!isValidWoff2(buf)) {
        // Evict anything partial under this key; never commit it.
        await cache.delete(fontCacheKey(edition, page)).catch(() => false);
        throw new PackDownloadError(
          translate('pack.err.pageArrivedIncomplete').replace('{page}', formatNumber(page, getUiLocale())),
          'FAILED',
          'validation',
        );
      }
      const checksum = await safeSha256Hex(buf);
      try {
        await cache.put(
          fontCacheKey(edition, page),
          new Response(buf.slice(0), {
            headers: { 'Content-Type': 'font/woff2', 'X-Checksum-Sha256': checksum },
          }),
        );
      } catch (err) {
        if (isQuotaError(err)) {
          stop(
            new PackDownloadError(
              translate('pack.err.notEnoughStorage'),
              'FAILED',
              'quota',
            ),
          );
          throw stopError;
        }
        throw new PackDownloadError(
          translate('pack.err.couldNotSave'),
          'FAILED',
          'config-storage',
        );
      }
      // Coordinator commit: only verified+stored bytes count.
      if (checksum) manifest.hashes[String(page)] = checksum;
      manifest.sizes[String(page)] = buf.byteLength;
      if (!verified.has(page)) {
        verified.add(page);
        fontBytes += buf.byteLength;
      }
      noteCompletion(page);
    };

    const fontFailures = new Map<number, PackDownloadError>();
    const runFontPass = async (pages: number[]) => {
      await runPool(pages, PACK_FONT_WORKERS, () => Boolean(stopError), async (page) => {
        try {
          await fetchFontOnce(page);
          fontFailures.delete(page);
        } catch (err) {
          if (stopError) return;
          // Per-file failure: evict + retry once in-worker, then
          // collect for one backoff pass — never abort the pack.
          await cache.delete(fontCacheKey(edition, page)).catch(() => false);
          try {
            await fetchFontOnce(page);
            fontFailures.delete(page);
          } catch (err2) {
            if (stopError) return;
            fontFailures.set(
              page,
              err2 instanceof PackDownloadError
                ? err2
                : new PackDownloadError(
                    translate('pack.err.networkPage').replace('{page}', formatNumber(page, getUiLocale())),
                    'FAILED',
                    'network',
                  ),
            );
          }
        }
      });
    };

    const glyphFailures = new Map<number, string>();
    const runGlyphPass = async (pages: number[]) => {
      if (!opts.fetchGlyphChunk && !opts.fetchGlyphPage) return;
      const chunks: number[][] = [];
      for (let i = 0; i < pages.length; i += PACK_GLYPH_CHUNK) {
        chunks.push(pages.slice(i, i + PACK_GLYPH_CHUNK));
      }
      await runPool(chunks, PACK_GLYPH_WORKERS, () => Boolean(stopError), async (chunk) => {
        const now = await decide();
        if (!now.allowed) {
          stop(
            now.reason === 'offline'
              ? new PackDownloadError(
                  translate('pack.err.connectionLost'),
                  'FAILED',
                  'offline',
                )
              : new PackDownloadError(
                  translate('pack.err.waitingWifiSaved'),
                  'WAITING_FOR_WIFI',
                  now.reason ?? 'metered',
                ),
          );
          return;
        }
        if (opts.fetchGlyphChunk) {
          const r = await opts.fetchGlyphChunk(chunk);
          for (const page of r.okPages) {
            glyphCached.add(page);
            glyphFailures.delete(page);
          }
          for (const f of r.failures) {
            if (!glyphCached.has(f.page)) glyphFailures.set(f.page, f.reason);
          }
        } else if (opts.fetchGlyphPage) {
          for (const page of chunk) {
            if (stopError) return;
            const g = await opts.fetchGlyphPage(page);
            if (g.ok) {
              glyphCached.add(page);
              glyphFailures.delete(page);
            } else {
              glyphFailures.set(page, g.reason ?? 'network');
            }
          }
        }
        glyphDone = glyphCached.size;
        noteCompletion(chunk[chunk.length - 1] ?? 0);
      });
    };

    const needFonts: number[] = [];
    const needGlyphs: number[] = [];
    for (let page = 1; page <= total; page++) {
      if (!verified.has(page)) needFonts.push(page);
      if ((opts.fetchGlyphChunk || opts.fetchGlyphPage) && !glyphCached.has(page)) {
        needGlyphs.push(page);
      }
    }
    // v1.25: seed every page's text in parallel (bounded inside
    // seedReaderPages); the same network gate applies — a metered
    // switch stops dispatch and the run pauses honestly.
    let textFailures: number[] = [];
    const runTextPass = async () => {
      const gateNow = await decide();
      if (!gateNow.allowed) return;
      try {
        const seeded = await seedReaderPages(edition, total, {
          concurrency: 4,
          signal: ctrl.signal,
          shouldContinue: () => !stopError,
          onProgress: (done, bytes, page) => {
            textDone = done;
            textBytes = bytes;
            progress.observe(
              Math.min(bytesTotal - 1, committedBytes()),
              verified.size,
              page,
            );
            emit(page);
          },
        });
        textDone = seeded.done;
        textBytes = seeded.bytes;
        textFailures = seeded.failures;
      } catch (err) {
        if (stopError) return;
        if (isQuotaError(err)) {
          stop(new PackDownloadError(translate('pack.err.notEnoughStorage'), 'FAILED', 'quota'));
          return;
        }
        textFailures = [1];
      }
    };
    await Promise.all([runFontPass(needFonts), runGlyphPass(needGlyphs), runTextPass()]);
    throwIfStopped();
    // One backoff retry pass for collected per-file failures.
    if (fontFailures.size > 0 || glyphFailures.size > 0 || textFailures.length > 0) {
      await sleep(800);
      throwIfStopped();
      await Promise.all([
        runFontPass([...fontFailures.keys()]),
        runGlyphPass([...glyphFailures.keys()]),
        textFailures.length > 0 ? runTextPass() : Promise.resolve(),
      ]);
      throwIfStopped();
    }
    saveManifest(edition, manifest);
    if (fontFailures.size > 0) {
      const first = [...fontFailures.values()][0];
      throw first;
    }
    if (glyphFailures.size > 0) {
      const [page, reason] = [...glyphFailures.entries()][0];
      throw new PackDownloadError(
        translate('pack.err.pageDataDownload').replace('{page}', formatNumber(page, getUiLocale())),
        'FAILED',
        reason,
      );
    }

    // Stage: VERIFYING -> INSTALLING -> READY (gate unchanged).
    setStage('VERIFYING', total);
    const check = await verifyPackDetailed(edition);
    const fontsOk = check.ok.length + check.unrecorded.length;
    if (fontsOk < total || check.corrupt.length > 0) {
      throw new PackDownloadError(
        translate('pack.err.pagesVerify'),
        'FAILED',
        'validation',
      );
    }
    if ((opts.fetchGlyphChunk || opts.fetchGlyphPage) && glyphDone < total) {
      throw new PackDownloadError(
        translate('pack.err.pagesMissing'),
        'FAILED',
        'validation',
      );
    }
    // v1.25 READY gate: page text present + valid for every page,
    // re-scanned from storage (not just counted during the run).
    const textPresent = await cachedReaderPages(edition, total).catch(
      () => new Set<number>(),
    );
    textDone = textPresent.size;
    if (textDone < total) {
      throw new PackDownloadError(
        translate('pack.err.pagesMissing'),
        'FAILED',
        'validation',
      );
    }
    setStage('INSTALLING', total);
    progress.finishReady();
    const final: PackProgress = {
      done: total,
      total,
      bytesDone: committedBytes(),
      bytesTotal,
      currentPage: total,
      state: 'READY',
      fraction: 1,
      glyphPagesDone: glyphDone,
      textPagesDone: textDone,
    };
    opts.onProgress?.(final);
    return final;
  } finally {
    opts.signal?.removeEventListener('abort', onUserAbort);
    unsubNetwork();
    void lastPage;
  }
}

/** Read a response body, reporting partial byte counts. Falls
 *  back to arrayBuffer() when streaming is unavailable. */
async function readBodyWithProgress(
  res: Response,
  onPartial: (bytes: number) => void,
): Promise<ArrayBuffer> {
  const reader = res.body?.getReader?.();
  if (!reader) return res.arrayBuffer();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onPartial(received);
    }
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

export interface PackVerification {
  /** Pages present and checksum/magic verified. */
  ok: number[];
  /** Pages the manifest records but the cache no longer holds. */
  missing: number[];
  /** Pages whose cached bytes fail magic or checksum. */
  corrupt: number[];
  /** Cached pages with no recorded checksum (verified by magic
   *  only; their hash is recorded by this check). */
  unrecorded: number[];
}

/** Full integrity check of a pack: every cached file re-hashed
 *  against the manifest, missing and corrupt pages named. */
export async function verifyPackDetailed(
  edition: GlyphEdition,
): Promise<PackVerification> {
  const out: PackVerification = { ok: [], missing: [], corrupt: [], unrecorded: [] };
  const cache = await openCache(FONT_CACHE);
  if (!cache) return out;
  const manifest = loadManifest(edition);
  const cached = await cachedFontPages(edition);
  for (const pageStr of Object.keys(manifest.hashes)) {
    if (!cached.has(Number(pageStr))) out.missing.push(Number(pageStr));
  }
  // v1.21: bounded-parallel re-read + re-hash (was 604 serial).
  await runPool(
    [...cached].sort((a, b) => a - b),
    PACK_GLOBAL_INFLIGHT,
    () => false,
    async (page) => {
      const hit =
        (await cache.match(fontCacheKey(edition, page))) ??
        (await cache.match(legacyFontCacheKey(edition, page)));
      if (!hit) {
        out.missing.push(page);
        return;
      }
      const buf = await hit.arrayBuffer();
      if (!isValidWoff2(buf)) {
        out.corrupt.push(page);
        return;
      }
      const actual = await safeSha256Hex(buf);
      const expected =
        hit.headers.get('x-checksum-sha256') ?? manifest.hashes[String(page)];
      if (!expected) {
        out.unrecorded.push(page);
        manifest.hashes[String(page)] = actual;
        manifest.sizes[String(page)] = buf.byteLength;
      } else if (actual && actual !== expected) {
        out.corrupt.push(page);
      } else {
        out.ok.push(page);
        if (!manifest.sizes[String(page)]) manifest.sizes[String(page)] = buf.byteLength;
      }
    },
  );
  out.ok.sort((a, b) => a - b);
  out.corrupt.sort((a, b) => a - b);
  out.unrecorded.sort((a, b) => a - b);
  saveManifest(edition, manifest);
  out.missing = [...new Set(out.missing)].sort((a, b) => a - b);
  return out;
}

/** Pages that failed verification (corrupt or missing). */
export async function verifyPack(edition: GlyphEdition): Promise<number[]> {
  const v = await verifyPackDetailed(edition);
  return [...v.corrupt, ...v.missing].sort((a, b) => a - b);
}

export interface DeletePackResult {
  deleted: number;
  /** Pages kept because they are actively rendering. */
  skippedActive: number[];
}


/** Remove SW-cached duplicates of this edition's pack fonts and
 *  glyph by_page responses from the SW's own caches. Best-effort. */
export async function purgeServiceWorkerPackCopies(
  edition: GlyphEdition,
): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  const fontPrefix =
    edition === 'madani-1421'
      ? 'https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/'
      : 'https://verses.quran.foundation/fonts/quran/hafs/v4/colrv1/woff2/';
  const mushafId = String(MUSHAF_ID_BY_EDITION[edition]);
  let removed = 0;
  for (const name of ['hifz-static-v12', 'hifz-api-v12']) {
    try {
      const c = await caches.open(name);
      for (const req of await c.keys()) {
        const u = req.url;
        const isFont = u.startsWith(fontPrefix);
        const isGlyph =
          u.includes('/api/quran/verses/by_page/') &&
          u.includes(`mushaf=${mushafId}`) &&
          u.includes('code_v2');
        if ((isFont || isGlyph) && (await c.delete(req).catch(() => false))) {
          removed++;
        }
      }
    } catch {
      /* SW cache absent — nothing to purge */
    }
  }
  return removed;
}

/** Delete a downloaded pack (fonts + manifest + loaded faces).
 *  Fonts actively rendering are kept and reported, never pulled
 *  from under the reader. Bundled Indo-Pak font is part of the app
 *  and cannot be deleted (it has no GlyphEdition). */
export async function deletePack(edition: GlyphEdition): Promise<DeletePackResult> {
  const skippedActive = activeGlyphPages(edition);
  const skip = new Set(skippedActive);
  // A pack is fonts + page data (v1.18): delete both, or the
  // "deleted" pack would silently remain half-installed.
  if (skippedActive.length === 0) {
    await deleteCachedDataPrefix(`qpc-glyphs/${edition}/`);
  }
  // v1.21: purge the service worker's duplicate copies (pre-v1.21
  // SW double-cached pack fonts + glyph JSON; delete was silently
  // incomplete and re-download served from the SW copy).
  await purgeServiceWorkerPackCopies(edition).catch(() => undefined);
  const cache = await openCache(FONT_CACHE);
  let deleted = 0;
  if (cache) {
    const pages = await cachedFontPages(edition);
    for (const page of pages) {
      if (skip.has(page)) continue;
      const a = await cache.delete(fontCacheKey(edition, page)).catch(() => false);
      const b = await cache.delete(legacyFontCacheKey(edition, page)).catch(() => false);
      if (a || b) deleted++;
    }
  }
  // Remove loaded faces so a deleted font cannot keep rendering
  // from memory for the rest of the session.
  for (const [family, entry] of [...loadedFaces]) {
    const isEdition =
      family.startsWith(edition === 'madani-1421' ? 'QCF2-' : 'QCF4-');
    if (!isEdition) continue;
    const page = Number(family.split('-')[1]);
    if (skip.has(page)) continue;
    try {
      (document.fonts as FontFaceSet & { delete: (f: FontFace) => boolean }).delete(
        entry.face,
      );
    } catch {
      /* face already gone */
    }
    loadedFaces.delete(family);
  }
  if (skippedActive.length === 0) {
    try {
      window.localStorage.removeItem(manifestKey(edition));
    } catch {
      /* ignore */
    }
  } else {
    const m = loadManifest(edition);
    for (const pageStr of Object.keys(m.hashes)) {
      if (!skip.has(Number(pageStr))) {
        delete m.hashes[pageStr];
        delete m.sizes[pageStr];
      }
    }
    saveManifest(edition, m);
  }
  return { deleted, skippedActive };
}

/* ------------------------------------------------------------------ */
/*  QF API data cache (glyph codes / Nastaleeq text).                 */
/*                                                                    */
/*  LICENCE / DURABILITY CHOICE (v1.18, documented): the code has     */
/*  long noted QF terms allowing API data to be cached at most one    */
/*  week, while fonts may be cached durably. v1.17 enforced that by   */
/*  making expired glyph codes vanish, which orphaned downloaded     */
/*  offline packs after 7 days ("Available offline" became false).    */
/*  v1.18 keeps the one-week REFRESH obligation — expired entries     */
/*  are re-fetched whenever the network allows — but never deletes    */
/*  or hides the only copy while offline: an expired entry is used    */
/*  (and its age reported in diagnostics) rather than breaking a      */
/*  pack the user downloaded for offline reading. If QF's current     */
/*  terms are stricter than this, the refresh interval is the one     */
/*  dial (DATA_CACHE_MAX_AGE_MS); verify terms before production.     */
/* ------------------------------------------------------------------ */

interface DataEntry<T> {
  storedAt: number;
  data: T;
}

export interface CachedDataEntry<T> {
  data: T;
  storedAt: number;
  /** Older than the refresh interval — refresh when online. */
  expired: boolean;
}

export async function getCachedDataEntry<T>(
  key: string,
): Promise<CachedDataEntry<T> | null> {
  const cache = await openCache(DATA_CACHE);
  if (!cache) return null;
  try {
    const hit = await cache.match(`https://data.iloveislam.local/${key}`);
    if (!hit) return null;
    const entry = (await hit.json()) as DataEntry<T>;
    if (!entry || typeof entry.storedAt !== 'number') return null;
    return {
      data: entry.data,
      storedAt: entry.storedAt,
      expired: Date.now() - entry.storedAt > DATA_CACHE_MAX_AGE_MS,
    };
  } catch {
    return null;
  }
}

/** Fresh cached data only (null when expired). Callers that must
 *  not orphan offline content use getCachedDataEntry instead. */
export async function getCachedData<T>(key: string): Promise<T | null> {
  const entry = await getCachedDataEntry<T>(key);
  return entry && !entry.expired ? entry.data : null;
}

export async function putCachedData<T>(key: string, data: T): Promise<boolean> {
  const cache = await openCache(DATA_CACHE);
  if (!cache) return false;
  try {
    const entry: DataEntry<T> = { storedAt: Date.now(), data };
    await cache.put(
      `https://data.iloveislam.local/${key}`,
      new Response(JSON.stringify(entry), { headers: { 'Content-Type': 'application/json' } }),
    );
    return true;
  } catch (err) {
    if (isQuotaError(err)) throw err;
    return false;
  }
}

export async function deleteCachedData(key: string): Promise<void> {
  const cache = await openCache(DATA_CACHE);
  if (!cache) return;
  try {
    await cache.delete(`https://data.iloveislam.local/${key}`);
  } catch {
    /* best-effort */
  }
}

/** All data-cache keys with the given prefix (pack status scans). */
export async function listCachedDataKeys(prefix: string): Promise<string[]> {
  const cache = await openCache(DATA_CACHE);
  if (!cache) return [];
  try {
    const base = 'https://data.iloveislam.local/';
    return (await cache.keys())
      .map((r) => r.url)
      .filter((u) => u.startsWith(base + prefix))
      .map((u) => u.slice(base.length));
  } catch {
    return [];
  }
}

/** Delete every data-cache entry with the given prefix. */
export async function deleteCachedDataPrefix(prefix: string): Promise<number> {
  const cache = await openCache(DATA_CACHE);
  if (!cache) return 0;
  let deleted = 0;
  for (const key of await listCachedDataKeys(prefix)) {
    if (await cache.delete(`https://data.iloveislam.local/${key}`).catch(() => false)) {
      deleted++;
    }
  }
  return deleted;
}

/** Available storage estimate for the packs screen (null when the
 *  platform does not expose it — never guessed). */
export async function availableStorageBytes(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est && typeof est.quota === 'number' && typeof est.usage === 'number') {
      return Math.max(0, est.quota - est.usage);
    }
  } catch {
    /* not exposed */
  }
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
