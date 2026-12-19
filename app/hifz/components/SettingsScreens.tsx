// app/hifz/components/SettingsScreens.tsx — the Settings sub-screens
// (Settings subtree, 2026-11-25). Each screen is a real, working
// screen, not a static mock: every toggle writes the shared settings
// document (`ili_hifz_settings_v1`) and the reader applies it at once.
//
// Shared pieces live here so every screen looks the same: a SubScreen
// shell (back button + title + scrolling content), a green switch
// row, a radio row with a green check, and a chevron row. Longer
// helper copy is written in our own words — same meaning as the
// reference, never its verbatim text. Short functional labels are
// fine. No Tarteel name, logo or artwork anywhere.
//
// Screens in this file: Recitation, Listening, Reciters, Hidden
// Verses, Marking, Language, Theme, Reminders, and the Sounds &
// Haptics screens (Mistake Feedback, Session Start & Stop, Dropped
// Connection, Testing Mode). Downloads (Translations, Tafsir) live
// here too, as do the Mushaf Layout screen, Data Usage and Delete
// All Audio Data (commit E, 2026-11-25), and Install app.

'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  SUPPORTED_LOCALES,
  getStoredTheme,
  setUiLocale,
  setUiTheme,
  formatDate,
  formatNumber,
  localeTag,
  tPlural,
  useT,
  useUiLocale,
} from '../lib/i18n';
import { applyReaderTheme, READER_THEME_EVENT, getReaderTheme, type StoredTheme } from '../lib/reader-theme';
import { saveDisplayPrefs } from '../lib/display-apply';
import { DisplayButton } from './DisplaySheet';
import { loadSettings, saveSettings } from '../progress';
import {
  FULL_MODEL_BYTES,
  isFullModelCached,
  readEngineChoice,
  readEngineTierChoice,
  writeEngineAutoChoice,
  writeEngineTierChoice,
  type EngineModelChoice,
} from '../lib/engine-tier';
import { DEFAULT_TRANSLATION_ID } from '../progress';
import { RECITERS, TAFSIRS, TRANSLATIONS, groupByLanguage, localizedCatalogueLang, reciterName, tafsirName, translationName } from '../../quran/lib';
import { SOUND_EFFECTS, playSoundEffect, type SoundEffectId } from '../lib/sounds';
import {
  ayahsForLines,
  loadTestSettings,
  saveTestSettings,
  TEST_LINE_PRESETS,
  TEST_QUESTION_COUNTS,
  TEST_TIME_LIMITS,
} from '../lib/test-settings';
import { countSessionAudio, deleteAllSessionAudio, listSessionAudios } from '../lib/store';
import { StudioButton, PlannerLaunch, readStudioPrefs, saveStudioPrefs } from './RecitationStudio';
import { type HideOption } from '../lib/recitation-studio';
import { isValidReminderTime } from '../lib/reminder-time';
import {
  readLiveReports, restoreDisputeLocally, type LiveReport,
} from '../lib/ai-feedback';
import {
  FSRS_STORAGE_KEY, LEARNING_PROFILE_KEY, effectiveScheduler,
  migrateWeakBook, parseFsrsBook, profileSummary, resolveLearningPrefs,
  type LearningPrefs,
} from '../lib/fsrs';
import type { ReaderLayoutMode } from '../lib/layout-mode';
import { readPageFlow, writePageFlow, type PageFlow } from '../lib/page-flow';
import {
  decideDownload,
  getNetworkStatus,
  networkStatusLabelKey,
  subscribeNetworkChanges,
  readDownloadOver,
  writeDownloadOver,
  type DownloadOver,
} from '../lib/download-network';
import type { MushafLinesPerPage } from '../lib/mushaf-edition';
import type { MushafVerse } from '../lib/fetch';
import type { QuranScript } from '../lib/script';
import MushafPageFrame from './MushafPageFrame';
import { ScaledFixedPage } from './MushafFixedPage';
import { mushafDesignSpecFor } from '../lib/mushaf-fixed-layout';
import { useExactScrollRestore } from '../lib/use-exact-scroll-restore';
import { FLOATING_BACK_THRESHOLD_PX, FloatingBackButton } from './HifzShared';
import { ATTRIBUTION } from '../lib/fetch';

const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';

export function IconChevronLeft() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" style={{ stroke: INK }} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function IconChevronRight() {
  return (
    /* v1.7 (item 13c): was hardcoded stroke #9CA3AF — 2.54:1 on
       white in light mode. currentColor inherits the row's ink,
       which is theme-aware in every theme. */
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

function IconCheck() {
  return (
    /* v1.7 (item 13c): was hardcoded stroke #15803D. currentColor
       inherits the row's ink — the check's meaning is its shape,
       not its colour. */
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 12.5l5 5 10-11" />
    </svg>
  );
}

/* ---------------------------------------------------------------- */
/*  Shared pieces                                                    */
/* ---------------------------------------------------------------- */

/** A sub-screen: back button + title, scrolling content below. */
export function SubScreen({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const t = useT();
  // Exact nested-screen position (v1.13): opening a deeper screen
  // and coming back lands at the same pixel position.
  const {
    ref: scrollerRef,
    onScroll: saveScroll,
    save: saveScrollNow,
  } = useExactScrollRestore(`ili_settings_sub_scroll_v1:${title}`, true);
  // v1.14 floating back: this shell's header is fixed over an
  // internal scroller, so once the content scrolls the title fades
  // out and the floating back chip (same save + onBack) is the only
  // chrome left — header height never changes, so the scroller and
  // its exact restore position cannot jump. The header copy drops
  // its label/tab stop while floating, keeping one accessible back.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    // A restored position past the threshold shows floating at once,
    // even before the first scroll event.
    const el = scrollerRef.current;
    if (el) setScrolled(el.scrollTop > FLOATING_BACK_THRESHOLD_PX);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const goBack = () => {
    saveScrollNow();
    onBack();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {scrolled && <FloatingBackButton label={t('set.backToSettings')} onClick={goBack} />}
      <header className="safe-pt-4 safe-px-4 flex shrink-0 items-center gap-3 px-4 pb-3">
        <button
          type="button"
          aria-label={scrolled ? undefined : t('set.backToSettings')}
          aria-hidden={scrolled || undefined}
          tabIndex={scrolled ? -1 : undefined}
          data-testid="header-back"
          onClick={goBack}
          className="hit-48-28 flex h-7 w-7 items-center justify-center rounded-full border border-[#D1D5DB] bg-white"
        >
          <IconChevronLeft />
        </button>
        <h2
          className="text-[18px] font-bold leading-none transition-opacity duration-200"
          style={{ color: INK, opacity: scrolled ? 0 : 1 }}
          aria-hidden={scrolled || undefined}
        >
          {title}
        </h2>
      </header>
      <div
        ref={scrollerRef}
        onScroll={(e) => {
          saveScroll();
          const next = e.currentTarget.scrollTop > FLOATING_BACK_THRESHOLD_PX;
          setScrolled((prev) => (prev === next ? prev : next));
        }}
        data-testid="settings-sub-scroller"
        className="safe-pb-8 min-h-0 flex-1 overflow-y-auto px-4"
      >
        {children}
      </div>
    </div>
  );
}

/** White grouped card. */
export function Card({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      {children}
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 px-1.5 text-[12.5px] leading-snug" style={{ color: MUTED }}>
      {children}
    </p>
  );
}

function Divider() {
  return <div className="ms-12 me-4 border-t border-[#EFEFEF]" />;
}

/** A label + green switch row. */
export function ToggleRow({
  label,
  sub,
  value,
  onChange,
  testId,
}: {
  label: string;
  sub?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  testId?: string;
}) {
  return (
    <div className="flex min-h-12 w-full items-center gap-3 px-4 py-[14px]">
      <span className="settings-overflow-wrap min-w-0 flex-1">
        <span className="block text-[15px]" style={{ color: INK }}>
          {label}
        </span>
        {sub && (
          <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
            {sub}
          </span>
        )}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={label}
        data-testid={testId}
        onClick={() => onChange(!value)}
        className="ili-switch relative h-6 w-11 shrink-0 rounded-full transition-colors"
        style={{ backgroundColor: value ? '#15803D' : '#72827a' }}
      >
        <span
          className="absolute top-0.5 h-5 w-5 rounded-full toggle-knob shadow transition-all"
          style={{ insetInlineStart: value ? '22px' : '2px' }}
        />
      </button>
    </div>
  );
}

/** A label + radio row (green check when selected). */
export function RadioRow({
  label,
  sub,
  selected,
  onSelect,
  testId,
  disabled,
}: {
  label: string;
  sub?: string;
  selected: boolean;
  onSelect: () => void;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={selected}
      data-testid={testId}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-[14px] text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#15803D] disabled:opacity-50"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]" style={{ color: INK }}>
          {label}
        </span>
        {sub && (
          <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
            {sub}
          </span>
        )}
      </span>
      {selected && <IconCheck />}
    </button>
  );
}

/** A label + chevron row that opens something else. */
export function ChevronRow({
  label,
  sub,
  onClick,
  testId,
}: {
  label: string;
  sub?: string;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-[14px] text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#15803D]"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]" style={{ color: INK }}>
          {label}
        </span>
        {sub && (
          <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
            {sub}
          </span>
        )}
      </span>
      <IconChevronRight />
    </button>
  );
}

/** A non-interactive summary row (v1.28 adoption 7): the current
 *  translation/tafsir is information, not a fake button with a
 *  no-op onSelect. Same look as RadioRow, no control semantics. */
export function SummaryRow({
  label,
  sub,
  testId,
}: {
  label: string;
  sub?: string;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className="flex min-h-12 w-full items-center gap-3 px-4 py-[14px] text-start">
      <span className="settings-overflow-wrap min-w-0 flex-1">
        <span className="block text-[15px]" style={{ color: INK }}>
          {label}
        </span>
        {sub && (
          <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
            {sub}
          </span>
        )}
      </span>
      <IconCheck />
    </div>
  );
}

/* ---------------------------------------------------------------- */
/*  Recitation                                                       */
/* ---------------------------------------------------------------- */

/**
 * Recitation model picker (v1.12, Mehran 2026-12-14): Lite is the
 * default — bundled in the app, fast, works offline at once, no
 * first-use download. Full is optional: choosing it downloads the
 * 68 MB model once through the normal engine loader
 * (lib/tilawa.ts loadEngine — same cache, same SHA checks) and
 * keeps it on the device. The choice is persisted the moment Full
 * is tapped (so leaving this screen mid-download, or the app being
 * closed, still honours the explicit choice — the next mic use
 * finishes the download); if the download fails, the loader falls
 * back to bundled Lite, the choice reverts to Lite, and the failure
 * stays visible here with tap-to-retry. The mic is never bricked
 * by a failed optional download. Switching back to Lite is instant
 * and never deletes the cached Full model, so switching to Full
 * again later needs no re-download.
 */
export function RecitationModelPicker() {
  const t = useT();
  const [choice, setChoice] = useState<'auto' | EngineModelChoice>(() => readEngineChoice());
  const [fullState, setFullState] = useState<
    'checking' | 'not-downloaded' | 'downloading' | 'ready' | 'failed'
  >('checking');
  const [percent, setPercent] = useState<number | null>(null);
  // Downloaded for this session but the device could not save it
  // (Cache API unavailable): Full works now, re-downloads next launch.
  const [fullNotSaved, setFullNotSaved] = useState(false);
  const aliveRef = useRef(true);
  /** AbortController for the in-flight Full download (Cancel
   * button). Aborting cancels this screen's wait even when it
   * JOINED a shared load another screen started; the shared
   * download itself continues only while another caller waits. */
  const fullAbortRef = useRef<AbortController | null>(null);
  const fullDownloadingRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    void isFullModelCached().then((cached) => {
      if (!aliveRef.current) return;
      setFullState((prev) =>
        prev === 'checking' ? (cached ? 'ready' : 'not-downloaded') : prev,
      );
    });
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const chooseLite = () => {
    writeEngineTierChoice('lite');
    setChoice('lite');
  };
  const chooseAuto = async () => {
    // Automatic never downloads Full; it uses Full only if already
    // cached and a measured take was fast, otherwise Lite.
    writeEngineAutoChoice(await isFullModelCached());
    setChoice('auto');
  };

  const [modelPrompt, setModelPrompt] = useState(false);
  const cancelFullDownload = () => {
    fullAbortRef.current?.abort();
  };

  const chooseFull = async (confirmedMetered = false) => {
    if (fullState === 'downloading' || fullDownloadingRef.current) return;
    // v1.18: the 68 MB model obeys Download-over like every
    // other large download. Cached model needs no network.
    if (!confirmedMetered && fullState !== 'ready') {
      const decision = decideDownload({
        pref: readDownloadOver(),
        status: await getNetworkStatus(),
        kind: 'model',
      });
      if (!decision.allowed) {
        if (decision.needsPrompt) setModelPrompt(true);
        else setFullState('failed');
        return;
      }
    }
    setModelPrompt(false);
    writeEngineTierChoice('full');
    setChoice('full');
    setFullState('downloading');
    setPercent(null);
    setFullNotSaved(false);
    fullDownloadingRef.current = true;
    const abort = new AbortController();
    fullAbortRef.current = abort;
    try {
      // Dynamic import: the engine adapter stays out of the
      // Settings bundle until the user actually picks Full.
      // Joining a load already in flight (reader idle warm, coach)
      // still reports progress and honours this signal: loadEngine
      // multiplexes progress to joiners and rejects a cancelled
      // joiner without killing the shared download for others.
      const { loadEngine } = await import('../lib/tilawa');
      const engine = await loadEngine({
        tier: 'full',
        signal: abort.signal,
        onProgress: (prog) => {
          if (aliveRef.current && !abort.signal.aborted) {
            setPercent(Math.round(prog.overallFraction * 100));
          }
        },
      });
      // Cancelled while joining a shared load that still resolved
      // for another caller: the user's cancel stands — do not mark
      // Full chosen/ready off a load they walked away from.
      if (abort.signal.aborted) {
        if (readEngineTierChoice() === 'full') writeEngineTierChoice('lite');
        if (aliveRef.current) {
          setChoice(readEngineTierChoice());
          setFullState('checking');
          void isFullModelCached().then((cached) => {
            if (aliveRef.current) setFullState(cached ? 'ready' : 'not-downloaded');
          });
        }
        return;
      }
      if (engine.downgraded || engine.effectiveTier !== 'full') {
        // The download failed and bundled Lite is serving. Revert
        // the persisted choice (unless the user already switched
        // back to Lite while it downloaded) and say so plainly.
        if (readEngineTierChoice() === 'full') writeEngineTierChoice('lite');
        if (aliveRef.current) {
          setChoice(readEngineTierChoice());
          setFullState('failed');
        }
        return;
      }
      if (aliveRef.current) {
        // Respect a switch back to Lite made during the download:
        // the model is ready either way, the choice is theirs.
        setChoice(readEngineTierChoice());
        setFullState('ready');
        setFullNotSaved(engine.storageDegraded);
      }
    } catch (err) {
      const cancelled =
        abort.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      if (readEngineTierChoice() === 'full') writeEngineTierChoice('lite');
      if (aliveRef.current) {
        setChoice(readEngineTierChoice());
        if (cancelled) {
          // A user cancel is not a failure: back to the honest
          // cached/not-downloaded state, no error copy.
          setFullState('checking');
          void isFullModelCached().then((cached) => {
            if (aliveRef.current) setFullState(cached ? 'ready' : 'not-downloaded');
          });
        } else {
          setFullState('failed');
        }
      }
    } finally {
      fullDownloadingRef.current = false;
      if (fullAbortRef.current === abort) fullAbortRef.current = null;
      if (aliveRef.current) setPercent(null);
    }
  };

  const fullSub =
    fullState === 'downloading'
      ? percent !== null
        ? t('set.modelFullDownloading').replace('{percent}', String(percent))
        : t('set.modelFullDownloadingPlain')
      : fullState === 'ready'
        ? fullNotSaved
          ? t('set.modelFullNotSaved')
          : t('set.modelFullReady')
        : fullState === 'not-downloaded' || fullState === 'failed'
          ? t('set.modelFullNotDownloaded')
          : undefined;

  return (
    <div className="mt-4">
      <Card>
        <div className="flex w-full flex-col gap-1 px-4 py-[14px]">
          <span className="text-[15px] font-semibold" style={{ color: INK }}>
            {t('set.model')}
          </span>
        </div>
        <Divider />
        <RadioRow
          label={t('studio.auto')}
          sub={t('set.modelNote')}
          selected={choice === 'auto'}
          onSelect={() => void chooseAuto()}
          testId="settings-model-auto"
        />
        <Divider />
        <RadioRow
          label={t('set.modelLite')}
          sub={t('set.modelLiteSub')}
          selected={choice === 'lite'}
          onSelect={chooseLite}
          testId="settings-model-lite"
        />
        <Divider />
        <RadioRow
          label={t('set.modelFull')}
          sub={fullSub}
          selected={choice === 'full'}
          onSelect={() => void chooseFull()}
          testId="settings-model-full"
        />
      </Card>
      {fullState === 'downloading' && (
        <button
          type="button"
          data-testid="model-download-cancel"
          onClick={cancelFullDownload}
          className="mt-2 min-h-12 rounded-full border border-[#D1D5DB] bg-white px-4 py-2 text-sm font-semibold text-[#111827]"
        >
          {t('common.cancel')}
        </button>
      )}
      {modelPrompt && (
        <div
          role="alertdialog"
          aria-label={t('dl.overMobileTitle')}
          className="mt-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2"
        >
          <p className="text-[13px] leading-relaxed text-[#374151]">
            {t('dl.modelMobileWarn').replace('{size}', formatBytes(FULL_MODEL_BYTES))}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="model-download-now"
              onClick={() => void chooseFull(true)}
              className="min-h-12 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white"
            >
              {t('dl.downloadNow')}
            </button>
            <button
              type="button"
              data-testid="model-wait-wifi"
              onClick={() => setModelPrompt(false)}
              className="min-h-12 rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827]"
            >
              {t('dl.waitWifi')}
            </button>
            <button
              type="button"
              data-testid="model-prompt-cancel"
              onClick={() => setModelPrompt(false)}
              className="min-h-12 rounded-full px-4 py-2 text-sm font-semibold text-[#6B7280]"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      {fullState === 'failed' && (
        <p
          role="status"
          className="mt-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[13px] font-semibold"
          style={{ color: '#92400E' }}
        >
          {t('set.modelFullFailed')}
        </p>
      )}
      <Note>{t('set.modelNote')}</Note>
    </div>
  );
}

export function RecitationScreen({
  onBack,
  detectMistakes,
  onToggleDetectMistakes,
}: {
  onBack: () => void;
  detectMistakes: boolean;
  onToggleDetectMistakes: (v: boolean) => void;
}) {
  const t = useT();
  return (
    <SubScreen title={t('set.recitation')} onBack={onBack}>
      <div className="mt-2 rounded-[12px] border border-[#E5E7EB] bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        <p className="text-[14px] font-bold" style={{ color: INK }}>
          {t('set.reciteWithMic')}
        </p>
        <p className="mt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
          {t('set.reciteWithMicNote')}
        </p>
      </div>
      <div className="mt-4">
        <Card>
          <ToggleRow
            label={t('set.detectMistakes')}
            sub={t('set.detectMistakesSub')}
            value={detectMistakes}
            onChange={onToggleDetectMistakes}
            testId="settings-detect-mistakes"
          />
        </Card>
        {!detectMistakes && <Note>{t('set.detectionOffNote2')}</Note>}
      </div>
      <div className="mt-4">
        <Card>
          <div className="flex w-full flex-col gap-1 px-4 py-[14px]">
            <span className="text-[15px] font-semibold" style={{ color: INK }}>
              {t('set.microphone')}
            </span>
            <span className="text-[13px] leading-snug" style={{ color: MUTED }}>
              {t('set.micAutoNote')}
            </span>
          </div>
        </Card>
        <Note>
          {t('set.micTestNoteA')}{' '}
          <Link href="/hifz/diagnostics" className="font-semibold underline">
            {t('set.diagnosticsLink')}
          </Link>{' '}
          {t('set.micTestNoteB')}
        </Note>
      </div>
      <div className="mt-4"><StudioButton /></div>
      <PlannerLaunch />
      <div className="mt-3"><DisplayButton /></div>
      <RecitationModelPicker />
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Listening                                                        */
/* ---------------------------------------------------------------- */

const PLAY_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75];

export function ListeningScreen({
  onBack,
  reciterId,
  onChooseReciter,
  playSpeed,
  onPlaySpeedChange,
  onOpenReciters,
}: {
  onBack: () => void;
  reciterId: number;
  onChooseReciter: (id: number) => void;
  playSpeed: number;
  onPlaySpeedChange: (v: number) => void;
  onOpenReciters: () => void;
}) {
  const t = useT();
  return (
    <SubScreen title={t('set.listening')} onBack={onBack}>
      <div className="mt-2 rounded-[12px] border border-[#E5E7EB] bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        <p className="text-[14px] font-bold" style={{ color: INK }}>
          {t('set.listenPassage')}
        </p>
        <p className="mt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
          {t('set.listenNote')}
        </p>
      </div>
      <div className="mt-4">
        <Card>
          <div className="flex w-full items-center gap-3 px-4 py-[14px]">
            <span className="settings-overflow-wrap min-w-0 flex-1 text-[15px]" style={{ color: INK }}>
              {t('set.reciterRow')}
            </span>
            <select
              value={reciterId}
              onChange={(e) => onChooseReciter(Number(e.target.value))}
              aria-label={t('set.reciterAria')}
              data-testid="settings-listening-reciter"
              className="min-h-12 max-w-[170px] shrink-0 rounded-lg border border-[#D1D5DB] bg-white px-2 py-1.5 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
              style={{ color: INK }}
            >
              {RECITERS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <Divider />
          <ChevronRow label={t('set.recitersRow')} sub={t('set.seeAllReciters')} onClick={onOpenReciters} />
        </Card>
        <Note>{t('set.reciterVoiceNote')}</Note>
      </div>
      <div className="mt-4">
        <Card>
          <div className="px-4 py-[14px]">
            <p className="text-[15px]" style={{ color: INK }}>
              {t('set.playSpeed')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('set.playSpeed')}>
              {PLAY_SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={playSpeed === s}
                  data-testid={`settings-play-speed-${s}`}
                  onClick={() => onPlaySpeedChange(s)}
                  className="min-h-12 min-w-[52px] rounded-full px-3 text-[13px] font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
                  style={
                    playSpeed === s
                      ? { backgroundColor: '#15803D', color: '#FFFFFF' }
                      : { backgroundColor: '#F3F4F6', color: INK }
                  }
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>
        </Card>
        <Note>{t('set.speedNote')}</Note>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Reciters                                                         */
/* ---------------------------------------------------------------- */

export function RecitersScreen({
  onBack,
  reciterId,
  onChooseReciter,
}: {
  onBack: () => void;
  reciterId: number;
  onChooseReciter: (id: number) => void;
}) {
  const t = useT();
  return (
    <SubScreen title={t('set.recitersRow')} onBack={onBack}>
      <p className="mt-2 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
        {t('set.available')}
      </p>
      <div className="mt-2">
        <Card>
          {RECITERS.map((r, i) => (
            <div key={r.id}>
              {i > 0 && <Divider />}
              <RadioRow
                label={r.name}
                selected={reciterId === r.id}
                onSelect={() => onChooseReciter(r.id)}
                testId={`settings-reciter-${r.id}`}
              />
            </div>
          ))}
        </Card>
        <Note>{t('set.reciterVoiceNote')}</Note>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Hidden Verses                                                    */
/* ---------------------------------------------------------------- */

export function HiddenVersesScreen({
  onBack,
  hideVerses,
  onToggleHideVerses,
  hideMarkers,
  onToggleHideMarkers,
}: {
  onBack: () => void;
  hideVerses: boolean;
  onToggleHideVerses: () => void;
  hideMarkers: boolean;
  onToggleHideMarkers: (v: boolean) => void;
}) {
  const t = useT();
  const [hideOption, setHideOption] = useState<HideOption>(() => readStudioPrefs().hide);
  const [reveal, setReveal] = useState<boolean>(() => readStudioPrefs().reveal);
  return (
    <SubScreen title={t('set.hiddenVersesRow')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          <ToggleRow
            label={t('set.hideVerses')}
            sub={t('set.hideVersesHint')}
            value={hideVerses}
            onChange={() => onToggleHideVerses()}
            testId="settings-hide-verses"
          />
          <Divider />
          <ToggleRow
            label={t('set.hideAyahMarkers')}
            sub={t('set.hideMarkersSub')}
            value={hideMarkers}
            onChange={onToggleHideMarkers}
            testId="settings-hide-markers"
          />
        </Card>
        <div className="mt-4">
          <Card>
            {([['all', 'studio.all'], ['alternate', 'studio.alternate'], ['first', 'studio.first'],
              ['letter', 'studio.letter'], ['weak', 'studio.weak'], ['ayah', 'common.ayahCap'],
              ['pick', 'studio.pick']] as Array<[HideOption, string]>).map(([v, label], i) => (
              <div key={v}>
                {i > 0 && <Divider />}
                <RadioRow label={t(label)} selected={hideOption === v}
                  onSelect={() => { setHideOption(v); saveStudioPrefs({ hide: v }); }}
                  testId={`settings-hide-option-${v}`} />
              </div>
            ))}
            <Divider />
            <ToggleRow label={t('studio.reveal')} value={reveal}
              onChange={(v) => { setReveal(v); saveStudioPrefs({ reveal: v }); }}
              testId="settings-hide-reveal" />
          </Card>
        </div>
        <Note>
          {t('set.hiddenVersesNote')}
        </Note>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Marking                                                          */
/* ---------------------------------------------------------------- */

export function MarkingScreen({
  onBack,
  tajweedOn,
  onToggleTajweed,
  highlightMistakes,
  onToggleHighlightMistakes,
  colorSimilar,
  onToggleColorSimilar,
}: {
  onBack: () => void;
  tajweedOn: boolean;
  onToggleTajweed: (v: boolean) => void;
  highlightMistakes: boolean;
  onToggleHighlightMistakes: (v: boolean) => void;
  colorSimilar: boolean;
  onToggleColorSimilar: (v: boolean) => void;
}) {
  const t = useT();
  return (
    <SubScreen title={t('set.markingRow')} onBack={onBack}>
      <div className="mt-2">
        <p className="px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('common.tajweed')}
        </p>
        <div className="mt-2">
          <Card>
            <ToggleRow
              label={t('set.tajweedColors')}
              sub={t('set.tajweedSub')}
              value={tajweedOn}
              onChange={onToggleTajweed}
              testId="settings-tajweed-colors"
            />
          </Card>
        </div>
        <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('rb.common.mistakes')}
        </p>
        <div className="mt-2">
          <Card>
            <ToggleRow
              label={t('set.highlightMistakes')}
              sub={t('set.highlightMistakesSub')}
              value={highlightMistakes}
              onChange={onToggleHighlightMistakes}
              testId="settings-highlight-mistakes"
            />
          </Card>
        </div>
        <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.similarPhrases')}
        </p>
        <div className="mt-2">
          <Card>
            <ToggleRow
              label={t('set.colorSimilar')}
              sub={t('set.colorSimilarHint')}
              value={colorSimilar}
              onChange={onToggleColorSimilar}
              testId="settings-color-similar"
            />
          </Card>
          <Note>
            {t('set.similarNote')}
          </Note>
        </div>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Language                                                         */
/* ---------------------------------------------------------------- */

export function LanguageScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [selected, setSelected] = useState(() => {
    try {
      return loadSettings().language ?? 'en';
    } catch {
      return 'en';
    }
  });
  const choose = (code: string) => {
    setSelected(code);
    setUiLocale(code);
  };
  return (
    <SubScreen title={t('set.language')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          {SUPPORTED_LOCALES.map((l, i) => (
            <div key={l.code}>
              {i > 0 && <Divider />}
              <RadioRow
                label={l.name}
                selected={selected === l.code}
                onSelect={() => choose(l.code)}
                testId={`settings-language-${l.code}`}
              />
            </div>
          ))}
        </Card>
        <Note>
          {t('set.languageHint')}
        </Note>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Theme                                                            */
/* ---------------------------------------------------------------- */

const THEME_OPTIONS: { id: StoredTheme; labelKey: string; subKey: string }[] = [
  { id: 'auto', labelKey: 'set.themeAuto', subKey: 'set.themeAutoSub' },
  { id: 'light', labelKey: 'set.themeLight', subKey: 'set.themeLightSub' },
  { id: 'dark', labelKey: 'set.themeDark', subKey: 'set.themeDarkSub' },
  /* v1.7 (item 35): sepia was offered only in the standalone
     /hifz/settings picker, not here — the theme the user actually
     reaches from the reader. Same row pattern as the other three;
     the stored value, pre-paint script and CSS already supported it. */
  { id: 'sepia', labelKey: 'set.themeSepia', subKey: 'set.themeSepiaSub' },
];

export function ThemeScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [stored, setStored] = useState<StoredTheme>(() => getStoredTheme());
  useEffect(() => {
    const sync = () => setStored(getStoredTheme());
    sync();
    window.addEventListener(READER_THEME_EVENT, sync);
    return () => window.removeEventListener(READER_THEME_EVENT, sync);
  }, []);
  const choose = (t: StoredTheme) => {
    // setUiTheme persists + applies to the document + re-renders the
    // translated UI; applyReaderTheme (no persist) dispatches the
    // reader event and arms the system listener for 'auto'. Both
    // write the same document key, so the two theme paths agree.
    saveDisplayPrefs({ theme: 'original', before: t });
    setUiTheme(t);
    applyReaderTheme(t, false);
    setStored(t);
  };
  return (
    <SubScreen title={t('set.theme')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          {THEME_OPTIONS.map((o, i) => (
            <div key={o.id}>
              {i > 0 && <Divider />}
              <RadioRow
                label={t(o.labelKey)}
                sub={t(o.subKey)}
                selected={stored === o.id}
                onSelect={() => choose(o.id)}
                testId={`settings-theme-${o.id}`}
              />
            </div>
          ))}
        </Card>
        <div className="mt-3"><DisplayButton /></div>
        <Note>
          {getReaderTheme() === 'dark'
            ? t('set.themeNowDark')
            : getReaderTheme() === 'sepia'
              ? t('set.themeNowSepia')
              : t('set.themeNowLight')}
        </Note>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Sounds & Haptics                                                 */
/* ---------------------------------------------------------------- */

/** The sound-effect picker: ONLY the app's own synthesised effects
 *  (see lib/sounds.ts) — every row plays for real, and each row has
 *  a Preview button so the user can hear it before picking it. */
export function SoundEffectPicker({
  value,
  onChange,
  testIdPrefix,
}: {
  value: SoundEffectId;
  onChange: (id: SoundEffectId) => void;
  testIdPrefix: string;
}) {
  const t = useT();
  return (
    <div className="px-4 py-[14px]">
      <p className="text-[15px]" style={{ color: INK }}>
        {t('set.soundEffect')}
      </p>
      <div className="mt-2 flex flex-col">
        {SOUND_EFFECTS.map((s, i) => (
          <div key={s.id}>
            {i > 0 && <div className="ml-0 mr-0 border-t border-[#EFEFEF]" />}
            <div className="flex items-center gap-3 py-2">
              <button
                type="button"
                onClick={() => onChange(s.id)}
                aria-pressed={value === s.id}
                data-testid={`${testIdPrefix}-${s.id}`}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px]" style={{ color: INK }}>
                    {t(s.nameKey)}
                  </span>
                  <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
                    {t(s.blurbKey)}
                  </span>
                </span>
                {value === s.id && <IconCheck />}
              </button>
              <button
                type="button"
                onClick={() => playSoundEffect(s.id)}
                aria-label={t('set.previewNamed').replace('{name}', t(s.nameKey))}
                data-testid={`${testIdPrefix}-preview-${s.id}`}
                className="shrink-0 rounded-full border border-[#D1D5DB] px-3 py-1.5 text-[12px] font-bold"
                style={{ color: INK }}
              >
                {t('set.preview')}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function loadSoundPrefs(): {
  mistakeSound: boolean;
  mistakeSoundEffect: SoundEffectId;
  mistakeVibrate: boolean;
  sessionSound: boolean;
  sessionVibrate: boolean;
  droppedSound: boolean;
  droppedVibrate: boolean;
  testSound: boolean;
  testSoundEffect: SoundEffectId;
  testVibrate: boolean;
} {
  try {
    const s = loadSettings();
    return {
      mistakeSound: s.mistakeSound !== false,
      mistakeSoundEffect: s.mistakeSoundEffect ?? 'chime',
      mistakeVibrate: s.mistakeVibrate !== false,
      sessionSound: s.sessionSound !== false,
      sessionVibrate: s.sessionVibrate !== false,
      droppedSound: s.droppedSound !== false,
      droppedVibrate: s.droppedVibrate !== false,
      testSound: s.testSound !== false,
      testSoundEffect: s.testSoundEffect ?? 'chime',
      testVibrate: s.testVibrate !== false,
    };
  } catch {
    return {
      mistakeSound: true,
      mistakeSoundEffect: 'chime',
      mistakeVibrate: true,
      sessionSound: true,
      sessionVibrate: true,
      droppedSound: true,
      droppedVibrate: true,
      testSound: true,
      testSoundEffect: 'chime',
      testVibrate: true,
    };
  }
}

function saveSoundPrefs(patch: Partial<ReturnType<typeof loadSoundPrefs>>): void {
  try {
    saveSettings({ ...loadSettings(), ...patch });
  } catch {
    /* storage unavailable — the choice still applies this session */
  }
}

export function MistakeFeedbackScreen({
  onBack,
  onOpenRecitation,
}: {
  onBack: () => void;
  onOpenRecitation: () => void;
}) {
  const t = useT();
  const [prefs, setPrefs] = useState(loadSoundPrefs);
  const [detectMistakes, setDetectMistakes] = useState(() => {
    try {
      return loadSettings().detectMistakes !== false;
    } catch {
      return true;
    }
  });
  // Re-read when returning from the Recitation screen (the screen
  // remounts on every push, so this runs on each visit).
  useEffect(() => {
    setDetectMistakes(() => {
      try {
        return loadSettings().detectMistakes !== false;
      } catch {
        return true;
      }
    });
  }, []);
  const patch = (p: Partial<typeof prefs>) => {
    setPrefs((prev) => ({ ...prev, ...p }));
    saveSoundPrefs(p);
  };
  return (
    <SubScreen title={t('set.mistakeFeedback')} onBack={onBack}>
      {!detectMistakes && (
        <div className="mt-2 rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3">
          <p className="text-[14px] font-bold" style={{ color: '#92400E' }}>
            {t('set.mistakeDisabled')}
          </p>
          <p className="mt-1 text-[13px] leading-snug" style={{ color: '#92400E' }}>
            {t('set.turnDetectionOn')}
          </p>
          <button
            type="button"
            onClick={onOpenRecitation}
            data-testid="settings-mistake-feedback-open-recitation"
            className="mt-3 h-10 rounded-full bg-[#15803D] px-5 text-[13px] font-bold text-white"
          >
            {t('set.openRecitation')}
          </button>
        </div>
      )}
      <div className="mt-4">
        <p className="px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.sound')}
        </p>
        <div className="mt-2">
          <Card>
            <ToggleRow
              label={t('set.playSound')}
              sub={t('set.mistakeSoundHint')}
              value={prefs.mistakeSound}
              onChange={(v) => patch({ mistakeSound: v })}
              testId="settings-mistake-sound"
            />
            {prefs.mistakeSound && (
              <>
                <Divider />
                <SoundEffectPicker
                  value={prefs.mistakeSoundEffect}
                  onChange={(id) => patch({ mistakeSoundEffect: id })}
                  testIdPrefix="settings-mistake-effect"
                />
              </>
            )}
          </Card>
        </div>
        <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.haptic')}
        </p>
        <div className="mt-2">
          <Card>
            <ToggleRow
              label={t('set.vibrateDevice')}
              sub={t('set.mistakeVibrateHint')}
              value={prefs.mistakeVibrate}
              onChange={(v) => patch({ mistakeVibrate: v })}
              testId="settings-mistake-vibrate"
            />
          </Card>
        </div>
      </div>
    </SubScreen>
  );
}

export function SessionStartStopScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [prefs, setPrefs] = useState(loadSoundPrefs);
  const patch = (p: Partial<typeof prefs>) => {
    setPrefs((prev) => ({ ...prev, ...p }));
    saveSoundPrefs(p);
  };
  return (
    <SubScreen title={t('set.sessionStartStop')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          <ToggleRow
            label={t('set.playSound')}
            sub={t('set.sessionSoundHint')}
            value={prefs.sessionSound}
            onChange={(v) => patch({ sessionSound: v })}
            testId="settings-session-sound"
          />
          <Divider />
          <ToggleRow
            label={t('set.vibrateDevice')}
            sub={t('set.sessionVibrateHint')}
            value={prefs.sessionVibrate}
            onChange={(v) => patch({ sessionVibrate: v })}
            testId="settings-session-vibrate"
          />
        </Card>
        <Note>
          {t('set.sessionNote')}
        </Note>
      </div>
    </SubScreen>
  );
}

export function DroppedConnectionScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [prefs, setPrefs] = useState(loadSoundPrefs);
  const patch = (p: Partial<typeof prefs>) => {
    setPrefs((prev) => ({ ...prev, ...p }));
    saveSoundPrefs(p);
  };
  return (
    <SubScreen title={t('set.droppedConnection')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          <ToggleRow
            label={t('set.playSound')}
            sub={t('set.droppedSoundHint')}
            value={prefs.droppedSound}
            onChange={(v) => patch({ droppedSound: v })}
            testId="settings-dropped-sound"
          />
          <Divider />
          <ToggleRow
            label={t('set.vibrateDevice')}
            sub={t('set.droppedVibrateHint')}
            value={prefs.droppedVibrate}
            onChange={(v) => patch({ droppedVibrate: v })}
            testId="settings-dropped-vibrate"
          />
        </Card>
        <Note>
          {t('set.droppedNote')}
        </Note>
      </div>
    </SubScreen>
  );
}

export function TestingModeScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [prefs, setPrefs] = useState(loadSoundPrefs);
  const patch = (p: Partial<typeof prefs>) => {
    setPrefs((prev) => ({ ...prev, ...p }));
    saveSoundPrefs(p);
  };
  // Test defaults (2026-11-26): the same three choices the test setup
  // screen offers, read from / written to the shared store — a change
  // here shows up in the next test, and vice versa.
  const [testSettings, setTestSettings] = useState(loadTestSettings);
  const patchTest = (p: Partial<typeof testSettings>) => {
    setTestSettings(saveTestSettings(p));
  };
  return (
    <SubScreen title={t('set.testingModeRow')} onBack={onBack}>
      <div className="mt-2">
        <p className="px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.questions')}
        </p>
        <div className="mt-2">
          <Card>
            {TEST_QUESTION_COUNTS.map((n, i) => (
              <div key={n}>
                {i > 0 && <Divider />}
                <RadioRow
                  label={t('test.questionsCount').replace('{n}', String(n))}
                  sub={
                    n === 5
                      ? t('set.testQuick')
                      : n === 10
                        ? t('set.testSteady')
                        : t('set.testFull')
                  }
                  selected={testSettings.questionCount === n}
                  onSelect={() => patchTest({ questionCount: n })}
                  testId={`settings-test-questions-${n}`}
                />
              </div>
            ))}
          </Card>
        </div>
        <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.questionLength')}
        </p>
        <div className="mt-2">
          <Card>
            {(['short', 'medium', 'long'] as const).map((l, i) => (
              <div key={l}>
                {i > 0 && <Divider />}
                <RadioRow
                  label={t('set.lengthLabel').replace('{len}', t(l === 'short' ? 'set.lengthShort' : l === 'medium' ? 'set.lengthMedium' : 'set.lengthLong')).replace('{n}', String(TEST_LINE_PRESETS[l]))}
                  sub={
                    l === 'short'
                      ? t('set.aboutAyah1')
                      : l === 'medium'
                        ? t('set.aboutAyah3')
                        : t('set.aboutAyah7')
                  }
                  selected={testSettings.questionLines === TEST_LINE_PRESETS[l]}
                  onSelect={() => patchTest({ questionLines: TEST_LINE_PRESETS[l] })}
                  testId={`settings-test-length-${l}`}
                />
              </div>
            ))}
            <Divider />
            <div className="flex items-center gap-3 px-4 py-[14px]">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px]" style={{ color: INK }}>
                  {t('set.exactLength')}
                </span>
                <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
                  {t('set.exactLengthNote')
                    .replace('{lines}', testSettings.questionLines === 1 ? t('common.lineOne') : t('common.linesN').replace('{n}', String(testSettings.questionLines)))
                    .replace('{ayahs}', ayahsForLines(testSettings.questionLines) === 1 ? t('common.ayahOne') : t('common.ayahsN').replace('{n}', String(ayahsForLines(testSettings.questionLines))))}
                </span>
              </span>
              <input
                type="range"
                min={1}
                max={15}
                value={testSettings.questionLines}
                onChange={(e) =>
                  patchTest({
                    questionLines: Math.min(15, Math.max(1, Number(e.target.value) || 1)),
                  })
                }
                aria-label={t('set.questionLengthAria')}
                data-testid="settings-test-lines-slider"
                className="w-28 shrink-0"
                style={{ accentColor: '#15803D' }}
              />
            </div>
          </Card>
        </div>
        <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.timeLimit')}
        </p>
        <div className="mt-2">
          <Card>
            {TEST_TIME_LIMITS.map((m, i) => (
              <div key={m}>
                {i > 0 && <Divider />}
                <RadioRow
                  label={m === 0 ? t('set.noTimeLimit') : `${m} ${t('common.minutes')}`}
                  sub={
                    m === 0
                      ? t('set.testRunsUntil')
                      : t('set.testEndsTime')
                  }
                  selected={testSettings.timeLimitMinutes === m}
                  onSelect={() => patchTest({ timeLimitMinutes: m })}
                  testId={`settings-test-timelimit-${m}`}
                />
              </div>
            ))}
          </Card>
        </div>
        <Note>
          {t('set.testRememberedNote')}
        </Note>
        <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.sound')}
        </p>
        <div className="mt-2">
          <Card>
            <ToggleRow
              label={t('set.playSound')}
              sub={t('set.testSoundSub')}
              value={prefs.testSound}
              onChange={(v) => patch({ testSound: v })}
              testId="settings-test-sound"
            />
            {prefs.testSound && (
              <>
                <Divider />
                <SoundEffectPicker
                  value={prefs.testSoundEffect}
                  onChange={(id) => patch({ testSoundEffect: id })}
                  testIdPrefix="settings-test-effect"
                />
              </>
            )}
          </Card>
        </div>
        <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
          {t('set.haptic')}
        </p>
        <div className="mt-2">
          <Card>
            <ToggleRow
              label={t('set.vibrateDevice')}
              sub={t('set.testVibrateSub')}
              value={prefs.testVibrate}
              onChange={(v) => patch({ testVibrate: v })}
              testId="settings-test-vibrate"
            />
          </Card>
        </div>
        <Note>
          {t('set.startTestNote')}
        </Note>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Downloads — Translations & Tafsir                                */
/* ---------------------------------------------------------------- */

/** One expandable language group of catalogue entries. */
function CatalogueGroup({
  lang,
  count,
  noun,
  expanded,
  onToggle,
  children,
}: {
  lang: string;
  count: number;
  noun: 'translation' | 'tafsir';
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex min-h-12 w-full items-center gap-3 px-4 py-[14px] text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#15803D]"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px]" style={{ color: INK }}>
            {lang}
          </span>
          <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
            {tPlural(noun === 'translation' ? 'set.translationCount' : 'set.tafsirCount', count)}
          </span>
        </span>
        <span
          className="text-[18px] font-bold transition-transform"
          style={{ color: MUTED, transform: expanded ? 'rotate(45deg)' : 'none' }}
          aria-hidden="true"
        >
          +
        </span>
      </button>
      {expanded && <div className="border-t border-[#EFEFEF]">{children}</div>}
    </div>
  );
}

export function TranslationsScreen({
  onBack,
  translationId,
  onSelectTranslation,
}: {
  onBack: () => void;
  translationId: number;
  onSelectTranslation: (id: number) => void;
}) {
  const t = useT();
  const uiLocale = useUiLocale();
  const groups = useMemo(() => groupByLanguage(TRANSLATIONS), []);
  const langCount = useMemo(() => new Set(TRANSLATIONS.map((t) => t.lang)).size, []);
  const currentLang = TRANSLATIONS.find((t) => t.id === translationId)?.lang ?? 'English';
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([currentLang]));
  // v1.24: app-only wording — translation text needs a connection
  // each time a surah opens (no website service-worker cache here).
  const toggleGroup = (lang: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(lang)) next.delete(lang);
      else next.add(lang);
      return next;
    });
  };
  return (
    <SubScreen title={t('set.translationsRow')} onBack={onBack}>
      <p className="mt-2 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
        {t('set.selected')}
      </p>
      <div className="mt-2">
        <Card>
          <SummaryRow
            label={translationName(translationId)}
            sub={t('set.translationSub')}
            testId={`settings-translation-${translationId}`}
          />
        </Card>
      </div>
      <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
        {t('set.available')}
      </p>
      <div className="mt-2">
        <Card>
          {groups.map((g, gi) => (
            <div key={g.lang}>
              {gi > 0 && <div className="ms-12 me-4 border-t border-[#EFEFEF]" />}
              <CatalogueGroup
                lang={localizedCatalogueLang(g.lang, localeTag(uiLocale))}
                count={g.items.length}
                noun="translation"
                expanded={expanded.has(g.lang)}
                onToggle={() => toggleGroup(g.lang)}
              >
                {g.items.map((t) => (
                  <div key={t.id} className="ps-4">
                    <RadioRow
                      label={t.name}
                      selected={translationId === t.id}
                      onSelect={() => onSelectTranslation(t.id)}
                      testId={`settings-translation-${t.id}`}
                    />
                  </div>
                ))}
              </CatalogueGroup>
            </div>
          ))}
        </Card>
        <Note>
          {t('set.translationsNote').replace('{n}', String(TRANSLATIONS.length)).replace('{langs}', String(langCount))}
        </Note>
      </div>
    </SubScreen>
  );
}

export function TafsirScreen({
  onBack,
  tafsirId,
  onSelectTafsir,
}: {
  onBack: () => void;
  tafsirId: number;
  onSelectTafsir: (id: number) => void;
}) {
  const t = useT();
  const uiLocale = useUiLocale();
  const groups = useMemo(() => groupByLanguage(TAFSIRS), []);
  const langCount = useMemo(() => new Set(TAFSIRS.map((t) => t.lang)).size, []);
  const currentLang = TAFSIRS.find((t) => t.id === tafsirId)?.lang ?? 'English';
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([currentLang]));
  const toggleGroup = (lang: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(lang)) next.delete(lang);
      else next.add(lang);
      return next;
    });
  };
  return (
    <SubScreen title={t('set.tafsirRow')} onBack={onBack}>
      <p className="mt-2 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
        {t('set.selected')}
      </p>
      <div className="mt-2">
        <Card>
          <SummaryRow
            label={tafsirName(tafsirId)}
            sub={t('set.tafsirSub')}
            testId={`settings-tafsir-${tafsirId}`}
          />
        </Card>
      </div>
      <p className="mt-4 px-1.5 text-[13px] font-bold" style={{ color: INK }}>
        {t('set.available')}
      </p>
      <div className="mt-2">
        <Card>
          {groups.map((g, gi) => (
            <div key={g.lang}>
              {gi > 0 && <div className="ms-12 me-4 border-t border-[#EFEFEF]" />}
              <CatalogueGroup
                lang={localizedCatalogueLang(g.lang, localeTag(uiLocale))}
                count={g.items.length}
                noun="tafsir"
                expanded={expanded.has(g.lang)}
                onToggle={() => toggleGroup(g.lang)}
              >
                {g.items.map((t) => (
                  <div key={t.id} className="ps-4">
                    <RadioRow
                      label={t.name}
                      selected={tafsirId === t.id}
                      onSelect={() => onSelectTafsir(t.id)}
                      testId={`settings-tafsir-${t.id}`}
                    />
                  </div>
                ))}
              </CatalogueGroup>
            </div>
          ))}
        </Card>
        <Note>
          {t('set.tafsirsNote').replace('{n}', String(TAFSIRS.length)).replace('{langs}', String(langCount))}
        </Note>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Reminders                                                        */
/* ---------------------------------------------------------------- */

export function RemindersScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [enabled, setEnabled] = useState(() => {
    try {
      return loadSettings().streakReminder === true;
    } catch {
      return false;
    }
  });
  const [time, setTime] = useState(() => {
    try {
      const stored = loadSettings().streakReminderTime;
      return isValidReminderTime(stored) ? stored : '19:00';
    } catch {
      return '19:00';
    }
  });
  const [permission, setPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const save = (nextEnabled: boolean, nextTime: string) => {
    try {
      const s = loadSettings();
      saveSettings({ ...s, streakReminder: nextEnabled, streakReminderTime: nextTime });
    } catch {
      /* storage unavailable — the choice still applies this session */
    }
    try {
      window.dispatchEvent(new Event('ili-reminders-changed'));
    } catch {
      /* no window */
    }
  };
  const toggle = async (v: boolean) => {
    if (v && typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const p = await Notification.requestPermission();
        setPermission(p);
      } catch {
        // Permission prompt failed: surface the localized denied
        // note below instead of an unhandled rejection.
        setPermission('denied');
      }
    }
    setEnabled(v);
    save(v, time);
  };
  const changeTime = (v: string) => {
    // HH:MM validation (v1.28): an invalid/partial time is never saved.
    if (!isValidReminderTime(v)) return;
    setTime(v);
    save(enabled, v);
  };
  return (
    <SubScreen title={t('set.reminders')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          <ToggleRow
            label={t('set.streakReminder')}
            sub={t('set.streakReminderSub')}
            value={enabled}
            onChange={(v) => void toggle(v)}
            testId="settings-streak-reminder"
          />
          {enabled && (
            <>
              <Divider />
              <div className="flex w-full items-center gap-3 px-4 py-[14px]">
                <span className="min-w-0 flex-1 text-[15px]" style={{ color: INK }}>
                  {t('set.remindMeAt')}
                </span>
                <input
                  type="time"
                  value={time}
                  onChange={(e) => changeTime(e.target.value)}
                  aria-label={t('set.streakReminderTime')}
                  data-testid="settings-streak-reminder-time"
                  className="min-h-12 shrink-0 rounded-lg border border-[#D1D5DB] bg-white px-2 py-1.5 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
                  style={{ color: INK }}
                />
              </div>
            </>
          )}
        </Card>
        {enabled && permission === 'denied' && (
          <Note>
            {t('set.notifBlockedNote')}
          </Note>
        )}
        {enabled && permission !== 'denied' && (
          <Note>
            {t('set.reminderOpenNote')}
          </Note>
        )}
        {!enabled && (
          <Note>
            {t('set.perGoalReminderNote')}
          </Note>
        )}
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Mushaf Layout (full screen — replaces the Phase 1 sheet)        */
/* ---------------------------------------------------------------- */

function IconDocLines() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" aria-hidden="true">
      <path d="M6 3.5h9.5L19.5 7.5v13H6V3.5Z" style={{ fill: INK }} />
      <path d="M14.5 3.5v4.5h5" fill="#FFFFFF" opacity="0.85" />
      <path d="M9 12h6M9 15h6" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
function IconTranslate() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" aria-hidden="true">
      <path
        d="M4 5.5h9l-1.2 2.6M6.6 8.1 9.5 14l.9-2M5.4 11.5h5.4M13.5 5.5h6M16.5 5.5v3.2c0 2.6-1.4 4.6-3.4 5.3M15 8.5c.8 1.8 2 3.6 3.6 4.9"
        fill="none"
        style={{ stroke: INK }}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="18.2" y="19.5" fontSize="8.5" fontWeight="700" style={{ fill: INK }} textAnchor="middle">
        A
      </text>
    </svg>
  );
}

/** No recordings yet — shared empty set so the preview frame never
 *  allocates a new one per render. */
const EMPTY_SET: ReadonlySet<string> = new Set<string>();

export function MushafLayoutScreen({
  onBack,
  layoutMode,
  onSelectLayout,
  pageFlow,
  onSelectPageFlow,
  onOpenMushafType,
  page,
  pageVerses,
  script,
  tajweedOn,
  linesPerPage,
  onSelectLines,
  translationId,
}: {
  onBack: () => void;
  layoutMode: ReaderLayoutMode;
  onSelectLayout: (m: ReaderLayoutMode) => void;
  pageFlow?: PageFlow;
  onSelectPageFlow?: (f: PageFlow) => void;
  /** Opens the Mushaf Type screen (fourth refinement) on top of this
   *  screen — back returns here, then to Settings. */
  onOpenMushafType: () => void;
  /** The mushaf page the reader is on — the preview shows this page. */
  page: number;
  pageVerses: MushafVerse[] | null;
  script: QuranScript;
  tajweedOn: boolean;
  /** Lines per page (Settings only, v1.14): 13/15/16, default 15. */
  linesPerPage?: MushafLinesPerPage;
  onSelectLines?: (lines: MushafLinesPerPage) => void;
  /** Selected translator (v1.28): the Translation option subtitle
   *  names the actual pick, never a hard-coded Khattab. */
  translationId?: number;
}) {
  const t = useT();
  const options: {
    id: ReaderLayoutMode;
    title: string;
    sub: string;
    icon: () => React.ReactNode;
  }[] = [
    { id: 'text', title: t('set.mushafPageOpt'), sub: t('set.mushafPageOptSub'), icon: IconDocLines },
    {
      id: 'translation',
      title: t('set.translationOpt'),
      sub: translationName(translationId ?? DEFAULT_TRANSLATION_ID),
      icon: IconTranslate,
    },
  ];
  return (
    <SubScreen title={t('set.mushafLayoutRow')} onBack={onBack}>
      {/* MUSHAF LAYOUT AND FONT — opens the Mushaf Type screen.
          First on the screen in v1.45 (it was below Page Flow). */}
      <div className="mb-3" data-open-editions>
        <Card>
          <ChevronRow
            label={t('set.mushafLayoutFont')}
            sub={t('set.chooseMushafSub')}
            onClick={onOpenMushafType}
          />
        </Card>
      </div>
      {/* "Switch Reading Layout" banner (our own words). Hidden in
          the reader's quick-layout sheet via data-layout-explainer. */}
      <div data-layout-explainer className="mt-2 rounded-[12px] border border-[#E5E7EB] bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        <p className="text-[14px] font-bold" style={{ color: INK }}>
          {t('set.switchLayout')}
        </p>
        <p className="mt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
          {t('set.switchLayoutNote')}
        </p>
      </div>

      <p className="mt-4 px-1 text-[13px] font-bold uppercase tracking-wide" style={{ color: INK }}>
        {t('set.readingLayout')}
      </p>
      <div className="mt-2 space-y-3" role="radiogroup" aria-label={t('set.readingLayout')}>
        {options.map((opt) => {
          const selected = layoutMode === opt.id;
          const Icon = opt.icon;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`settings-layout-${opt.id}`}
              onClick={() => onSelectLayout(opt.id)}
              className="flex min-h-12 w-full items-center gap-3 rounded-[12px] bg-white px-4 py-3.5 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
              style={{
                border: selected ? '2px solid var(--reader-ink)' : '1px solid var(--reader-hairline)',
              }}
            >
              <Icon />
              <span className="min-w-0 flex-1">
                <span className="settings-overflow-wrap block text-[17px] font-semibold leading-tight" style={{ color: INK }}>
                  {opt.title}
                </span>
                <span className="settings-overflow-wrap block text-[14px] leading-snug" style={{ color: MUTED }}>
                  {opt.sub}
                </span>
              </span>
              <span
                aria-hidden="true"
                className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full"
                style={{ border: selected ? '2px solid var(--reader-ink)' : '2px solid var(--reader-hairline)' }}
              >
                {selected && <span className="h-[10px] w-[10px] rounded-full bg-[#111827]" />}
              </span>
            </button>
          );
        })}
      </div>

      {/* PAGE FLOW (v1.19): continuous scroll is the default;
          one page at a time is a selectable option, never
          auto-selected, no badge. Applies to the Mushaf Page
          layout; Translation always scrolls. */}
      <p className="mt-4 px-1 text-[13px] font-bold uppercase tracking-wide" style={{ color: INK }}>
        {t('set.pageFlow')}
      </p>
      <div className="mt-2">
        <Card>
          <RadioRow
            label={t('set.continuousScroll')}
            sub={t('set.continuousScrollSub')}
            selected={(pageFlow ?? readPageFlow()) === 'continuous'}
            onSelect={() => {
              if (onSelectPageFlow) onSelectPageFlow('continuous');
              else writePageFlow('continuous');
            }}
            testId="settings-page-flow-continuous"
          />
          <Divider />
          <RadioRow
            label={t('set.onePageAtTime')}
            sub={t('set.onePageAtTimeSub')}
            selected={(pageFlow ?? readPageFlow()) === 'page'}
            onSelect={() => {
              if (onSelectPageFlow) onSelectPageFlow('page');
              else writePageFlow('page');
            }}
            testId="settings-page-flow-page"
          />
        </Card>
      </div>

      {/* LINES PER PAGE (v1.14, Settings only): 13/15/16 complete
          printed pages. 15 is the default for every script; 13 and
          16 are the real Indo-Pak prints — Madani is a real 15-line
          print only, so picking 13/16 opens the Indo-Pak mushaf.
          The open mushaf changes at once (same ayah). */}
      <p className="mt-4 px-1 text-[13px] font-bold uppercase tracking-wide" style={{ color: INK }}>
        {t('set.linesPerPage')}
      </p>
      <div className="mt-2 flex gap-2" role="radiogroup" aria-label={t('set.linesPerPage')}>
        {([13, 15, 16] as MushafLinesPerPage[]).map((n) => {
          const selected = (linesPerPage ?? 15) === n;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`settings-lines-${n}`}
              onClick={() => onSelectLines?.(n)}
              className="min-h-12 flex-1 rounded-[12px] px-3 py-2.5 text-[15px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
              style={{
                color: selected ? '#FFFFFF' : INK,
                backgroundColor: selected ? 'var(--reader-ink)' : '#FFFFFF',
                border: selected ? '2px solid var(--reader-ink)' : '1px solid var(--reader-hairline)',
              }}
            >
              {t('set.linesCount').replace('{n}', String(n))}
            </button>
          );
        })}
      </div>
      <p className="mt-2 px-1 text-[13px] leading-snug" style={{ color: MUTED }}>
        {t('set.linesNote')}
      </p>

      {/* Preview — the REAL page the reader is on, rendered by the
          same fixed-layout engine the reader uses and scaled as a
          whole to the card (v1.15: never unscaled, so lines cannot
          wrap at phone width). Not a picture of a page. */}
      <p className="mt-4 px-1 text-[13px] font-bold uppercase tracking-wide" style={{ color: INK }}>
        {t('set.preview')}
      </p>
      <p className="mt-1 px-1 text-[13px] leading-snug" style={{ color: MUTED }}>
        {t('set.previewPageNote').replace('{page}', String(page))}
      </p>
      <div className="mt-2 overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        {pageVerses && pageVerses.length > 0 ? (
          <div className="px-2 py-3" data-settings-mushaf-preview>
            <ScaledFixedPage spec={mushafDesignSpecFor(script, linesPerPage ?? 15)}>
              <MushafPageFrame
                page={page}
                verses={pageVerses}
                script={script}
                linesPerPage={linesPerPage ?? 15}
                compactText={false}
                hidden={false}
                revealed={0}
                frequentMistakes={EMPTY_SET}
                mistakeMarkingOn={false}
                tajweedOn={tajweedOn}
              />
            </ScaledFixedPage>
          </div>
        ) : (
          <p className="px-4 py-6 text-[14px]" style={{ color: MUTED }}>
            {t('set.loadingPreview')}
          </p>
        )}
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Data Usage                                                       */
/* ---------------------------------------------------------------- */

/** Human-readable byte count. */
function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** "Download over" radio + current connection (v1.18), shared
 *  store with the offline packs screen. */
export function DownloadOverControl() {
  const t = useT();
  const [value, setValue] = useState<DownloadOver>('wifi');
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    setValue(readDownloadOver());
    void getNetworkStatus().then((s) => setLabel(t(networkStatusLabelKey(s)))).catch(() => {});
    // v1.24: keep the status label live (Wi-Fi <-> mobile changes
    // while this screen is open), with cleanup on unmount.
    return subscribeNetworkChanges((s) => setLabel(t(networkStatusLabelKey(s))));
  }, [t]);
  const choose = (v: DownloadOver) => {
    setValue(v);
    writeDownloadOver(v);
  };
  return (
    <div>
      <Card>
        <div className="flex w-full flex-col gap-1 px-4 py-[14px]">
          <span className="text-[15px] font-semibold" style={{ color: INK }}>
            {t('dl.downloadOver')}
          </span>
          {label && (
            <span className="text-[13px]" style={{ color: MUTED }} data-network-status>
              {label}
            </span>
          )}
        </div>
        <Divider />
        <RadioRow
          label={t('dl.wifiOnly')}
          sub={t('dl.wifiOnlySub')}
          selected={value === 'wifi'}
          onSelect={() => choose('wifi')}
          testId="download-over-wifi"
        />
        <Divider />
        <RadioRow
          label={t('dl.wifiOrMobile')}
          sub={t('dl.wifiOrMobileSub')}
          selected={value === 'any'}
          onSelect={() => choose('any')}
          testId="download-over-any"
        />
      </Card>
    </div>
  );
}

export function DataUsageScreen({
  onBack,
  saveAudio,
  onToggleSaveAudio,
}: {
  onBack: () => void;
  saveAudio: boolean;
  onToggleSaveAudio: (v: boolean) => void;
}) {
  const t = useT();
  const [numbers, setNumbers] = useState<null | {
    usage: number;
    quota: number;
    lsBytes: number;
    audioCount: number;
    audioBytes: number;
  }>(null);
  // Measure the real on-device numbers when the screen opens.
  useEffect(() => {
    let alive = true;
    void (async () => {
      let usage = 0;
      let quota = 0;
      try {
        const est = await navigator.storage.estimate();
        usage = est.usage ?? 0;
        quota = est.quota ?? 0;
      } catch {
        /* estimate unavailable — the screen says so */
      }
      let lsBytes = 0;
      try {
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (!k) continue;
          lsBytes += k.length + (window.localStorage.getItem(k)?.length ?? 0);
        }
      } catch {
        /* storage unavailable */
      }
      let audioCount = 0;
      let audioBytes = 0;
      try {
        const entries = await listSessionAudios();
        audioCount = entries.length;
        audioBytes = entries.reduce((s, e) => s + e.blob.size, 0);
      } catch {
        /* audio store unavailable */
      }
      if (alive) setNumbers({ usage, quota, lsBytes, audioCount, audioBytes });
    })();
    return () => {
      alive = false;
    };
  }, []);
  return (
    <SubScreen title={t('set.dataUsage')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          <ToggleRow
            label={t('set.saveAudio')}
            sub={t('set.saveAudioSub')}
            value={saveAudio}
            onChange={onToggleSaveAudio}
            testId="settings-save-audio"
          />
        </Card>
        <div className="mt-4">
          <DownloadOverControl />
        </div>
        <div className="mt-4 flex flex-col gap-2">
          <a href="/hifz/settings/data#vault" className="ili-vault-link" data-testid="settings-vault-link">{t('studio.vault')} · {t('studio.vaultPassword')} ›</a>
          <a href="/hifz/settings/data" className="ili-vault-link">{t('set.yourData')} ›</a>
        </div>
        <Note>
          {t('set.recordingsDeviceNote')}
        </Note>
        {/* No "Allow AI training" row: the coach runs entirely on this
            device and we never upload audio or train on it, so a
            toggle for it would be a fake control. */}
        <p className="mt-4 px-1 text-[13px] font-bold uppercase tracking-wide" style={{ color: INK }}>
          {t('set.onThisDevice')}
        </p>
        <div className="mt-2">
          <Card>
            {numbers === null ? (
              <p className="px-4 py-4 text-[14px]" style={{ color: MUTED }}>
                {t('set.measuring')}
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="text-[14px]" style={{ color: INK }}>
                    {t('set.storageUsed')}
                  </span>
                  <span className="shrink-0 text-[14px] font-semibold" style={{ color: INK }}>
                    {numbers.quota > 0
                      ? t('set.ofBytes').replace('{used}', formatBytes(numbers.usage)).replace('{quota}', formatBytes(numbers.quota))
                      : formatBytes(numbers.usage)}
                  </span>
                </div>
                <Divider />
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="text-[14px]" style={{ color: INK }}>
                    {t('set.savedData')}
                  </span>
                  <span className="shrink-0 text-[14px] font-semibold" style={{ color: INK }}>
                    {formatBytes(numbers.lsBytes)}
                  </span>
                </div>
                <Divider />
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="text-[14px]" style={{ color: INK }}>
                    {t('set.sessionRecordings')}
                  </span>
                  <span className="shrink-0 text-[14px] font-semibold" style={{ color: INK }}>
                    {numbers.audioCount === 0
                      ? t('set.noneSaved')
                      : `${t('set.recordingsN').replace('{n}', String(numbers.audioCount))} · ${formatBytes(numbers.audioBytes)}`}
                  </span>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  Delete All Audio Data                                            */
/* ---------------------------------------------------------------- */

export function DeleteAudioScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [audioCount, setAudioCount] = useState<number | null>(null);
  const [countFailed, setCountFailed] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [armed, setArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  // How many recordings the delete will remove — count() only,
  // no blob loading (v1.28 adoption 5). A failed count is an
  // honest error with retry, never a guessed 0.
  const recount = async () => {
    setCountFailed(false);
    try {
      setAudioCount(await countSessionAudio());
    } catch {
      setAudioCount(null);
      setCountFailed(true);
    }
  };
  useEffect(() => {
    void recount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The arm expires after 4 s so an accidental first tap cannot
  // delete anything later.
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(t);
  }, [armed]);
  const handleContinue = async () => {
    if (deleting || audioCount === null || audioCount === 0) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setDeleting(true);
    setDeleteFailed(false);
    try {
      // AUDIO ONLY, verified: deleteAllSessionAudio clears and
      // counts in one transaction and throws unless count == 0.
      // Goals, sessions, bookmarks, memorised ayahs and settings
      // are not touched.
      await deleteAllSessionAudio();
      setDeleted(true);
    } catch {
      // Honest failure: error + recount, never false success.
      setDeleteFailed(true);
      setArmed(false);
      void recount();
    } finally {
      setDeleting(false);
    }
  };
  if (deleted) {
    return (
      <SubScreen title={t('set.deleteAudioRow')} onBack={onBack}>
        <div className="mt-2 rounded-[12px] border border-[#E5E7EB] bg-white px-4 py-5 text-center shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <p className="text-[16px] font-bold" style={{ color: INK }}>
            {t('set.audioDeleted')}
          </p>
          <p className="mx-auto mt-1 max-w-[280px] text-[13px] leading-snug" style={{ color: MUTED }}>
            {t('set.audioDeletedNote')}
          </p>
          <button
            type="button"
            onClick={onBack}
            className="mt-4 min-h-12 w-full rounded-full text-[15px] font-bold text-white"
            style={{ backgroundColor: '#15803D' }}
          >
            {t('common.done')}
          </button>
        </div>
      </SubScreen>
    );
  }
  return (
    <SubScreen title={t('set.deleteAudioRow')} onBack={onBack}>
      <div className="mt-2 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-4">
        <p className="text-[15px] font-bold" style={{ color: '#991B1B' }}>
          {t('set.deleteAudioConfirm')}
        </p>
        <p className="mt-1 text-[13px] leading-snug" style={{ color: '#7F1D1D' }}>
          {countFailed
            ? t('pack.checkFailed')
            : audioCount === null
              ? t('common.loading')
              : audioCount === 0
                ? t('set.deleteAudioNone')
                : t('set.deleteAudioCount').replace('{n}', String(audioCount))}{' '}
          {t('set.cannotUndo')}
        </p>
      </div>
      <p className="mt-4 px-1 text-[13px] font-bold uppercase tracking-wide" style={{ color: INK }}>
        {t('set.whatChanges')}
      </p>
      <div className="mt-2">
        <Card>
          <div className="px-4 py-3">
            <p className="text-[14px] font-semibold" style={{ color: INK }}>
              {t('set.sessionHistory')}
            </p>
            <p className="mt-0.5 text-[13px] leading-snug" style={{ color: MUTED }}>
              {t('set.deleteAudioHistoryNote')}
            </p>
          </div>
          <Divider />
          <div className="px-4 py-3">
            <p className="text-[14px] font-semibold" style={{ color: INK }}>
              {t('set.audioPlayback')}
            </p>
            <p className="mt-0.5 text-[13px] leading-snug" style={{ color: MUTED }}>
              {t('set.deleteAudioPlaybackNote')}
            </p>
          </div>
          <Divider />
          <div className="px-4 py-3">
            <p className="text-[14px] font-semibold" style={{ color: INK }}>
              {t('set.mistakeHistory')}
            </p>
            <p className="mt-0.5 text-[13px] leading-snug" style={{ color: MUTED }}>
              {t('set.deleteAudioMistakesNote')}
            </p>
          </div>
        </Card>
        <Note>
          {t('set.deleteAudioOnlyNote2')}
        </Note>
      </div>
      {countFailed && (
        <button
          type="button"
          data-testid="settings-delete-audio-recount"
          onClick={() => void recount()}
          className="mt-4 min-h-12 w-full rounded-full border border-[#D1D5DB] bg-white text-[15px] font-bold"
          style={{ color: INK }}
        >
          {t('common.retry')}
        </button>
      )}
      {deleteFailed && (
        <p role="alert" className="mt-4 text-[14px] font-semibold" style={{ color: '#B91C1C' }}>
          {t('auth.deleteFailed')}
        </p>
      )}
      <button
        type="button"
        onClick={() => void handleContinue()}
        disabled={deleting || audioCount === null || audioCount === 0}
        data-testid="settings-delete-audio-confirm"
        className="mt-4 h-12 w-full rounded-full text-[15px] font-bold text-white disabled:opacity-50"
        style={{ backgroundColor: armed ? '#DC2626' : '#15803D' }}
      >
        {deleting ? t('set.deleting') : armed ? t('set.tapAgainDelete') : t('common.continue')}
      </button>
      <button
        type="button"
        onClick={onBack}
        className="mt-2 h-12 w-full rounded-full border border-[#D1D5DB] bg-white text-[15px] font-bold"
        style={{ color: INK }}
      >
        {t('set.notNow')}
      </button>
    </SubScreen>
  );
}

/** Credits (v1.22): the licence attribution that used to sit at
 *  the foot of every reading page now lives here, in full —
 *  moved, not deleted. Privacy and ads disclosure stay where
 *  they were (Privacy section / banner consent). */
export function CreditsScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [reciter, setReciter] = useState<string | null>(null);
  useEffect(() => {
    try {
      setReciter(reciterName(loadSettings().reciterId));
    } catch {
      /* name stays off */
    }
  }, []);
  return (
    <SubScreen title={t('set.creditsRow')} onBack={onBack}>
      <div className="mt-2">
        <Card>
          <div className="px-4 py-[14px]">
            <p className="text-[13.5px] leading-relaxed" style={{ color: INK }}>
              {ATTRIBUTION}
              {reciter ? t('set.creditsAudio').replace('{name}', reciter) : ''}
            </p>
          </div>
        </Card>
      </div>
    </SubScreen>
  );
}

/* ---------------------------------------------------------------- */
/*  AI & Personalisation (v1.34) — private learning profile.         */
/*  One unified Settings surface, so this screen is reachable from   */
/*  the dashboard gear, the reader gear and /hifz/settings alike.     */
/*  Everything is on-device; turning personalisation off (or picking */
/*  Classic) falls back to the fixed intervals and leaves the FSRS   */
/*  book untouched, so switching back resumes it exactly.            */
/* ---------------------------------------------------------------- */

export function AiPersonalisationScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const locale = useUiLocale();
  const [reports, setReports] = useState<LiveReport[]>(() => {
    try { return readLiveReports(); } catch { return []; }
  });
  const [reportMsg, setReportMsg] = useState('');
  const [permission, setPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission : 'unsupported');
  const [prefs, setPrefs] = useState<LearningPrefs>(() => {
    try { return resolveLearningPrefs(JSON.parse(localStorage.getItem(LEARNING_PROFILE_KEY) ?? 'null')); }
    catch { return resolveLearningPrefs(null); }
  });
  const [summary, setSummary] = useState<{ cards: number; due: number } | null>(null);
  useEffect(() => {
    try {
      const weak = JSON.parse(localStorage.getItem('ili_coach31_v1') ?? '{}');
      const book = migrateWeakBook(
        parseFsrsBook(JSON.parse(localStorage.getItem(FSRS_STORAGE_KEY) ?? 'null')),
        weak, Date.now());
      localStorage.setItem(FSRS_STORAGE_KEY, JSON.stringify(book));
      const s = profileSummary(book, Date.now());
      setSummary({ cards: s.cards, due: s.due });
    } catch { /* summary stays hidden */ }
  }, []);
  const save = (patch: Partial<LearningPrefs>) => {
    const next = resolveLearningPrefs({ ...prefs, ...patch });
    setPrefs(next);
    try {
      localStorage.setItem(LEARNING_PROFILE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event('ili-reminders-changed'));
    } catch { /* session only */ }
  };
  const toggleReminders = async (v: boolean) => {
    if (v && typeof window !== 'undefined' && 'Notification' in window) {
      try { setPermission(await Notification.requestPermission()); }
      catch { setPermission('denied'); }
    }
    save({ reminders: v });
  };
  const restoreReport = (r: LiveReport) => {
    restoreDisputeLocally(r.verseKey, undefined, {
      wordKey: r.wordKey, wordText: r.wordText, source: 'studio',
    });
    try { setReports(readLiveReports()); } catch { setReports([]); }
    setReportMsg(t('ai.reportRestored'));
  };
  const sourceLabel = (r: LiveReport) => t(
    r.source === 'diagnostics' ? 'ai.reportSourceDiagnostics'
    : r.source === 'reader' ? 'ai.reportSourceReader'
    : r.source === 'earlier' ? 'ai.reportSourceEarlier'
    : 'ai.reportSourceStudio');
  const timeRow = (label: string, value: string, field: 'reminderTime' | 'quietStart' | 'quietEnd', testId: string) => (
    <div className="flex w-full items-center gap-3 px-4 py-[14px]">
      <span className="min-w-0 flex-1 text-[15px]" style={{ color: INK }}>{label}</span>
      <input type="time" value={value} aria-label={label} data-testid={testId}
        onChange={(e) => { if (isValidReminderTime(e.target.value)) save({ [field]: e.target.value }); }}
        className="min-h-12 shrink-0 rounded-lg border border-[#D1D5DB] bg-white px-2 py-1.5 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
        style={{ color: INK }} />
    </div>
  );
  return (
    <SubScreen title={t('learn.title')} onBack={onBack}>
      <div className="mt-2" data-testid="settings-ai-personalisation">
        <Note>{t('learn.intro')}</Note>
        <Note>{t('learn.neverNote')}</Note>
        <div className="mt-3">
        <Card>
          <ToggleRow label={t('learn.personalisation')} sub={t('learn.personalisationSub')}
            value={prefs.personalisation} onChange={(v) => save({ personalisation: v })}
            testId="settings-personalisation-toggle" />
        </Card>
        </div>
        <Note>{t('learn.privateNote')}</Note>
        {!prefs.personalisation && <Note>{t('learn.offNote')}</Note>}
        {summary && (
          <Note>{t('learn.profileSummary')
            .replace('{cards}', formatNumber(summary.cards, locale))
            .replace('{due}', formatNumber(summary.due, locale))}</Note>
        )}
        <div className="mt-4">
          <Card>
            <div className="px-4 pt-[14px] text-[15px] font-semibold" style={{ color: INK }}>
              {t('learn.scheduler')}
            </div>
            <RadioRow label={t('learn.schedulerFsrs')} sub={t('learn.fsrsSub')}
              selected={effectiveScheduler(prefs) === 'fsrs'}
              onSelect={() => save({ scheduler: 'fsrs', personalisation: true })}
              testId="settings-scheduler-fsrs" />
            <Divider />
            <RadioRow label={t('learn.schedulerLegacy')} sub={t('learn.classicSub')}
              selected={effectiveScheduler(prefs) === 'legacy'}
              onSelect={() => save({ scheduler: 'legacy' })}
              testId="settings-scheduler-legacy" />
          </Card>
          {!prefs.personalisation && <Note>{t('learn.offNote')}</Note>}
        </div>
        <div className="mt-4">
          <Card>
            <ToggleRow label={t('learn.reminders')} sub={t('learn.remindersSub')}
              value={prefs.reminders} onChange={(v) => void toggleReminders(v)}
              testId="settings-revision-reminders" />
            {prefs.reminders && (
              <>
                <Divider />
                {timeRow(t('learn.reminderTime'), prefs.reminderTime, 'reminderTime', 'settings-revision-reminder-time')}
                <Divider />
                <div className="px-4 pt-[14px] text-[15px] font-semibold" style={{ color: INK }}>
                  {t('learn.quietHours')}
                </div>
                {timeRow(t('learn.quietStart'), prefs.quietStart, 'quietStart', 'settings-quiet-start')}
                {timeRow(t('learn.quietEnd'), prefs.quietEnd, 'quietEnd', 'settings-quiet-end')}
              </>
            )}
          </Card>
          {prefs.reminders && <Note>{t('learn.reminderAppOpen')}</Note>}
          {prefs.reminders && <Note>{t('learn.reminderQuietNote')}</Note>}
          {prefs.reminders && permission === 'denied' && (
            <Note>{t('learn.reminderDenied')}</Note>
          )}
          {prefs.reminders && permission === 'unsupported' && (
            <Note>{t('learn.reminderUnsupported')}</Note>
          )}
        </div>
        <div className="mt-4" data-testid="settings-reported-issues">
          <div className="px-1.5 text-[15px] font-semibold" style={{ color: INK }}>
            {t('ai.reportedTitle')}
          </div>
          <Note>{t('ai.reportedIntro')}</Note>
          {reportMsg && <Note>{reportMsg}</Note>}
          {reports.length === 0 ? (
            <Note>{t('ai.reportNone')}</Note>
          ) : (
            <div className="mt-2">
              <Card>
                {reports.map((r, i) => (
                  <div key={r.id}>
                    {i > 0 && <Divider />}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-[14px]">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px]" style={{ color: INK }}>
                          {r.verseKey}
                          {' · '}{t(r.scope === 'word' ? 'ai.reportScopeWord' : 'ai.reportScopeAyah')}
                          {r.scope === 'word' && r.wordKey
                            ? ` · ${t('ai.reportWordLabel').replace('{n}', formatNumber(Number(r.wordKey.split(':')[2] ?? 0), locale))}`
                            : ''}
                          {r.wordText ? (
                            <>{' '}<span dir="rtl" lang="ar" className="font-quran text-lg leading-[1.9]">{r.wordText}</span></>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: MUTED }}>
                          {formatDate(r.createdAt, { dateStyle: 'medium' }, locale)}
                          {' · '}{sourceLabel(r)}
                        </span>
                      </span>
                      <button type="button" onClick={() => restoreReport(r)}
                        data-testid={`settings-restore-report-${r.id}`}
                        className="min-h-11 shrink-0 rounded-full border border-[#15803D] px-4 py-2 text-sm font-semibold text-[#15803D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]">
                        {t('ai.restoreReport')}
                      </button>
                    </div>
                  </div>
                ))}
              </Card>
            </div>
          )}
        </div>
      </div>
    </SubScreen>
  );
}
