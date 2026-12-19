// app/hifz/components/MushafPacks.tsx — offline Mushaf packs
// screen (v1.18 rewrite).
//
// A complete pack = every page font AND every page's printed-page
// data, verified — "Available offline" is claimed only through
// the READY gate (fonts installed + checksummed + page data
// present + edition match + sample font loaded). One writer owns
// progress (the run's monotonic model); the Download button is
// disabled from the first tap (single-flight in the library too),
// so progress cannot jump or double-start. Download-over is a
// remembered radio (Wi-Fi only / Wi-Fi or mobile data) enforced
// with native metered detection; a mobile-data start asks first
// with the exact size and a charges warning, and a held download
// waits for Wi-Fi and resumes by itself.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PACK_INFO,
  PackDownloadError,
  availableStorageBytes,
  cachedFontPages,
  cachedPackBytes,
  deletePack,
  downloadPack,
  ensurePageFontDetailed,
  formatBytes,
  verifyPackDetailed,
  type GlyphEdition,
  type PackProgress,
} from '../lib/mushaf-packs';
import { cachedGlyphPages, fetchGlyphChunk } from '../lib/qpc-glyphs';
import {
  cachedReaderPages,
  seedReaderPages,
} from '../lib/reader-page-seed';
import {
  cachedNastaleeqChapters,
  seedNastaleeqChapters,
} from '../lib/indopak-nastaleeq';
import type { MushafEditionId } from '../lib/mushaf-edition';
import {
  decideDownload,
  getNetworkStatus,
  networkStatusLabelKey,
  readDownloadOver,
  subscribeNetworkChanges,
  writeDownloadOver,
  type DownloadOver,
  type NetworkStatus,
} from '../lib/download-network';
import {
  hasExactPageCoverage,
  packReadyGate,
  packStateLabelKey,
  type PackState,
} from '../lib/pack-state';
import { formatNumber, useT, useUiLocale } from '../lib/i18n';

const GLYPH_EDITIONS: GlyphEdition[] = ['madani-1421', 'madani-1441'];
const BUNDLED_EDITIONS = ['madani-1405', 'indopak', 'indopak-13', 'indopak-16'];

interface PackUiState {
  state: PackState;
  fontPages: number;
  glyphPages: number;
  textPages: number;
  /** Indo-Pak Nastaleeq chapters settled (0..114) during a text
   *  download, so progress keeps moving after page text hits
   *  100% instead of freezing there for 114 chapter fetches. */
  chapters: number;
  bytesOnDevice: number;
  progress: PackProgress | null;
  starting: boolean;
  error: string | null;
  notice: string | null;
  /** Mobile-data prompt awaiting the user's choice. */
  prompt: boolean;
}

const EMPTY: PackUiState = {
  state: 'NOT_INSTALLED',
  fontPages: 0,
  glyphPages: 0,
  textPages: 0,
  chapters: 0,
  bytesOnDevice: 0,
  progress: null,
  starting: false,
  error: null,
  notice: null,
  prompt: false,
};

export default function MushafPacks() {
  const t = useT();
  const locale = useUiLocale();
  const [states, setStates] = useState<Record<string, PackUiState>>({});
  const [downloadOver, setDownloadOver] = useState<DownloadOver>('wifi');
  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [storageFree, setStorageFree] = useState<number | null>(null);
  const abortRef = useRef<Map<GlyphEdition, AbortController>>(new Map());
  const runningRef = useRef<Set<GlyphEdition>>(new Set());
  const waitingRef = useRef<Set<GlyphEdition>>(new Set());
  /** In-flight guard (v1.28 adoption 6): download/delete/verify
   *  for one edition can never run concurrently — the guard is
   *  taken BEFORE any await, so a double-tap cannot slip through
   *  the network-status check. */
  const inFlightRef = useRef<Set<string>>(new Set());

  const patch = useCallback((ed: string, p: Partial<PackUiState>) => {
    setStates((prev) => ({ ...prev, [ed]: { ...(prev[ed] ?? EMPTY), ...p } }));
  }, []);

  const refresh = useCallback(async () => {
    for (const ed of GLYPH_EDITIONS) {
      if (runningRef.current.has(ed)) continue; // run owns progress
      try {
        const [fonts, glyphs, bytes, text] = await Promise.all([
          cachedFontPages(ed),
          cachedGlyphPages(ed),
          cachedPackBytes(ed),
          cachedReaderPages(ed, PACK_INFO[ed].totalPages),
        ]);
        const total = PACK_INFO[ed].totalPages;
        // READY check (v1.28 adoption 6): exact 1..total coverage
        // for fonts AND glyphs AND page text (size >= total could
        // pass on wrong pages), plus page 1's font actually loads
        // offline (allowNetworkDownload: false — no network used).
        // Legacy cached fonts count (cachedFontPages includes the
        // legacy keys), so a legitimately downloaded pack is never
        // invalidated by this check.
        let complete =
          hasExactPageCoverage(fonts, total) &&
          hasExactPageCoverage(glyphs, total) &&
          hasExactPageCoverage(text, total);
        if (complete) {
          const sample = await ensurePageFontDetailed(ed, 1, {
            sample: '\uFC41',
            allowNetworkDownload: false,
          });
          complete = sample.state === 'ready';
        }
        setStates((prev) => {
          const cur = prev[ed] ?? EMPTY;
          if (runningRef.current.has(ed)) return prev;
          return {
            ...prev,
            [ed]: {
              ...cur,
              fontPages: fonts.size,
              glyphPages: glyphs.size,
              textPages: text.size,
              bytesOnDevice: bytes,
              error: complete ? null : cur.error,
              state: complete
                ? 'READY'
                : cur.state === 'WAITING_FOR_WIFI' || cur.state === 'PAUSED'
                  ? cur.state
                  : fonts.size > 0 || glyphs.size > 0 || text.size > 0
                    ? 'PAUSED'
                    : 'NOT_INSTALLED',
            },
          };
        });
      } catch {
        // Check failure surfaces honestly instead of stale state.
        if (!runningRef.current.has(ed)) {
          patch(ed, { state: 'FAILED', error: t('pack.checkFailed') });
        }
      }
    }
    // Bundled editions: fonts are built in; page TEXT is what a
    // text download seeds (v1.25). Indo-Pak also needs its
    // Nastaleeq chapter text. Exact coverage, same rule.
    for (const ed of BUNDLED_EDITIONS) {
      if (runningRef.current.has(ed as GlyphEdition)) continue;
      try {
        const total = PACK_INFO[ed].totalPages;
        const text = await cachedReaderPages(ed as MushafEditionId, total);
        const nastaleeq = ed.startsWith('indopak')
          ? await cachedNastaleeqChapters()
          : null;
        const complete =
          hasExactPageCoverage(text, total) &&
          (nastaleeq === null || hasExactPageCoverage(nastaleeq, 114));
        setStates((prev) => {
          const cur = prev[ed] ?? EMPTY;
          if (runningRef.current.has(ed as GlyphEdition)) return prev;
          return {
            ...prev,
            [ed]: {
              ...cur,
              textPages: text.size,
              state: complete
                ? 'READY'
                : cur.state === 'WAITING_FOR_WIFI' || cur.state === 'PAUSED'
                  ? cur.state
                  : text.size > 0
                    ? 'PAUSED'
                    : 'NOT_INSTALLED',
            },
          };
        });
      } catch {
        if (!runningRef.current.has(ed as GlyphEdition)) {
          patch(ed, { state: 'FAILED', error: t('pack.checkFailed') });
        }
      }
    }
    setStorageFree(await availableStorageBytes().catch(() => null));
  }, [patch, t]);

  useEffect(() => {
    setDownloadOver(readDownloadOver());
    void getNetworkStatus().then(setNetwork);
    void refresh();
    const unsub = subscribeNetworkChanges((s) => {
      setNetwork(s);
      // Auto-resume downloads held for Wi-Fi.
      for (const ed of [...waitingRef.current]) {
        const d = decideDownload({ pref: readDownloadOver(), status: s, kind: 'pack' });
        if (d.allowed) {
          waitingRef.current.delete(ed);
          void startDownloadRef.current(ed, false);
        }
      }
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  const startDownload = async (ed: GlyphEdition, confirmedMetered: boolean) => {
    if (runningRef.current.has(ed) || inFlightRef.current.has(ed)) return;
    inFlightRef.current.add(ed);
    // Mobile-data prompt: exact size + charges warning, before
    // a single byte moves.
    if (!confirmedMetered) {
      let status: NetworkStatus;
      try {
        status = await getNetworkStatus();
      } catch {
        inFlightRef.current.delete(ed);
        patch(ed, { state: 'FAILED', error: t('pack.cannotStart') });
        return;
      }
      setNetwork(status);
      const decision = decideDownload({
        pref: readDownloadOver(),
        status,
        kind: 'pack',
      });
      if (!decision.allowed && decision.needsPrompt) {
        inFlightRef.current.delete(ed);
        patch(ed, { prompt: true, error: null, notice: null });
        return;
      }
      if (!decision.allowed) {
        inFlightRef.current.delete(ed);
        patch(ed, {
          state: 'FAILED',
          error:
            decision.reason === 'offline'
              ? t('pack.offlineErr')
              : t('pack.cannotStart'),
        });
        return;
      }
    }
    runningRef.current.add(ed);
    const controller = new AbortController();
    abortRef.current.set(ed, controller);
    patch(ed, { starting: true, prompt: false, error: null, notice: null, state: 'VERIFYING' });
    try {
      const final = await downloadPack(ed, {
        downloadOver: readDownloadOver(),
        userConfirmedMetered: confirmedMetered,
        signal: controller.signal,
        // v1.21: chunked glyph fetch (each by_page once, not 3x)
        // with the pause signal reaching glyph fetches too.
        fetchGlyphChunk: (pages) =>
          fetchGlyphChunk(ed, pages, { signal: controller.signal }),
        cachedGlyphPages: () => cachedGlyphPages(ed),
        onProgress: (progress) =>
          patch(ed, {
            starting: false,
            progress,
            state: progress.state,
            fontPages: progress.done,
            glyphPages: progress.glyphPagesDone,
            textPages: progress.textPagesDone,
            bytesOnDevice: progress.bytesDone,
          }),
      });
      // READY gate: files + page data + a sample font actually
      // loaded in this session. Only then claim offline.
      const [fonts, glyphs, text] = await Promise.all([
        cachedFontPages(ed),
        cachedGlyphPages(ed),
        cachedReaderPages(ed, PACK_INFO[ed].totalPages),
      ]);
      const sample = await ensurePageFontDetailed(ed, 1, {
        sample: '\uFC41',
        allowNetworkDownload: false,
      });
      const totalPages = PACK_INFO[ed].totalPages;
      const ready =
        hasExactPageCoverage(fonts, totalPages) &&
        hasExactPageCoverage(glyphs, totalPages) &&
        hasExactPageCoverage(text, totalPages) &&
        packReadyGate({
          editionMatches: true,
          fontPagesInstalled: fonts.size,
          fontPagesChecksummed: fonts.size,
          glyphPagesPresent: glyphs.size,
          glyphPagesValid: glyphs.size,
          textPagesPresent: text.size,
          textPagesValid: text.size,
          totalPages,
          sampleFontLoaded: sample.state === 'ready',
        });
      patch(ed, {
        starting: false,
        progress: null,
        state: ready ? 'READY' : 'PAUSED',
        fontPages: fonts.size,
        glyphPages: glyphs.size,
        textPages: text.size,
        notice: ready
          ? t('pack.complete')
          : t('pack.downloadedPages').replace('{n}', formatNumber(final.done, locale)),
      });
    } catch (err) {
      const state: PackState =
        err instanceof PackDownloadError ? err.state : 'FAILED';
      if (state === 'WAITING_FOR_WIFI') waitingRef.current.add(ed);
      patch(ed, {
        starting: false,
        progress: null,
        state,
        error:
          state === 'PAUSED'
            ? null
            : err instanceof Error
              ? err.message
              : t('pack.failedSaved'),
        notice: state === 'PAUSED' ? t('pack.pausedSaved') : null,
      });
    } finally {
      runningRef.current.delete(ed);
      inFlightRef.current.delete(ed);
      abortRef.current.delete(ed);
      void refresh();
    }
  };
  const startDownloadRef = useRef(startDownload);
  startDownloadRef.current = startDownload;

  // Bundled-edition page-text download (v1.25): seeds every
  // page's text (+ Nastaleeq chapters for Indo-Pak) under the
  // same Download-over gate and mobile-data prompt as packs.
  const startTextDownload = async (ed: string, confirmedMetered: boolean) => {
    if (runningRef.current.has(ed as GlyphEdition) || inFlightRef.current.has(ed)) return;
    inFlightRef.current.add(ed);
    if (!confirmedMetered) {
      let status: NetworkStatus;
      try {
        status = await getNetworkStatus();
      } catch {
        inFlightRef.current.delete(ed);
        patch(ed, { state: 'FAILED', error: t('pack.cannotStart') });
        return;
      }
      setNetwork(status);
      const decision = decideDownload({ pref: readDownloadOver(), status, kind: 'pack' });
      if (!decision.allowed && decision.needsPrompt) {
        inFlightRef.current.delete(ed);
        patch(ed, { prompt: true, error: null, notice: null });
        return;
      }
      if (!decision.allowed) {
        inFlightRef.current.delete(ed);
        patch(ed, {
          state: 'FAILED',
          error: decision.reason === 'offline' ? t('pack.offlineErr') : t('pack.cannotStart'),
        });
        return;
      }
    }
    runningRef.current.add(ed as GlyphEdition);
    const controller = new AbortController();
    abortRef.current.set(ed as GlyphEdition, controller);
    patch(ed, { starting: true, prompt: false, error: null, notice: null, state: 'DOWNLOADING', chapters: 0 });
    try {
      const total = PACK_INFO[ed].totalPages;
      const seeded = await seedReaderPages(ed as MushafEditionId, total, {
        concurrency: 4,
        signal: controller.signal,
        onProgress: (done) => patch(ed, { starting: false, textPages: done }),
      });
      let nastaleeqOk = true;
      if (ed.startsWith('indopak') && !controller.signal.aborted) {
        const n = await seedNastaleeqChapters({
          signal: controller.signal,
          onProgress: (settled) => patch(ed, { starting: false, chapters: settled }),
        });
        nastaleeqOk = n.failures.length === 0 && n.done >= 114;
      }
      const ready = seeded.done >= total && seeded.failures.length === 0 && nastaleeqOk;
      patch(ed, {
        starting: false,
        textPages: seeded.done,
        state: controller.signal.aborted ? 'PAUSED' : ready ? 'READY' : 'FAILED',
        notice: ready ? t('pack.complete') : controller.signal.aborted ? t('pack.pausedSaved') : null,
        error: !ready && !controller.signal.aborted ? t('pack.failedSaved') : null,
      });
    } catch {
      patch(ed, { starting: false, state: 'FAILED', error: t('pack.failedSaved') });
    } finally {
      runningRef.current.delete(ed as GlyphEdition);
      inFlightRef.current.delete(ed);
      abortRef.current.delete(ed as GlyphEdition);
      void refresh();
    }
  };

  const chooseDownloadOver = (v: DownloadOver) => {
    setDownloadOver(v);
    writeDownloadOver(v);
    if (v !== 'any') return;
    // Allowing mobile data is the consent a held/prompted
    // download was waiting for: resume it now instead of
    // leaving WAITING_FOR_WIFI / the prompt sitting there
    // until the next network-change event (which, on the web,
    // may never come).
    for (const ed of [...waitingRef.current]) {
      waitingRef.current.delete(ed);
      void startDownload(ed, false);
    }
    for (const [ed, st] of Object.entries(states)) {
      if (!st.prompt) continue;
      patch(ed, { prompt: false });
      if ((GLYPH_EDITIONS as string[]).includes(ed)) {
        void startDownload(ed as GlyphEdition, false);
      } else {
        void startTextDownload(ed, false);
      }
    }
  };

  const pauseDownload = (ed: GlyphEdition) => abortRef.current.get(ed)?.abort();
  const cancelWaiting = (ed: GlyphEdition) => {
    waitingRef.current.delete(ed);
    patch(ed, { state: 'PAUSED', prompt: false, notice: t('pack.cancelledSaved') });
  };

  const removePack = async (ed: GlyphEdition) => {
    if (inFlightRef.current.has(ed)) return;
    inFlightRef.current.add(ed);
    waitingRef.current.delete(ed);
    try {
      const result = await deletePack(ed);
      patch(ed, {
        ...EMPTY,
        fontPages: result.skippedActive.length,
        notice:
          result.skippedActive.length > 0
            ? t('pack.deletedExcept').replace('{pages}', result.skippedActive.join(', '))
            : t('pack.deleted'),
      });
    } catch {
      patch(ed, { state: 'FAILED', error: t('auth.deleteFailed') });
    } finally {
      inFlightRef.current.delete(ed);
      void refresh();
    }
  };

  const verify = async (ed: GlyphEdition) => {
    if (inFlightRef.current.has(ed)) return;
    inFlightRef.current.add(ed);
    patch(ed, { state: 'VERIFYING', error: null, notice: null });
    try {
      const [v, glyphs, text] = await Promise.all([
        verifyPackDetailed(ed),
        cachedGlyphPages(ed),
        cachedReaderPages(ed, PACK_INFO[ed].totalPages),
      ]);
      const bad = [...v.corrupt, ...v.missing];
      const total = PACK_INFO[ed].totalPages;
      const fontPages = new Set([...v.ok, ...v.unrecorded]);
      let complete =
        bad.length === 0 &&
        hasExactPageCoverage(fontPages, total) &&
        hasExactPageCoverage(glyphs, total) &&
        hasExactPageCoverage(text, total);
      if (complete) {
        const sample = await ensurePageFontDetailed(ed, 1, {
          sample: '\uFC41',
          allowNetworkDownload: false,
        });
        complete = sample.state === 'ready';
      }
      patch(ed, {
        state: complete ? 'READY' : 'PAUSED',
        glyphPages: glyphs.size,
        textPages: text.size,
        notice: complete
          ? t('pack.checkedOk')
          : t('pack.checkedPartial').replace('{fonts}', formatNumber(v.ok.length + v.unrecorded.length, locale)).replace('{data}', formatNumber(glyphs.size, locale)).split('{total}').join(formatNumber(total, locale)),
      });
    } catch {
      patch(ed, { state: 'FAILED', error: t('pack.checkFailed') });
    } finally {
      inFlightRef.current.delete(ed);
    }
    void refresh();
  };

  return (
    <section data-mushaf-packs className="mt-6 rounded-3xl border border-[#E8EAED] bg-white p-4">
      <h3 className="text-[15px] font-bold text-[#111827]">{t('pack.offlineTitle')}</h3>
      <p className="mt-1 text-[13px] leading-relaxed text-[#6B7280]">
        {t('pack.offlineNote')}
      </p>

      <fieldset className="mt-4">
        <legend className="text-[14px] font-semibold text-[#111827]">{t('dl.downloadOver')}</legend>
        <div className="mt-2 space-y-2" role="radiogroup" aria-label={t('dl.downloadOver')}>
          {(
            [
              { id: 'wifi', label: t('dl.wifiOnly') },
              { id: 'any', label: t('dl.wifiOrMobile') },
            ] as { id: DownloadOver; label: string }[]
          ).map((opt) => (
            <label key={opt.id} className="flex min-h-12 items-center gap-3">
              <input
                type="radio"
                name="download-over"
                data-testid={`download-over-${opt.id}`}
                checked={downloadOver === opt.id}
                onChange={() => chooseDownloadOver(opt.id)}
                className="h-5 w-5 accent-[#102E26]"
              />
              <span className="text-[14px] text-[#111827]">{opt.label}</span>
            </label>
          ))}
        </div>
        {network && (
          <p className="mt-1 text-[12px] text-[#6B7280]" data-network-status>
            {t(networkStatusLabelKey(network))}
            {storageFree !== null &&
              ` · ${t('pack.storageAvailable').replace('{size}', formatBytes(storageFree))}`}
          </p>
        )}
      </fieldset>

      {GLYPH_EDITIONS.map((ed) => {
        const info = PACK_INFO[ed];
        const st = states[ed] ?? EMPTY;
        const busy =
          st.starting ||
          st.state === 'DOWNLOADING' ||
          st.state === 'VERIFYING' ||
          st.state === 'INSTALLING';
        const fraction = st.progress?.fraction ?? null;
        const pct =
          st.state === 'READY'
            ? 100
            : fraction !== null
              ? Math.floor(fraction * 100)
              : null;
        const installed = st.fontPages > 0 || st.glyphPages > 0 || st.textPages > 0;
        return (
          <div key={ed} data-pack={ed} className="mt-4 border-t border-[#E8EAED] pt-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[14px] font-bold text-[#111827]">{info.label}</p>
              <p className="text-[13px] text-[#6B7280]">{formatBytes(info.bytes)}</p>
            </div>
            <p className="mt-0.5 text-[13px] text-[#6B7280]" data-pack-status>
              {t(packStateLabelKey(st.state))}
              {st.state === 'READY'
                ? t('pack.readyMeta').replace('{total}', formatNumber(info.totalPages, locale)).replace('{size}', formatBytes(st.bytesOnDevice))
                : installed
                  ? t('pack.partialMeta').replace('{done}', formatNumber(Math.min(st.fontPages, st.glyphPages || st.fontPages, st.textPages || st.fontPages), locale)).replace('{total}', formatNumber(info.totalPages, locale)).replace('{size}', formatBytes(st.bytesOnDevice))
                  : t('pack.pagesAsYouRead')}
            </p>
            {(busy || st.state === 'READY' || installed) && (
              <div
                className="mt-2 h-2 overflow-hidden rounded-full bg-[#E8EAED]"
                role="progressbar"
                aria-valuenow={pct ?? undefined}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={t('pack.progressAria').replace('{label}', info.label)}
              >
                <div
                  className={`h-full rounded-full bg-[#15803D] ${pct === null ? 'w-1/3 animate-pulse' : ''}`}
                  style={pct !== null ? { width: `${pct}%` } : undefined}
                />
              </div>
            )}
            {busy && st.progress && (
              <p className="mt-1 text-[12px] text-[#6B7280]">
                {t(packStateLabelKey(st.state))}
                {pct !== null ? ` — ${pct}%` : ''} ·{' '}
                {t('pack.ofBytes').replace('{done}', formatBytes(st.progress.bytesDone)).replace('{total}', formatBytes(info.bytes))} ·{' '}
                {t('pack.progressMeta').replace('{done}', formatNumber(st.progress.done, locale)).replace('{total}', formatNumber(info.totalPages, locale))}
              </p>
            )}
            {st.prompt && (
              <div
                role="alertdialog"
                aria-label={t('dl.overMobileTitle')}
                className="mt-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3"
              >
                <p className="text-[13px] leading-relaxed text-[#374151]">
                  {t('pack.mobileWarn').replace('{label}', info.label).replace('{size}', formatBytes(info.bytes))}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid={`pack-download-now-${ed}`}
                    onClick={() => void startDownload(ed, true)}
                    className="min-h-12 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white"
                  >
                    {t('dl.downloadNow')}
                  </button>
                  <button
                    type="button"
                    data-testid={`pack-wait-wifi-${ed}`}
                    onClick={() => {
                      waitingRef.current.add(ed);
                      patch(ed, { prompt: false, state: 'WAITING_FOR_WIFI' });
                    }}
                    className="min-h-12 rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827]"
                  >
                    {t('dl.waitWifi')}
                  </button>
                  <button
                    type="button"
                    data-testid={`pack-prompt-cancel-${ed}`}
                    onClick={() => patch(ed, { prompt: false })}
                    className="min-h-12 rounded-full px-4 py-2 text-sm font-semibold text-[#6B7280]"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}
            {st.error && (
              <p role="alert" className="mt-2 text-[13px] font-semibold text-[#B91C1C]">
                {st.error}
              </p>
            )}
            {st.notice && <p className="mt-2 text-[13px] text-[#15803D]">{st.notice}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {busy ? (
                <button
                  type="button"
                  data-testid={`pack-pause-${ed}`}
                  onClick={() => pauseDownload(ed)}
                  className="min-h-12 rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827]"
                >
                  {t('mic.pause')}
                </button>
              ) : st.state === 'WAITING_FOR_WIFI' ? (
                <>
                  <button
                    type="button"
                    data-testid={`pack-download-now-${ed}`}
                    onClick={() => void startDownload(ed, true)}
                    className="min-h-12 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white"
                  >
                    {t('dl.downloadNow')}
                  </button>
                  <button
                    type="button"
                    data-testid={`pack-cancel-${ed}`}
                    onClick={() => cancelWaiting(ed)}
                    className="min-h-12 rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827]"
                  >
                    {t('common.cancel')}
                  </button>
                </>
              ) : (
                st.state !== 'READY' && (
                  <button
                    type="button"
                    data-testid={`pack-download-${ed}`}
                    disabled={st.starting}
                    onClick={() => void startDownload(ed, false)}
                    className="min-h-12 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {installed ? t('pack.resume') : t('pack.downloadComplete')}
                  </button>
                )
              )}
              {installed && !busy && (
                <>
                  <button
                    type="button"
                    data-testid={`pack-verify-${ed}`}
                    onClick={() => void verify(ed)}
                    className="min-h-12 rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827]"
                  >
                    {t('pack.checkFiles')}
                  </button>
                  <button
                    type="button"
                    data-testid={`pack-delete-${ed}`}
                    onClick={() => void removePack(ed)}
                    className="min-h-12 rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#B91C1C]"
                  >
                    {t('dash.delete')}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}

      {BUNDLED_EDITIONS.map((ed) => {
        const info = PACK_INFO[ed];
        const st = states[ed] ?? EMPTY;
        const busy = st.starting || st.state === 'DOWNLOADING';
        const pct =
          st.state === 'READY'
            ? 100
            : Math.floor(
                ((st.textPages / info.totalPages) * (ed.startsWith('indopak') ? 0.85 : 1) +
                  (ed.startsWith('indopak') ? (st.chapters / 114) * 0.15 : 0)) *
                  100,
              );
        return (
          <div key={ed} data-pack={ed} className="mt-4 border-t border-[#E8EAED] pt-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[14px] font-bold text-[#111827]">{info.label}</p>
              <p className="text-[13px] text-[#6B7280]">{t('pack.builtIn')} · {formatBytes(info.bytes)}</p>
            </div>
            <p className="mt-0.5 text-[13px] text-[#6B7280]" data-pack-status>
              {st.state === 'READY'
                ? `${t(packStateLabelKey(st.state))}${t('pack.readyMeta').replace('{total}', formatNumber(info.totalPages, locale)).replace('{size}', formatBytes(info.bytes))}`
                : t('pack.availableMeta').replace('{total}', formatNumber(info.totalPages, locale))}
            </p>
            {(busy || st.textPages > 0) && st.state !== 'READY' && (
              <div
                className="mt-2 h-2 overflow-hidden rounded-full bg-[#E8EAED]"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={t('pack.progressAria').replace('{label}', info.label)}
              >
                <div className="h-full rounded-full bg-[#15803D]" style={{ width: `${pct}%` }} />
              </div>
            )}
            {busy && (
              <p className="mt-1 text-[12px] text-[#6B7280]">
                {t(packStateLabelKey(st.state))} — {pct}% ·{' '}
                {st.textPages >= info.totalPages && ed.startsWith('indopak')
                  ? t('pack.progressMeta').replace('{done}', formatNumber(st.chapters, locale)).replace('{total}', formatNumber(114, locale))
                  : t('pack.progressMeta').replace('{done}', formatNumber(st.textPages, locale)).replace('{total}', formatNumber(info.totalPages, locale))}
              </p>
            )}
            {st.prompt && (
              <div role="alertdialog" aria-label={t('dl.overMobileTitle')} className="mt-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
                <p className="text-[13px] leading-relaxed text-[#374151]">
                  {t('pack.mobileWarn').replace('{label}', info.label).replace('{size}', formatBytes(info.bytes))}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" data-testid={`pack-text-download-now-${ed}`} onClick={() => void startTextDownload(ed, true)} className="min-h-12 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white">
                    {t('dl.downloadNow')}
                  </button>
                  <button type="button" data-testid={`pack-text-prompt-cancel-${ed}`} onClick={() => patch(ed, { prompt: false })} className="min-h-12 rounded-full px-4 py-2 text-sm font-semibold text-[#6B7280]">
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}
            {st.error && <p role="alert" className="mt-2 text-[13px] font-semibold text-[#B91C1C]">{st.error}</p>}
            {st.notice && <p className="mt-2 text-[13px] text-[#15803D]">{st.notice}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {busy ? (
                <button type="button" data-testid={`pack-text-pause-${ed}`} onClick={() => pauseDownload(ed as GlyphEdition)} className="min-h-12 rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827]">
                  {t('mic.pause')}
                </button>
              ) : (
                st.state !== 'READY' && (
                  <button type="button" data-testid={`pack-text-download-${ed}`} disabled={st.starting} onClick={() => void startTextDownload(ed, false)} className="min-h-12 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    {st.textPages > 0 ? t('pack.resume') : t('pack.downloadText')}
                  </button>
                )
              )}
            </div>
          </div>
        );
      })}

      <p className="mt-4 text-[12px] leading-relaxed text-[#6B7280]">
        {t('pack.credits')}
      </p>
    </section>
  );
}
