// app/hifz/components/ReaderScreen.tsx — the reader screen (Step 1
// of the step-by-step Tarteel match): the default landing page.
// Full-height mobile-first layout: fixed top bar (hamburger, pill
// with surah / Page / Juz / Hizb + bookmark, search / gift /
// settings), scrollable mushaf page, fixed bottom bar (Mistakes,
// book, eye-off, glowing mic). Horizontal swipe (touch + mouse drag)
// turns the page like a physical Mushaf; the top-bar pill updates.
//
// Phase 1 (live wiring): every top/bottom icon works. One modal open
// at a time (a single openModal state). Hamburger → Dashboard, pill →
// ChapterSheet, bookmark toggles a persisted page bookmark, search →
// Search overlay, gift → Welcome overlay, gear → Settings, Mistakes
// → mistakes modal (real mistake log), Book → Mushaf Layout sheet (Book /
// Quran Text / Translation modes — persisted), eye-off → Hide Verses
// (blur + tap-to-peek). The page carries a header row (surah left,
// Juz/Hizb right) and a bottom-right page number, and a full Madani
// page is fitted to the viewport height (whole-page reference).
//
// Phase 2 (live wiring): the mic runs the Tilawa on-device engine
// (same as the coach, lite tier) — idle mint, recording red + pulsing
// with a stop square, loading/processing spinner, toasts above the
// button; recognised words are console.logged and kept in state for
// Phase 3 highlighting. Tilawa tracks the declared passage, so the
// "transcript" is the expected words it locked onto. No bottom tab bar.
//
// Phase 6 (Testing Mode): a take that starts with Hide Verses on is
// a memorisation test — the text stays blurred while the engine
// tracks underneath, a tap on a blurred line/verse peeks AND logs a
// 'peek' mistake (peeks count in the score — see the Phase 6 report),
// and on stop the text unblurs and a score popup shows the engine
// accuracy + the mistake count (word mistakes + peeks). A normal
// visible take shows no popup.

'use client';
import {V150} from '../lib/study150';
import { bundledRecitations } from '../data/bundled-recitations';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  surahFirstPageForEdition,
  surahsOnMushafPageForEdition,
} from '../lib/mushaf-surah-pages';
import { JUZ_PAGES } from '../juz';
import {
  chromiumSyncCompensation,
  prependHoldDecision,
} from '../lib/scroll-prepend';
import type { ReaderPageData } from '../lib/reader-page';
import ReaderPage from './ReaderPage';
import type { SettingsScreenId } from './ReaderSettings';
/* v1.12 smoothness: the six modal overlays (dashboard, settings,
   search/UnifiedSearch, gift, chapter sheet, mistakes) are
   render-on-open only, but were statically imported, so the home
   route parsed all of them before first paint. They now load via
   next/dynamic and mount on first open (ever-opened latch below
   keeps them mounted afterwards, preserving exit transitions and
   internal state exactly as before). Chunks are local in the
   packaged app, so first open has no network wait. */
const ChapterSheet = dynamic(() => import('./ChapterSheet'), { ssr: false });
const ReaderSearch = dynamic(() => import('./ReaderSearch'), { ssr: false });
const ReaderGift = dynamic(() => import('./ReaderGift'), { ssr: false });
const ReaderSettings = dynamic(() => import('./ReaderSettings'), { ssr: false });
const ReaderDashboard = dynamic(() => import('./ReaderDashboard'), { ssr: false });
import type { ReaderLayoutMode } from '../lib/layout-mode';
import {
  editionForLines,
  editionFromSettings,
  linesPerPageForEdition,
  scriptForEdition,
  totalPagesForEdition,
  type MushafEditionId,
  type MushafLinesPerPage,
} from '../lib/mushaf-edition';
import { convertEditionPage, editionPageForVerse } from '../lib/mushaf-page-ranges';
import { getScriptPref, setScriptPref } from '../lib/script';
const ReaderMistakes = dynamic(() => import('./ReaderMistakes'), { ssr: false });
import { ReaderTranslationMode } from './ReaderAltViews';
import { mushafDesignSpec, mushafFrameHeight } from '../lib/mushaf-fixed-layout';
import { fetchReaderPageCached } from '../lib/reader-page-cache';
import {
  CONTINUOUS_BOTTOM_SCROLL_SPACE,
  ONE_PAGE_RESERVE_H,
  clampUserZoom,
  documentIsRtl,
  fillWidthUserZoom,
  fitOnePageScale,
  fitWidthScale,
  focalScroll,
  scaledBox,
  scrollFromLeft,
  scrollLeftFor,
} from '../lib/mushaf-zoom';
import {
  PAGE_FLOW_EVENT,
  readPageFlow,
  writePageFlow,
  type PageFlow,
} from '../lib/page-flow';
import MushafStatusStrip from './MushafStatusStrip';
import type { MushafPageStatus } from './MushafFixedPage';
import { suppressWordTaps } from '../lib/tap-suppression';
import { loadBookmarks, saveBookmarks } from '../lib/bookmarks';
import { migrateToIdb } from '../lib/store';
import { audioDisplayKeys, readerWordKey } from '../lib/reader-words';
import { splitWords, splitSpokenWords, type RefWord } from '../lib/alignment';
import { tokenIndexOfSpoken } from '../lib/word-numbering';
import { contiguousPassage, ensureEntryContext } from '../lib/mic-page-crossing';
import { deepLinkMicAnchor, editionSwitchIntent, jumpTargetStillIntent, noLockRescueSurah } from '../lib/mic-start';
import { readerColumnOffset, readerColumnWidth } from '../lib/mushaf-column';
import { hasGrade, reviewGreens } from '../lib/reader-review';
import { MIN_READER_SESSION_MS, saveReaderSession, surahName } from '../lib/reader-sessions';
import { newCoachSessionId } from '../lib/session-records';
import { AdaptiveVad } from '../lib/vad';
import { MicMonitor } from '../lib/mic-monitor';
import { encodeWavPcm16 } from '../lib/pcm-wav';
import { micErrorCopy, micLoadError, micStartError, micProblemMessage, startMicWithOneRetry } from '../lib/mic-permission';
import { saveSessionAudio } from '../lib/store';
import { recordingFileName, type SharedRecording } from './ShareAudio';
import MicLiveFeedback from './MicLiveFeedback';
import { StudioBar, readStudioPrefs, saveStudioPrefs, readWeakBook, WEAK_BOOK_KEY } from './RecitationStudio';
import { rememberTake, autoFullDecision, lagStats, micWarning } from '../lib/recitation-studio';
import { audioWarningV2 } from '../lib/v130-core';
import MicBannerPill, { IconChevronDown } from './MicBannerPill';
import { setReaderBackHandler, setMicBackHandler, useModalBackHandler } from './HifzShared';
import {
  EMPTY_OVERLAY,
  deepLinkHasLocation,
  overlayEquals,
  overlayHistoryAction,
  parseDeepLink,
  parseOverlayState,
  withOverlayState,
  type ReaderOverlayState,
  type TafsirMode,
} from '../lib/reader-history';
import SileroVadIndicator, { useSileroVadTake } from './SileroVadIndicator';
import TakeReplay, { regionsForWords } from './TakeReplay';
import { useSyncUiPrefs, useT } from '../lib/i18n';
import { MODE_EVENT, lastReadSlug, requestMode, saveMode, type HifzMode } from '../lib/mode';
import { PracticeModeList, ReaderSheet } from './ReaderSheet';
import { IconExpand, ImmersiveHint, useImmersive } from './Immersive';
import { DEFAULT_RECITER_ID, DEFAULT_TRANSLATION_ID, addMistake, loadMistakes, loadSettings, saveMistakes, saveSettings } from '../progress';
import { READER_POS_KEY, readReaderSavedPos, writeReaderSavedPos, type ReaderSavedPos } from '../lib/reader-position';
import { readListenSpeed, writeListenSpeed } from '../lib/listen-speed';
import { type PeekInfo, type ReaderMistake, loadFrequentMistakeKeys } from '../lib/reader-mistakes';
import { playDroppedFeedback, playMistakeFeedback, playSessionFeedback } from '../lib/sounds';
import TafsirCompare from './TafsirCompare';
/* Same key AyahClient/SettingsClient/SurahClient use (each keeps a
   local copy). Importing it from AyahClient pulled that whole
   652-line component into the home bundle for one string (v1.12). */
const TAFSIR_KEY = 'ili_hifz_tafsir_v1';
import { isFullModelCached, isModelCached, readEngineTierChoice } from '../lib/engine-tier';
import { pageFocus148 } from '../lib/focus148';
import { idleWarmDecision, scheduleIdleWarm } from '../lib/engine-idle-warm';
import {
  tierLabel,
  loadEngine,
  engineSupport,
  engineWarmupState,
  mergeSessionResults,
  prepareMicrophoneStandalone,
  releaseEngine,
  stageLabel,
  warmWebModule,
  type ExpectedAyah,
  type PreparedMicCapture,
  type RecitationEngine,
  type RecitationSession,
  type SessionResult,
  type StartSessionOptions,
  type WordEvent,
} from '../lib/tilawa';
import {
  TakeGuard,
  claimSessionId,
  createLoadProgressTracker,
  describeLoadError,
  broadcastMicLiveState,
  clearLegacyMicFlags,
  isLiveMicState,
  stopStageLabel,
  type StopStage,
} from '../lib/mic-state';
import type { MushafVerse } from '../lib/fetch';
import {
  boundaryAction,
  capSessionAyahs,
  extendedExpected,
  filterHighlightsForPage,
  keepTakeOnPageChange,
  pageExpected,
} from '../lib/mic-page-crossing';
import { getSurahById } from '../surahs';
import { API, AUDIO_BASE, KHATTAB_TRANSLATION_ID, TAFSIR_ID, reciterName } from '../../quran/lib';
import {
  lineTapLimitationMessage,
  normaliseSegments,
  segmentSeekForPosition,
  type LineTapTarget,
} from '../lib/line-tap';

/* ---------------------------------------------------------------- */
/*  Reader mic (Phase 2): Tilawa on-device engine. The same engine   */
/*  and the same mic preparation the coach uses — prepare the mic     */
/*  synchronously inside the tap (2026-11-22 fix: an AudioContext    */
/*  created after `await getUserMedia`, outside the gesture, stays    */
/*  suspended on mobile), one shared stream, no audio upload. The    */
/*  engine is loaded on demand (dynamic import inside loadEngine;    */
/*  lite tier by default — bundled, offline at once — full 68 MB     */
/*  only when chosen in Settings, Mehran 2026-12-14). Tilawa is a     */
/*  transcriber: the             */
/*  "transcript" is the sequence of expected words it locked onto.    */
/* ---------------------------------------------------------------- */

/* v1.37: pageExpected / extendedExpected / capSessionAyahs live in
 * lib/mic-page-crossing.ts (unit-tested). The one mic declares an
 * extended passage past the page end, so reciting onto the next
 * page can light green there. */

/** Mic button state: idle → loading (model download / permission
 * prompt) → recording → processing → idle. Loading and processing
 * both show the spinner; the toast says which.
 * v1.7 (C1/C23): this is the render mirror only — `micStateRef`
 * (kept in sync by setMic) is the single source of truth for all
 * logic, and a TakeGuard generation stamps every take so stale
 * async completions can never update a newer take. A denial is NOT
 * a state (v1.8 items 1+5): the toast carries the message and the
 * mic returns to 'idle', so Play is never blocked by a past denial
 * and the next tap asks again. */
type MicState = 'idle' | 'loading' | 'recording' | 'processing';

/** One Quran.com audio segment: [wordIndex0, wordPosition1, startMs,
 *  endMs] — the same shape MushafReader's Listen uses (see its
 *  AudioSegment comment: one segment per word, in word order). */
type AudioSegment = [number, number, number, number];
/** One playable ayah in the Listen queue. `segKeys` maps each audio
 *  segment (by its 1-based Quran.com word position) onto the display
 *  key to light while it sounds — see audioDisplayKeys: a segment
 *  position is a RAW-word ordinal, not an engine index, so the two
 *  diverge after any pause-mark word. */
interface PlayItem {
  key: string;
  surah: number;
  ayah: number;
  url: string;
  segments: AudioSegment[];
  segKeys: string[];
}
/** Listen (audio playback) state: idle → loading (fetching the
 *  page's audio) → playing ⇄ paused → idle. */
type PlayState = 'idle' | 'loading' | 'playing' | 'paused';

/** Topmost-ayah line (restore-landing fix, 2026-11-28): the scroll
 *  tracker names the first ayah whose bottom passes this many px
 *  below the scroll container's top. It was 90 — and an ayah ending
 *  within the first 90px of its page could then NEVER be topmost:
 *  page 522's 51:31 ends 49px into the page, so even at scrollTop 0
 *  its bottom sat above the line, the restore's nudge loop walked
 *  down past it to 51:36, and the close saved 51:36 (self-reinforcing
 *  — the same shape as the Juz 30 clobber, but within the page).
 *  24px keeps the line inside every ayah: even a one-line ayah at
 *  the smallest text size is ~34px tall, so a page-top ayah still
 *  crosses it, while the line stays below the container edge. The
 *  restore lands the saved ayah RESTORE_TOP_PX below the container
 *  top, i.e. 10px above the line, so the line cuts the saved ayah
 *  and it becomes the topmost. The two numbers are a matched pair —
 *  change one and the other must follow (line − 10). */
const TOPMOST_PX = 24;
/* Stable empty highlight set for pre-rendered pages beyond the
 * visible ±1: lit words only ever sit on/near the visible page,
 * and a fresh highlightedWords identity per lit word must not
 * re-render every pre-rendered page during a mic take (v1.20). */
const NO_HIGHLIGHT: ReadonlySet<string> = new Set();
const NO_MISTAKES: ReadonlyMap<string, ReaderMistake> = new Map();
const RESTORE_TOP_PX = 14;
/* Surah-start landing (2026-12-29 sliver fix): a surah's first-ayah
 * element includes its heading/Bismillah block, so landing it
 * RESTORE_TOP_PX below the top leaves a 14px gap showing a sliver
 * of the previous surah's last line above the heading (seen desktop
 * + mobile: Al-Kahf/Ya-Sin/Hud). Land surah starts flush (0px):
 * heading at the very top, no previous line visible. The
 * TOPMOST_PX line still cuts the heading/first ayah, and the
 * predecessor's bottom sits at the container top, above the line,
 * so the tracker still names the new surah. Non-start restores
 * keep the matched 14px pair above. */
const landingTopPx = (ayah: string | null | undefined) =>
  ayah && /:1$/.test(ayah) ? 0 : RESTORE_TOP_PX;

/** Dashboard deep-link intent (2026-12-03): a same-tab sessionStorage
 *  flag that survives the service worker's one-time takeover reload.
 *  On a fresh profile `/?dashboard=1` opens the Dashboard and the
 *  mount effect strips the param — then the worker takes control and
 *  PWAProvider reloads once, landing on `/` with the Dashboard lost.
 *  The flag is set only while no worker controls the page yet (a
 *  reload is pending) and is consumed on the next mount, so a later
 *  refresh does not re-open the Dashboard. sessionStorage, not
 *  localStorage: it survives a same-tab reload but never a new tab. */
const DASHBOARD_INTENT_KEY = 'ili_dashboard_intent';

/** The topmost visible ayah in a continuous-mode list: the first
 *  [data-text-ayah] / [data-translation-ayah] element whose bottom
 *  passes the TOPMOST_PX line. Shared by the scroll tracker, the
 *  restore landing and the restore verification, so all three agree
 *  on what "topmost" means. */
function topmostAyahIn(mainEl: HTMLElement, anchors?: NodeListOf<Element>): HTMLElement | null {
  const top = mainEl.getBoundingClientRect().top;
  const els = anchors ?? mainEl.querySelectorAll('[data-text-ayah], [data-translation-ayah]');
  // v1.21: anchors are in document order with monotonic bottoms,
  // so binary search finds the same first element whose bottom
  // passes the line in O(log n) rect reads instead of O(range).
  let lo = 0;
  let hi = els.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const r = (els[mid] as HTMLElement).getBoundingClientRect();
    if (r.bottom > top + TOPMOST_PX) hi = mid;
    else lo = mid + 1;
  }
  return lo < els.length ? (els[lo] as HTMLElement) : null;
}

function IconStop() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" fill="#FFFFFF" />
    </svg>
  );
}
function IconSpinner() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 animate-spin" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** The one modal open at a time (Phase 1). */
type ReaderModal = 'dashboard' | 'sheet' | 'search' | 'gift' | 'settings' | 'mistakes';

/* Reader chrome colours (Phase 7): CSS variables, defined in :root
 * and redefined under [data-theme="dark"] in globals.css — so the
 * Light / Dark toggle restyles the reader without re-rendering.
 * Light values are the old literals (#F7F7F5 / #111827 / #6B7280),
 * so light mode looks exactly as before. SVG icons use these via
 * style={{ stroke: INK }} / style={{ fill: INK }} — var() does NOT
 * work in SVG presentation attributes (stroke={INK}), only in the
 * style prop. */
const PAGE_BG = 'var(--reader-bg)';
const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/* ---------------------------------------------------------------- */
/*  Icons (inline SVG, our own).                                     */
/* ---------------------------------------------------------------- */

function IconMenu() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" style={{ stroke: INK }} strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}
function IconSearch() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" style={{ stroke: INK }} strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </svg>
  );
}
// v1.14 (Mehran): the gift icon is the same green as the mic
// button. One shared value — the mic button's outer gradient stop
// and the gift icon stroke both read MIC_GREEN, so they can never
// drift apart.
const MIC_GREEN = '#34D399';
function IconGift() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" style={{ stroke: MIC_GREEN }} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="10" width="16" height="10" rx="1.5" />
      <path d="M3 7h18v3H3zM12 7v13" />
      <path d="M12 7a3 3 0 1 1 3-3c0 2-3 3-3 3Zm0 0a3 3 0 1 0-3-3c0 2 3 3 3 3Z" />
    </svg>
  );
}
function IconGear() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" style={{ stroke: INK }} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.89a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87c.26.6.85 1 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
    </svg>
  );
}
function IconBookmark({ filled }: { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
      <path
        d="M6.5 3.5h11V21L12 16.5 6.5 21V3.5Z"
        fill={filled ? '#15803D' : 'none'}
        stroke={filled ? '#15803D' : 'currentColor'}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}
function IconMic() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
      <rect x="9.5" y="2.5" width="5" height="11" rx="2.5" fill="currentColor" />
      <path d="M6 11.5c0 3.6 2.7 6 6 6s6-2.4 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 17.5V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function IconReset() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </svg>
  );
}
function IconBook() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
      <path
        d="M12 6.8C10.6 5.2 8.2 4.6 5.6 5.2 4.2 5.5 3.2 6 3.2 6.8v10.4c0 .8 1 1.3 2.4 1 2.6-.6 5-.6 6.4.7 1.4-1.3 3.8-1.3 6.4-.7 1.4.3 2.4-.2 2.4-1V6.8c0-.8-1-1.3-2.4-1.6-2.6-.6-5 0-6.4 1.6Z"
        style={{ fill: INK }}
      />
      <path d="M12 6.8v11.1" stroke="#FFFFFF" strokeWidth="1.1" />
    </svg>
  );
}
function IconEyeOff() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" style={{ stroke: INK }} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 12C5 7.5 8.5 5.5 12 5.5c3.5 0 7 2 9.5 6.5-2.5 4.5-6 6.5-9.5 6.5-3.5 0-7-2-9.5-6.5Z" />
      <circle cx="12" cy="12" r="2.6" style={{ fill: INK }} stroke="none" />
      <path d="M4.5 4.5l15 15" />
    </svg>
  );
}

/* Phase 7 — Listen icons for the reader's Play button (green play
 * triangle / pause bars, drawn in the current-ink green). */
function IconPlaySmall() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path d="M8 5.5v13l11-6.5-11-6.5Z" fill="#15803D" />
    </svg>
  );
}
function IconPauseSmall() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <rect x="6.5" y="5" width="3.6" height="14" rx="1" fill="#FFFFFF" />
      <rect x="13.9" y="5" width="3.6" height="14" rx="1" fill="#FFFFFF" />
    </svg>
  );
}
function IconPlaySpinner() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 animate-spin" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(21,128,61,0.3)" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="#15803D" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* ---------------------------------------------------------------- */
/*  Screen                                                             */
/* ---------------------------------------------------------------- */

export default function ReaderScreen({
  initial,
  routePage,
}: {
  initial: ReaderPageData;
  /** /hifz/mushaf/[page]: the page named by the route. This ONE
   *  reader serves `/`, `/hifz/mushaf` and `/hifz/mushaf/[page]`
   *  (2026-12-25 unification) — same component, controls and
   *  behaviour everywhere; only the entry location differs. */
  routePage?: number;
}) {
  const router = useRouter();
  /* READER-ROUTE LOCALE SYNC GAP (2026-11-26): `/` renders this
   * screen WITHOUT the /hifz/* layout, so ThemeApplier /
   * useSyncUiPrefs never ran here — a saved non-English locale set
   * lang/dir on <html> (root layout inline script) but the i18n
   * store stayed 'en' and the whole reader rendered in English
   * until the user visited a /hifz/* page first. Sync on mount so
   * a fresh load of `/` renders the saved locale. */
  useSyncUiPrefs();
  /* Surah-targeted jump override (audit Bug 1, 2026-11-26): a
   * ChapterSheet surah tap or a surah search result lands on the
   * page where the surah STARTS — but that page usually opens with
   * the previous surah's last ayah, so the sticky pill named the
   * previous surah while the tapped surah's heading was on screen
   * (Ya-Sin → "Fatir", Ar-Rahman → "Al-Qamar", An-Nas →
   * "Al-Ikhlas"). Remember the tapped surah + its landing page;
   * while the reader is still on that page the pill names the
   * tapped surah. Any other navigation (swipe, plain page jump,
   * edition switch) clears it and the pill follows the visible
   * text again. Mirrored into a ref like visibleText, so jumpToPage
   * can read it without changing its own identity (the layout-mode
   * effect depends on jumpToPage — a new identity would restart
   * the continuous list). Declared up here because selectEdition
   * (below) also clears it. */
  const [jumpSurah, setJumpSurahState] = useState<{ id: number; page: number } | null>(null);
  const jumpSurahRef = useRef<{ id: number; page: number } | null>(null);
  const setJumpSurah = useCallback((v: { id: number; page: number } | null) => {
    jumpSurahRef.current = v;
    setJumpSurahState(v);
  }, []);
  const [page, setPage] = useState(initial.page);
  const [pages, setPages] = useState<Record<number, ReaderPageData>>({ [initial.page]: initial });
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  /* Provenance of each cached page (v1.15): page numbers collide
   * across editions, and the stored edition is only read after mount,
   * so a page fetched in the default edition must never be served or
   * rendered as another edition's page (Indo-Pak 16 p2 showing Madani
   * lines 3-8 instead of its printed 12-16). The shell initial page
   * is Madani 1405 data. */
  const pagesEditionRef = useRef<Record<number, MushafEditionId>>({ [initial.page]: 'madani-1405' });
  /* Page-turn track (2026-11-25 second refinement; Book-only since
   * 2026-11-26, Part 2 — Translation left the track for the
   * continuous scroll): Book renders THREE page columns in a
   * horizontal track — left→right [page+1, page, page-1] — inside a
   * content-width window. `offset` is the track's displacement
   * from its settled position (0 = the current page centred); the
   * transform is translateX(-contentWidth + offset). During a drag
   * the track follows the finger 1:1, so the next page is already
   * sliding into view under the touch; on release it settles the
   * short way to the nearest snap point and the page commits.
   * Direction (Mehran): left-to-right swipe goes to the NEXT page,
   * right-to-left comes BACK — the next page sits to the left, so
   * dragging rightward turns forward. */
  const [offset, setOffset] = useState(0);
  const [animating, setAnimating] = useState(false);
  /* One modal open at a time (Phase 1): opening any modal closes
   * all others. */
  const [openModal, setOpenModal] = useState<ReaderModal | null>(null);
  const [dashboardTab, setDashboardTab] = useState<string | null>(null);
  /* Overlay-history state (2026-12-25): the layers Back/Forward
   * restore, encoded in the URL by the sync effect below
   * (lib/reader-history.ts). Settings stack / sheet tab / tafsir
   * mode are reported up by their components. */
  const [sheetTab, setSheetTab] = useState<string | null>(null);
  const [settingsStack, setSettingsStack] = useState<string[]>([]);
  const [settingsRestore, setSettingsRestore] = useState<{
    stack: SettingsScreenId[];
    token: number;
    seeded?: SettingsScreenId | null;
  } | null>(null);
  const [tafsirMode, setTafsirMode] = useState<TafsirMode>('read');
  const overlayPrevRef = useRef<ReaderOverlayState | null>(null);
  const overlayApplyingRef = useRef(0);
  const overlayEntryPushedRef = useRef(false);
  const leavingReaderRef = useRef(false);
  const overlaySuppressOnceRef = useRef(false);
  /* Settings stack the child must report before its reports are
   * trusted: the dynamically-loaded Settings mounts with an empty
   * stack and reports it before the seed/restore applies — that
   * transient must never read as "user popped a screen". */
  const settingsExpectRef = useRef<string | null>(null);
  const handleSettingsStackChange = useCallback((stack: string[]) => {
    const expect = settingsExpectRef.current;
    if (expect !== null) {
      if (stack.join(',') !== expect) return;
      settingsExpectRef.current = null;
    }
    setSettingsStack(stack);
  }, []);
  /* v1.11 immersive reading: page only, tap to bring controls back. */
  const { immersive, setImmersive, hint: immersiveHint, tapHandlers: immersiveTap } = useImmersive();
  /* v1.12: modal overlays mount on first open, then stay mounted
     (see the dynamic imports above). */
  const [openedModals, setOpenedModals] = useState<ReadonlySet<ReaderModal>>(new Set());
  if (openModal && !openedModals.has(openModal)) {
    setOpenedModals(new Set(openedModals).add(openModal));
  }
  const modalMounted = (m: ReaderModal) => openModal === m || openedModals.has(m);
  /* v1.23 smoothness: warm the lazy modal chunks at idle so the
   * first tap on Settings / Dashboard / Search / Mistakes /
   * Gifts / chapter sheet opens instantly instead of waiting on
   * a chunk load + parse (measured 383ms to visible at 4x CPU
   * throttle in headless QA). Importing the modules only loads
   * code — nothing mounts, no state changes. Deferred well past
   * first paint and idle-gated so scroll/load never compete. */
  useEffect(() => {
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      void import('./ReaderSettings').catch(() => {});
      void import('./ReaderDashboard').catch(() => {});
      void import('./ChapterSheet').catch(() => {});
      void import('./ReaderSearch').catch(() => {});
      void import('./ReaderMistakes').catch(() => {});
      void import('./ReaderGift').catch(() => {});
    };
    const ric = (window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }).requestIdleCallback;
    const timer = window.setTimeout(() => {
      if (ric) ric(warm, { timeout: 4000 });
      else warm();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
  // System Back leaves immersive first, instead of exiting the app
  // from the reader root (v1.12 bug sweep).
  useModalBackHandler(immersive, () => {
    setImmersive(false);
    return true;
  });
  /** Query carried by the current `?search=` entry, if any — the
   *  overlay re-opens with this query on Back/Forward/direct load.
   *  `undefined` = no search param. (Overlay Back redesign,
   *  2026-11-30: the overlay pushes real history entries — see
   *  syncSearchFromUrl / openSearch / closeSearch below.) */
  const [searchRestoreQuery, setSearchRestoreQuery] = useState<string | undefined>(undefined);
  /** True once THIS session has pushed a search entry (open/submit/
   *  tap). Guards the overlay back arrow: only router.back() when
   *  there is an in-session entry to pop — a direct load of
   *  `/?search=…` must never back the user out of the site. */
  const searchEntryPushedRef = useRef(false);
  /* Practice-mode sheet (R2 fix, 2026-11-26): the "/" reader had no
   * Practice mode button — the 5-mode switcher lived only in
   * MushafBottomBar (/hifz/mushaf), so Quran Text (the default
   * layout) and Translation could not reach Recite / Listen /
   * Memorise / Test from the reader at all. */
  const [modesOpen, setModesOpen] = useState(false);
  const t = useT();
  /* Reading layout (Mushaf Layout sheet), persisted across visits.
   * Read after mount to avoid a server/client hydration mismatch.
   * v1.15: the internal 'text' value is now the fixed-layout MUSHAF
   * PAGE mode (printed pages in continuous flow) — the value is kept
   * so stored 'text'/'book' choices migrate to it with no data loss.
   * Translation remains the other continuous mode. */
  const [layoutMode, setLayoutMode] = useState<ReaderLayoutMode>('text');
  /* Page flow, orthogonal to layout (v1.19): continuous scroll is
   * the default — initial state included, so one-page is never
   * auto-selected even for a frame; an explicitly stored choice
   * is applied on mount (readPageFlow). Translation stays
   * continuous. */
  const [pageFlow, setPageFlow] = useState<PageFlow>('continuous');
  const pageFlowRef = useRef<PageFlow>('continuous');
  pageFlowRef.current = pageFlow;
  const [pageStatus, setPageStatus] = useState<MushafPageStatus | null>(null);
  const handlePageStatus = useCallback((st: MushafPageStatus | null) => {
    setPageStatus((prev) => {
      if (!st) return prev === null ? prev : null;
      if (
        prev &&
        prev.edition === st.edition &&
        prev.page === st.page &&
        prev.state === st.state &&
        prev.reason === st.reason &&
        prev.error === st.error
      ) {
        return prev;
      }
      return st;
    });
  }, []);
  /** Mushaf Page ('text') and Translation both scroll as one
   *  continuous vertical flow over the loaded page range. Every
   *  `layoutMode === 'text'` gate below goes through this flag, so
   *  the two continuous modes share range-loading, visible-page
   *  tracking, the pill/bookmark/mic scope and the no-swipe rule. */
  const isContinuous =
    layoutMode === 'translation' ||
    (layoutMode === 'text' && pageFlow === 'continuous');
  const isOnePage = layoutMode === 'text' && pageFlow === 'page';
  /* Mushaf Type picker (fourth refinement, 2026-11-25): the print
   * edition + the Show Tajweed Colors switch, both persisted in
   * `ili_hifz_settings_v1` and applied to the reader at once.
   * Defaults equal the reader's behaviour before the picker existed
   * (Madani 1405, colours on), so nothing changes on first load. */
  const [edition, setEdition] = useState<MushafEditionId>('madani-1405');
  /** Real page count of the selected edition's layout (604 Madani,
   *  610 Indo-Pak) — every page bound in this file uses it. */
  const totalPages = totalPagesForEdition(edition);
  /* Render-time mirrors for the resume machinery below (same
   * pattern as pagesRef / textRangeRef): savePosition reads the
   * live position from refs, never from a stale closure. */
  const pageRef = useRef(page);
  pageRef.current = page;
  /* layoutModeRef already exists below (line ~1080, beside the
   * other render-time mirrors) — the resume machinery reads it;
   * do not redeclare it here. */
  const editionRef = useRef<MushafEditionId>('madani-1405');
  editionRef.current = edition;
  // v1.24: rapid edition switches — only the latest switch may commit.
  const editionSwitchSequence = useRef(0);

  /* One reader page, in the given edition (default: the selected
   *  one). Declared up here (not with the swipe code below) because
   *  selectEdition calls it. The cache is per page number and is
   *  dropped on an edition switch (see selectEdition), so a cached
   *  entry always belongs to the current edition. */
  const fetchPage = useCallback(
    async (n: number, ed: MushafEditionId = edition): Promise<ReaderPageData> => {
      /* The cache belongs to the current edition: a fetch for a
       * DIFFERENT edition (the selectEdition pre-fetch) must never
       * hit it — the entry for this page number is the old edition's
       * page. */
      const cached = pagesEditionRef.current[n] === ed ? pagesRef.current[n] : undefined;
      if (cached) return cached;
      // v1.15 offline page cache (ili-reader-pages-v1): previously
      // read pages open with no network.
      const d = await fetchReaderPageCached(n, ed);
      // v1.24: a fetch for a non-selected edition is only a preload
      // for selectEdition — committing it here would overwrite the
      // visible page slot with another edition's page.
      if (ed === editionRef.current) {
        pagesEditionRef.current = { ...pagesEditionRef.current, [n]: ed };
        // A simultaneous tap and prefetch can resolve the same request.
        // Keep refs current until React commits so mic rollover sees it too.
        pagesRef.current = {...pagesRef.current,[n]:d};
        setPages((p) => p[n] === d ? p : ({ ...p, [n]: d }));
      }
      return d;
    },
    [edition],
  );
  useEffect(() => {
    if (pagesEditionRef.current[page] !== edition) {
      void fetchPage(page, edition).catch(() => {});
    }
  }, [edition, page, fetchPage]);
  const [tajweedOn, setTajweedOn] = useState(true);
  /** Whether the coach saves session recordings on this device
   *  (Settings → Data Usage → "Save audio data"). The coach reads
   *  the settings document when a session ends; the state here only
   *  feeds the toggle's displayed value. */
  const [saveAudio, setSaveAudio] = useState(true);
  /** Which screen Settings opens on: the gear opens main (null);
   *  the book button seeds the Mushaf Layout screen. */
  const [settingsSeed, setSettingsSeed] = useState<SettingsScreenId | null>(null);
  const settingsSeedRef = useRef<SettingsScreenId | null>(null);
  settingsSeedRef.current = settingsSeed;
  useEffect(() => {
    try {
      const s = loadSettings();
      setEdition(editionFromSettings(s, getScriptPref()));
      setTajweedOn(s.tajweedColors ?? true);
      setSaveAudio(s.saveAudio ?? true);
      setTranslationId(s.translationId ?? DEFAULT_TRANSLATION_ID);
      // Tafsir: the Settings picker writes `ili_hifz_tafsir_v1`
      // (TAFSIR_KEY) — read it first, so the rosette sheet shows the
      // picked tafsir (audit M9); settings.tafsirId is the fallback.
      let tid = s.tafsirId ?? TAFSIR_ID;
      try {
        const stored = Number(window.localStorage.getItem(TAFSIR_KEY) ?? '');
        if (Number.isFinite(stored) && stored > 0) tid = stored;
      } catch {
        /* stored tafsir unreadable — settings value stands */
      }
      setTafsirId(tid);
    } catch {
      /* defaults stand */
    }
  }, []);
  /* Back-to-Features-menu handoff (2026-11-26, Mehran: back from a
   * feature must return to the Features menu, not the bare reader).
   * Feature screens link back to "/?dashboard=1"; on mount the reader
   * opens its hamburger Dashboard at once, then strips the param so
   * a later refresh does not re-open it. Client-side only — the
   * server page stays static.
   * Dashboard deep-link intent (2026-12-03): on a fresh profile the
   * service worker takes control AFTER this effect strips the param,
   * and PWAProvider's one-time reload lands on `/` with the Dashboard
   * lost. So the intent is remembered in sessionStorage while no
   * worker controls the page yet, and re-applied on the reloaded
   * mount (consumed at once). If the reload fired BEFORE this effect
   * ran, the param is still in the URL and no flag is ever set — the
   * param alone opens the Dashboard, no double-open. */
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(DASHBOARD_INTENT_KEY)) {
        window.sessionStorage.removeItem(DASHBOARD_INTENT_KEY);
        setOpenModal('dashboard');
      }
      const q = new URLSearchParams(window.location.search);
      if (q.get('dashboard') === '1') {
        setDashboardTab(q.get('tab'));
        setOpenModal('dashboard');
        if ('serviceWorker' in navigator && !navigator.serviceWorker.controller) {
          window.sessionStorage.setItem(DASHBOARD_INTENT_KEY, '1');
        }
        /* The param STAYS in the URL (2026-12-25): this history
         * entry is what Back from a feature returns to, and it must
         * reopen the Dashboard on the same tab. The overlay sync
         * below normalises dashboard=1 to panel=dashboard in place
         * (replaceState — no extra entry, no trap for a direct
         * Google visitor, whose Back still leaves the site). */
      }
    } catch {
      /* ignore — the reader opens normally */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Clear a leftover Dashboard intent when the Dashboard closes
   *  (2026-12-03): the flag is set only while the worker takeover
   *  reload is pending, but if that reload never fires (worker
   *  registration failed) the flag would otherwise sit in
   *  sessionStorage and a later refresh would re-open the Dashboard
   *  the user just closed. A transition out of 'dashboard' — close,
   *  Settings, Test — drops it. Tracked by previous value, not by
   *  "openModal is not dashboard", so the mount commit (openModal
   *  still null) never clears a flag the mount effect just set. */
  const prevModalRef = useRef<ReaderModal | null>(null);
  useEffect(() => {
    const prev = prevModalRef.current;
    prevModalRef.current = openModal;
    if (prev === 'dashboard' && openModal !== 'dashboard') {
      setDashboardTab(null);
      try {
        window.sessionStorage.removeItem(DASHBOARD_INTENT_KEY);
      } catch {
        /* ignore — the flag is best-effort */
      }
    }
  }, [openModal]);
  /** Open/close the search overlay from the URL, and re-run its
   *  query (overlay Back redesign, 2026-11-30). Runs on mount
   *  (direct load / refresh on `/?search=…`) and on every popstate
   *  (Back/Forward through the search entries). NEVER pushes —
   *  pushing here would corrupt the Back chain (a restore that
   *  pushes makes the user's Back press land on a duplicate entry).
   *  Declared immediately after the ?dashboard=1 effect, so the
   *  search wins if both params ever co-occur. The dashboard effect
   *  above strips only `dashboard` (rest preserved), so a
   *  `/?dashboard=1&search=…` URL still reaches here intact. */
  const syncSearchFromUrl = useCallback(() => {
    const q = new URLSearchParams(window.location.search).get('search');
    if (q === null) {
      setSearchRestoreQuery(undefined);
      setOpenModal((cur) => (cur === 'search' ? null : cur));
      return;
    }
    setSearchRestoreQuery(q); // '' = bare `/?search` → empty overlay
    setOpenModal('search');
  }, []);
  useEffect(() => {
    syncSearchFromUrl(); // mount: direct load / refresh
    window.addEventListener('popstate', syncSearchFromUrl);
    return () => window.removeEventListener('popstate', syncSearchFromUrl);
  }, [syncSearchFromUrl]);
  /** Open the search overlay AND push its history entry: a bare
   *  `/?search`, so Back with the overlay open (nothing tapped)
   *  closes the overlay instead of leaving the reader. No duplicate
   *  push when the URL already carries a search entry (e.g.
   *  reopening after Back landed on one). */
  const openSearch = useCallback(() => {
    overlaySuppressOnceRef.current = true;
    setOpenModal('search');
    if (typeof window !== 'undefined' &&
        !new URLSearchParams(window.location.search).has('search')) {
      searchEntryPushedRef.current = true;
      void router.push(`${window.location.pathname}?search`, { scroll: false });
    }
  }, [router]);
  /** Close the search overlay. The entry this session pushed is on
   *  top: pop it, and the popstate listener closes the overlay.
   *  Direct-load / refresh (no in-session entry): just close and
   *  strip the param — never back() out of the site. The strip is a
   *  plain history.replaceState, NOT router.replace: measured
   *  2026-11-30, router.replace('/', {scroll:false}) resolves but
   *  leaves the URL on /?search=… (Next no-ops this same-route param
   *  strip). replaceState is exact here — the overlay is already
   *  closed via state, `/` is static with no searchParams to fetch,
   *  and replaceState fires no popstate, so no restore loop. Same
   *  precedent as the ?dashboard=1 strip above. */
  const closeSearch = useCallback(() => {
    if (searchEntryPushedRef.current) {
      router.back();
      return;
    }
    setOpenModal(null);
    if (typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).has('search')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [router]);
  /* Settings subtree: the reader's translation + tafsir (Settings →
   * Translations / Tafsir). Defaults equal the reader's behaviour
   * before the screens existed (Khattab; Ibn Kathir Abridged). */
  const [translationId, setTranslationId] = useState(DEFAULT_TRANSLATION_ID);
  const [tafsirId, setTafsirId] = useState(TAFSIR_ID);
  /** The verse whose tafsir sheet is open (tapped ayah number), or null. */
  const [tafsirSheet, setTafsirSheet] = useState<string | null>(null);
  /* ---------------- overlay history (2026-12-25) ----------------
   * Browser Back closes ONE reader layer at a time and Forward
   * restores it, on every route this reader serves. The URL is
   * the record (lib/reader-history.ts): opening/deepening a layer
   * pushes an entry; closing it from the UI pops that entry (so
   * Forward reopens it); tab/context switches rewrite the current
   * entry. A direct load pushes NOTHING — Back leaves the site
   * exactly as before, never trapped by dummy entries. Search
   * keeps its own ?search= entries and is excluded here.
   * Android system Back is unchanged: CapacitorBackHandler still
   * unwinds the same layers through the modal/reader registries,
   * and the state changes it causes flow through this sync. */
  const overlaySnapshot: ReaderOverlayState = {
    panel:
      openModal && openModal !== 'search' ? openModal : null,
    dashboardTab: openModal === 'dashboard' ? dashboardTab : null,
    sheetTab: openModal === 'sheet' ? sheetTab : null,
    settingsStack: openModal === 'settings' ? settingsStack : [],
    tafsir: tafsirSheet,
    tafsirMode,
    immersive,
    modes: modesOpen,
  };
  const applyOverlayFromUrl = useCallback(() => {
    const state = parseOverlayState(
      new URLSearchParams(window.location.search),
    );
    overlayApplyingRef.current += 1;
    const token = overlayApplyingRef.current;
    overlayPrevRef.current = state;
    overlayEntryPushedRef.current =
      (window.history.state as { iliReaderOverlay?: boolean } | null)
        ?.iliReaderOverlay === true;
    setOpenModal((cur) => {
      if (state.panel) return state.panel;
      // Search owns its own param; only close non-search panels.
      return cur === 'search' ? cur : null;
    });
    setDashboardTab(state.dashboardTab);
    setSheetTab(state.sheetTab);
    setSettingsStack(state.settingsStack);
    settingsExpectRef.current = state.settingsStack.join(',');
    setSettingsRestore({
      stack: state.settingsStack as SettingsScreenId[],
      token,
      seeded:
        state.settingsStack.length === 1 &&
        state.settingsStack[0] === settingsSeedRef.current
          ? settingsSeedRef.current
          : null,
    });
    setTafsirSheet(state.tafsir);
    setTafsirMode(state.tafsirMode);
    setImmersive(state.immersive);
    setModesOpen(state.modes);
    // Backstop: if applying changed no state, the sync effect may
    // not run to consume the applying flag.
    window.setTimeout(() => {
      if (overlayApplyingRef.current === token) {
        overlayApplyingRef.current = 0;
      }
    }, 60);
  }, [setImmersive]);
  useEffect(() => {
    // Mount: honour a direct load's layers without pushing.
    if (overlayPrevRef.current === null) {
      const state = parseOverlayState(
        new URLSearchParams(window.location.search),
      );
      overlayPrevRef.current = state;
      // Normalise a legacy dashboard=1 entry in place (replace,
      // never push — a direct visitor's Back still leaves).
      const q = new URLSearchParams(window.location.search);
      if (q.get('dashboard') === '1') {
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}?${withOverlayState(q, state).toString()}`,
        );
      }
      if (!overlayEquals(state, EMPTY_OVERLAY)) applyOverlayFromUrl();
    }
    const onPop = () => applyOverlayFromUrl();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyOverlayFromUrl]);
  useEffect(() => {
    const prev = overlayPrevRef.current;
    if (prev === null) return;
    if (overlayApplyingRef.current > 0) {
      overlayApplyingRef.current = 0;
      // overlayPrevRef already holds the applied URL state; the
      // snapshot catches up on the next render and must not push
      // a duplicate entry for the layer Back/Forward just showed.
      return;
    }
    if (overlaySuppressOnceRef.current) {
      overlaySuppressOnceRef.current = false;
      overlayPrevRef.current = overlaySnapshot;
      return;
    }
    if (leavingReaderRef.current) {
      overlayPrevRef.current = overlaySnapshot;
      return;
    }
    // Packaged app: Android system Back is owned by
    // CapacitorBackHandler + the modal registries, exactly as
    // before — web history entries must never fight it.
    if ((window as unknown as { Capacitor?: unknown }).Capacitor) {
      overlayPrevRef.current = overlaySnapshot;
      return;
    }
    const action = overlayHistoryAction(prev, overlaySnapshot);
    overlayPrevRef.current = overlaySnapshot;
    if (action === 'none') return;
    const qs = withOverlayState(
      new URLSearchParams(window.location.search),
      overlaySnapshot,
    ).toString();
    const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (action === 'push') {
      window.history.pushState({ iliReaderOverlay: true }, '', url);
      overlayEntryPushedRef.current = true;
    } else if (action === 'back' && overlayEntryPushedRef.current) {
      // Pop the entry this layer pushed; popstate re-applies the
      // shallower state and Forward restores the layer.
      window.history.back();
    } else {
      window.history.replaceState(window.history.state, '', url);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    openModal,
    dashboardTab,
    sheetTab,
    settingsStack,
    tafsirSheet,
    tafsirMode,
    immersive,
    modesOpen,
  ]);

  /** Reveal the reader as a DESTINATION (Dashboard Resume/Read,
   *  Features→Mushaf, chapter-sheet jump): push a bare-reader entry
   *  instead of popping the layer's entry, so Back returns to the
   *  Dashboard/Features/sheet context and Forward reveals the
   *  reader again — no unmount, no position or model reset. */
  const pushReaderEntry = useCallback(() => {
    overlaySuppressOnceRef.current = true;
    const qs = withOverlayState(
      new URLSearchParams(window.location.search),
      EMPTY_OVERLAY,
    ).toString();
    const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.pushState({ iliReaderOverlay: true }, '', url);
    overlayEntryPushedRef.current = true;
    setOpenModal(null);
  }, []);
  const selectTranslation = useCallback((id: number) => {
    setTranslationId(id);
    try {
      saveSettings({ ...loadSettings(), translationId: id });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
    // v1.28 adoption 8: no whole-chapter translation prefetch on
    // translator change — it downloaded a full surah payload just
    // to warm the cache. The page translation fetch loads what is
    // on screen, validated, with retry (lib/page-translation.ts).
  }, []);
  const selectTafsir = useCallback((id: number) => {
    setTafsirId(id);
    try {
      saveSettings({ ...loadSettings(), tafsirId: id });
      // The surah pages keep their own copy of the choice (AyahClient
      // reads `TAFSIR_KEY`); write it too so both agree.
      window.localStorage.setItem(TAFSIR_KEY, String(id));
    } catch {
      /* storage unavailable — the choice applies this session */
    }
  }, []);
  /* Mushaf Type picker: switching editions re-renders the reader in
   *  the new print's own layout AND script — the page data is
   *  per-edition, so the current page is fetched in the new edition
   *  FIRST and the state only swaps once it lands (a failed fetch
   *  keeps the old edition). The page number is kept (the Madani
   *  editions differ by at most a page; Indo-Pak drifts by up to
   *  six) and clamped to the new edition's total. The old edition's
   *  cached pages and measured design widths are dropped with the
   *  swap — they belong to a different layout. */
  const selectEdition = useCallback(
    (id: MushafEditionId) => {
      const switchSequence = ++editionSwitchSequence.current;
      if (id === editionRef.current) return;
      // Capture the mic start intent before cancelRestore clears it:
      // the same ayah/surah stays chosen in the new print, or the
      // mic falls back to the new page head (Workstream C).
      const prevJumpSurah = jumpSurahRef.current;
      const prevRestoreAyah = lastRestoreRef.current?.ayah ?? null;
      // A deliberate edition switch wins over a pending restore.
      cancelRestore();
      // Same ayah, different print: convert by verse, not page number
      // (13/9-line prints have far more pages; keeping the number
      // would land in a different part of the Quran).
      // Convert by the topmost visible ayah when there is one, so
      // repeated lines/edition switches cannot drift backwards
      // page by page (first-verse conversion alone did).
      const topAyah = containerRef.current
        ? topmostAyahIn(containerRef.current)?.dataset.verseKey
        : undefined;
      const target = Math.min(
        topAyah ? editionPageForVerse(id, topAyah) : convertEditionPage(edition, page, id),
        totalPagesForEdition(id),
      );
      void fetchPage(target, id)
        .then((data) => {
          if (switchSequence !== editionSwitchSequence.current) return;
          editionRef.current = id;
          pagesEditionRef.current = { [target]: id };
          setEdition(id);
          if (target !== page) setPage(target);
          // Carry the start intent into the new edition (its page
          // numbers differ, the ayah does not) — Workstream C.
          const intent = editionSwitchIntent({
            jumpSurah: prevJumpSurah,
            lastRestoreAyah: prevRestoreAyah,
            topAyah: topAyah ?? null,
            targetPage: target,
            jumpSurahPage: prevJumpSurah
              ? (surahFirstPageForEdition(id)[prevJumpSurah.id] ?? null)
              : null,
          });
          setJumpSurah(intent.jumpSurah);
          lastRestoreRef.current = intent.lastRestore;
          setPages({ [target]: data });
          /* Continuous mode: restart the list at the new edition's
           * page — the range's other pages belong to the old
           * edition and are no longer cached. The pending prepend
           * baseline belongs to the old list too — drop it. */
          clearPrependState();
          if (isContinuous) {
            setTextRange({ start: target, end: target });
            setVisibleText(null);
          }
          try {
            saveSettings({ ...loadSettings(), mushafEdition: id, mushafLinesPerPage: linesPerPageForEdition(id) });
            setScriptPref(scriptForEdition(id));
          } catch {
            /* storage unavailable — the choice applies this session */
          }
        })
        .catch(() => {
          /* new edition's page failed to load — stay on the old one */
        });
    },
    [edition, page, fetchPage, layoutMode, setJumpSurah],
  );
  /* Lines per page (Settings only, v1.14): 13/16 are the real
   * Indo-Pak prints, 15 keeps the current script family. The open
   * mushaf changes at once, converting by ayah (selectEdition). */
  const selectLines = useCallback(
    (lines: MushafLinesPerPage) => {
      selectEdition(editionForLines(edition, lines));
    },
    [edition, selectEdition],
  );
  const toggleTajweed = useCallback((v: boolean) => {
    setTajweedOn(v);
    try {
      saveSettings({ ...loadSettings(), tajweedColors: v });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
  }, []);
  /** Settings subtree (commit E): Data Usage — whether the coach
   *  saves session recordings. The coach reads the document when a
   *  session ends, so persisting is the whole job here. */
  const toggleSaveAudio = useCallback((v: boolean) => {
    setSaveAudio(v);
    try {
      saveSettings({ ...loadSettings(), saveAudio: v });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
  }, []);
  /* Settings subtree (2026-11-25): the Marking / Hidden Verses /
   * Listening choices the Settings screens own, kept as reader state
   * so they apply at once (the settings document is the persisted
   * copy — each handler writes it too). Defaults equal the reader's
   * behaviour before the screens existed. */
  const [detectMistakes, setDetectMistakes] = useState(true);
  const detectMistakesRef = useRef(true);
  const [hideMarkers, setHideMarkers] = useState(false);
  const [mistakeMarkingOn, setMistakeMarkingOn] = useState(true);
  const [similarOn, setSimilarOn] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);
  const playSpeedRef = useRef(1);
  const [frequentMistakes, setFrequentMistakes] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    try {
      const s = loadSettings();
      setDetectMistakes(s.detectMistakes !== false);
      detectMistakesRef.current = s.detectMistakes !== false;
      setHideMarkers(s.hideAyahMarkers === true);
      setMistakeMarkingOn(s.highlightMistakes !== false);
      setSimilarOn(s.colorSimilarPhrases === true);
      // Play speed: read through lib/listen-speed — the Settings →
      // Listening choice (ili_hifz_listen_v1) wins, settings.playSpeed
      // is the fallback (audit M1: the reader ignored the Settings
      // speed because it read playSpeed only).
      const sp = readListenSpeed();
      setPlaySpeed(sp);
      playSpeedRef.current = sp;
    } catch {
      /* defaults stand */
    }
    setFrequentMistakes(loadFrequentMistakeKeys());
  }, []);
  /* The word-level mistake history is written by the coach and the
   *  test page, not by the reader — the reader's own takes keep
   *  their mistakes in session state only. The set is therefore
   *  loaded once per mount above (a return from the coach remounts
   *  the reader), and the Marking toggle flips `mistakeMarkingOn`
   *  live without re-reading the store. */
  const toggleDetectMistakes = useCallback((v: boolean) => {
    setDetectMistakes(v);
    detectMistakesRef.current = v;
    try {
      saveSettings({ ...loadSettings(), detectMistakes: v });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
    // Switched off mid-take: the live red words go away at once —
    // detection off means no flags, not stale ones.
    if (!v) setMistakeMap(new Map());
  }, []);
  const toggleHideMarkers = useCallback((v: boolean) => {
    setHideMarkers(v);
    try {
      saveSettings({ ...loadSettings(), hideAyahMarkers: v });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
  }, []);
  const toggleMistakeMarking = useCallback((v: boolean) => {
    setMistakeMarkingOn(v);
    try {
      saveSettings({ ...loadSettings(), highlightMistakes: v });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
  }, []);
  const toggleSimilar = useCallback((v: boolean) => {
    setSimilarOn(v);
    try {
      saveSettings({ ...loadSettings(), colorSimilarPhrases: v });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
  }, []);
  const changePlaySpeed = useCallback((v: number) => {
    setPlaySpeed(v);
    playSpeedRef.current = v;
    // Write both speed stores (lib/listen-speed) so Settings →
    // Listening and the reader agree (audit M1).
    try {
      writeListenSpeed(v);
    } catch {
      /* storage unavailable — the choice applies this session */
    }
    // Apply to a playing clip at once; playNext applies it to the
    // next clip.
    try {
      if (playAudioRef.current) playAudioRef.current.playbackRate = v;
    } catch {
      /* no audio element yet */
    }
  }, []);
  /* v1.15 page zoom: a multiplier on the fit-to-column scale. A-/A+,
   * pinch and double-tap change ONLY this scale — never a font size —
   * so line count, word positions and page boundaries cannot move. */
  const [mushafZoom, setMushafZoom] = useState(1);
  const epoch148=useRef(0);
  const mushafZoomRef = useRef(1);
  mushafZoomRef.current = mushafZoom;
  const data = pages[page] ?? initial;

  /* Continuous modes (2026-11-25 refinement pass; Translation
   * joined 2026-11-26, Part 2): the loaded page range. The anchor
   * is `page`; the range grows downward as the user scrolls
   * (fetchPage fills the pages cache) and upward when they scroll
   * back. `page` itself never changes while scrolling, so a scroll
   * can never interrupt a live mic take or playback — the take's
   * reference text is the anchor page's ayahs. */
  const [textRange, setTextRange] = useState<{ start: number; end: number } | null>(null);
  const textRangeRef = useRef<{ start: number; end: number } | null>(null);
  textRangeRef.current = textRange;
  /* The position the user is actually looking at in a continuous
   * mode — drives the pill, the header row, the bookmark and the
   * mic/playback scope. `ayah` is the verse_key of the topmost
   * visible ayah (RESUME FIX 2026-11-26): the scroll tracker reads
   * it from the ayah element's data-verse-key, and the position
   * saver stores it, so a reopen lands on the exact ayah, not just
   * the page top. Null in Book mode (the whole page is in view)
   * and before the first scroll check. */
  const [visibleText, setVisibleText] = useState<{ surah: number; page: number; juz: number; hizb: number; ayah: string | null } | null>(null);
  /* v1.21 velocity-aware mount window: pre-render ahead in the
   * scroll direction (down: visible-1..+2, up: visible-2..+1),
   * still max 4 mounted pages. */
  const [scrollDir, setScrollDir] = useState<1 | -1>(1);
  const scrollDirRef = useRef<1 | -1>(1);
  const visibleTextRef = useRef(visibleText);
  visibleTextRef.current = visibleText;
  /* The page the reader is effectively on: the visible page in a
   * continuous mode, the anchor page otherwise. */
  const visiblePage = isContinuous && visibleText ? visibleText.page : page;
  /* Prepending a page above the viewport: the scrollHeight before
   * the new page's verses arrive, so the scroll position can be
   * preserved once they render. Set by the upward extend, consumed
   * ONLY by the compensation effect when the prepend actually lands
   * (delta > 0), released on a fetch failure, and cleared whenever
   * the list itself is reset (a jump or edition switch) — the
   * baseline belongs to the old list, and a stale one would corrupt
   * the next compensation. While it is set, extend() fires nothing:
   * a second range change before the compensation runs would
   * overwrite it (see extend). */
  const pendingPrependRef = useRef<number | null>(null);
  /* Anchor for the prepend compensation (2026-11-29 jump-back fix):
   * the topmost ayah at the moment the prepend was armed, with its
   * document offset. The compensation measures how far THAT element
   * moved — i.e. exactly the height added above the viewport — so
   * a page appended below the viewport in the same commit (e.g. the
   * landing grow branch) can never be consumed as prepend height. */
  const prependAnchorRef = useRef<{ key: string; top: number } | null>(null);
  /* scrollTop at the moment a prepend was armed (2026-11-29 WebKit
   * follow-up): the compensation subtracts movement the browser
   * already applied (native scroll anchoring, where the engine
   * honours it despite [overflow-anchor:none] — older iOS ignores
   * the property), so the shift is never applied twice. Set and
   * cleared with pendingPrependRef. */
  const prependScrollTopAtArmRef = useRef<number | null>(null);
  /* First-touch scroll jump-back (2026-11-29): the upward prepend
   * used to arm while the user scrolled DOWN and its compensation
   * then erased the user's own scroll (see check() and the
   * compensation effect). The refs + helpers below make the
   * compensation (a) count only browser-applied movement, and
   * (b) never issue its write while a touch owns the scroll. */
  /* scrollTop sampled by the prepend sampler on the last animation
   * frame before the prepended page was inserted. The sampler reads
   * the LIVE scrollTop (not scroll events, which iOS defers during
   * momentum), so this is at most one frame stale at insertion
   * time — the baseline the insertion jump is classified against. */
  const prependSampledScrollTopRef = useRef<number | null>(null);
  /* Browser-applied movement at insertion (0, or the inserted
   * height H when the engine anchored the view itself despite
   * [overflow-anchor:none]). Classified once, on the commit that
   * inserts the prepended page (see the compensation effect), and
   * reused on later runs — a later textPages change (e.g. an
   * append below) must not re-derive it from post-insertion
   * samples, which already contain the shift. */
  const prependBrowserAppliedRef = useRef<number | null>(null);
  /* Last time the sampler saw scrollTop move — the settle signal
   * for the compensation write (momentum moves scrollTop with no
   * touch events at all, so no gesture timestamp can stand in). */
  const prependLastMoveAtRef = useRef(0);
  /* Compensation computed but not yet applied: { delta, waitsLeft,
   * writesLeft }. delta = inserted height − browser-applied
   * movement; it is time-invariant (the user's later scrolling
   * does not change it), so holding it until the scroll settles
   * stays exact. waitsLeft bounds the settle wait (100 ms ticks);
   * writesLeft bounds read-back retries. */
  const pendingCompensationRef = useRef<{
    delta: number;
    waitsLeft: number;
    writesLeft: number;
  } | null>(null);
  const prependSamplerRafRef = useRef(0);
  const compensationTimerRef = useRef<number | null>(null);
  /* Held upward insertion (2026-12-29 wobble fix, see
   * lib/scroll-prepend): on non-Chromium engines the previous
   * page is fetched immediately but only INSERTED once the
   * scroll settles (or a 3s no-progress deadline passes), so the deferred
   * compensation never lets the reading text jump a page height
   * and snap back. Token identity invalidates a hold superseded
   * by a jump/edition switch. */
  const heldPrependRef = useRef<{ target: number } | null>(null);
  const heldPrependTimerRef = useRef<number | null>(null);
  const syncCompensationRef = useRef<boolean | null>(null);
  const syncCompensation = () => {
    if (syncCompensationRef.current === null)
      syncCompensationRef.current = chromiumSyncCompensation(
        typeof navigator !== 'undefined' ? navigator.userAgent : '',
      );
    return syncCompensationRef.current;
  };
  const stopPrependSampler = () => {
    if (prependSamplerRafRef.current) {
      cancelAnimationFrame(prependSamplerRafRef.current);
      prependSamplerRafRef.current = 0;
    }
  };
  /* Sample the live scrollTop every frame while a prepend is
   * pending. Starts in extend() at arm time; stops when the
   * prepend state is cleared. It never depends on scroll events,
   * so it tracks the viewport through a touch drag and through
   * iOS momentum, where scroll events are deferred. */
  const startPrependSampler = () => {
    stopPrependSampler();
    const tick = () => {
      const el = containerRef.current;
      if (!el || pendingPrependRef.current === null) {
        prependSamplerRafRef.current = 0;
        return;
      }
      const cur = el.scrollTop;
      const prev = prependSampledScrollTopRef.current;
      if (prev !== null && Math.abs(cur - prev) > 0.5)
        prependLastMoveAtRef.current = Date.now();
      prependSampledScrollTopRef.current = cur;
      prependSamplerRafRef.current = requestAnimationFrame(tick);
    };
    prependSamplerRafRef.current = requestAnimationFrame(tick);
  };
  /* The compensation write may only be issued once no touch owns
   * the scroll and the viewport has been still for ~150 ms — a
   * programmatic scrollTop write issued during a touch-driven
   * scroll or momentum is silently dropped or overridden by the
   * in-flight fling on iOS 27. */
  const isCompensationSettled = () => {
    if (touchActiveRef.current) return false;
    if (Date.now() - lastTouchEndRef.current < 150) return false;
    if (Date.now() - prependLastMoveAtRef.current < 150) return false;
    return true;
  };
  /* Drop every piece of prepend state at once: the range guard,
   * the compensation baseline, the sampler, and any pending
   * compensation write / settle waiter. Used by the compensation
   * effect once the write is verified, by the fetch-failure path,
   * and by every list reset (jump / edition switch / layout
   * change) — a baseline from the old list would corrupt the
   * next compensation. */
  const clearPrependState = () => {
    stopPrependSampler();
    if (compensationTimerRef.current !== null) {
      window.clearTimeout(compensationTimerRef.current);
      compensationTimerRef.current = null;
    }
    if (heldPrependTimerRef.current !== null) {
      window.clearTimeout(heldPrependTimerRef.current);
      heldPrependTimerRef.current = null;
    }
    heldPrependRef.current = null;
    pendingPrependRef.current = null;
    prependAnchorRef.current = null;
    prependScrollTopAtArmRef.current = null;
    prependSampledScrollTopRef.current = null;
    prependBrowserAppliedRef.current = null;
    pendingCompensationRef.current = null;
  };
  /* Issue the pending compensation write and verify it landed:
   * scrollTo({ behavior: 'instant' }) goes through the WebKit
   * path that halts in-flight momentum, where a bare scrollTop
   * assignment is dropped on iOS 27. The delta is re-applied from
   * the LIVE scrollTop on each attempt (target = now + delta),
   * which stays exact no matter how far the user scrolled since
   * the compensation was computed. A clamped write (target past
   * the end of the list) counts as landed. */
  const attemptCompensationWrite = () => {
    const mainEl = containerRef.current;
    const pending = pendingCompensationRef.current;
    if (!mainEl || !pending) {
      clearPrependState();
      return;
    }
    const max = Math.max(0, mainEl.scrollHeight - mainEl.clientHeight);
    const target = Math.min(
      Math.max(0, mainEl.scrollTop + pending.delta),
      max,
    );
    mainEl.scrollTo({ top: target, behavior: 'instant' });
    if (syncCompensation()) {
      /* Chromium applies the write synchronously: verify in the
       * same frame, before paint and before the user's next
       * scroll movement can contaminate the read-back (a
       * next-frame check would mistake fast upward momentum for
       * a dropped write and re-apply the delta — a second jump).
       * A shortfall retries only the exact remainder, settled. */
      const now = mainEl.scrollTop;
      if (Math.abs(now - target) <= 2 || now >= max - 1) {
        clearPrependState();
        return;
      }
      if (pending.writesLeft > 0) {
        pending.writesLeft -= 1;
        pending.delta = target - now;
        scheduleCompensationAttempt();
      } else {
        clearPrependState();
      }
      return;
    }
    requestAnimationFrame(() => {
      const el = containerRef.current;
      const still = pendingCompensationRef.current;
      if (!el || !still) return;
      const now = el.scrollTop;
      const maxNow = Math.max(0, el.scrollHeight - el.clientHeight);
      if (Math.abs(now - target) <= 2 || now >= maxNow - 1) {
        clearPrependState();
        return;
      }
      /* The write was dropped — the scroll is still owned (a new
       * gesture started in the same frame, or momentum resumed).
       * Retry from the live position once the scroll settles;
       * the budget bounds this so a perpetually-moving viewport
       * cannot block range extension forever. */
      if (still.writesLeft > 0) {
        still.writesLeft -= 1;
        scheduleCompensationAttempt();
      } else {
        clearPrependState();
      }
    });
  };
  /* Wait for a quiet window, then attempt the pending
   * compensation write. One waiter at a time; the wait is
   * bounded (waitsLeft × 100 ms ≈ 3 s — far past any momentum
   * fling), after which the write is attempted anyway and the
   * read-back retry above covers a dropped write. */
  const scheduleCompensationAttempt = () => {
    if (compensationTimerRef.current !== null) return;
    compensationTimerRef.current = window.setTimeout(() => {
      compensationTimerRef.current = null;
      const pending = pendingCompensationRef.current;
      if (!pending) return;
      if (!isCompensationSettled()) {
        if (pending.waitsLeft > 0) {
          pending.waitsLeft -= 1;
          scheduleCompensationAttempt();
        } else {
          attemptCompensationWrite();
        }
        return;
      }
      attemptCompensationWrite();
    }, 100);
  };
  /* Font-swap re-anchor baseline (2026-11-29 WebKit follow-up,
   * item e): the topmost ayah and where it sat in the viewport,
   * with the scrollHeight / scrollTop / textPages identity they
   * were measured against. Refreshed by check() on every tracked
   * scroll and by the ResizeObserver effect on every content
   * change; when scrollHeight moves with scrollTop and textPages
   * unchanged, the content shifted under a stationary viewport
   * (a webfont swap) and the observer re-anchors the recorded
   * ayah to its recorded viewport position. */
  const fontAnchorRef = useRef<{
    key: string;
    viewportTop: number;
    scrollHeight: number;
    scrollTop: number;
    pages: unknown;
  } | null>(null);
  /* A range-extension fetch in flight (one page at a time — the
   * scroll check must not cascade-load pages while data is still
   * arriving). */
  const textExtendingRef = useRef(false);
  /* Latest scroll check(), re-run after a downward append lands so
   * preloading chains until the buffer is full instead of waiting
   * for another swipe (stuck-loading guard, 2026-12-26; scroll
   * behaviour itself is the restored pre-V6 code). */
  const scrollCheckRef = useRef<(() => void) | null>(null);
  /* Last deliberate scroll (user) — the follow-the-word scroll
   * during a mic take must not fight one. Programmatic scrolls
   * (follow-the-word) set programmaticScrollRef instead. */
  const lastUserScrollRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  /* First-touch scroll jump-back (2026-11-29): whether a touch or
   * pointer currently owns the scroll. Stamped by the scroll
   * listener effect (touchstart/touchend, pointerdown/up on
   * <main>) — read by the prepend-compensation settle check, the
   * follow-the-word drag gate, and verifyLanding's pointer-down
   * refusal. A timestamp alone cannot stand in: momentum keeps
   * scrolling after touchend with no further gesture events. */
  const touchActiveRef = useRef(false);
  const pointerDownRef = useRef(false);
  const lastTouchEndRef = useRef(0);
  /* scrollTop seen by the previous check() run — the direction
   * signal for the upward-prepend gate (see check()). Updated at
   * the end of every check() run. */
  const lastCheckScrollTopRef = useRef<number | null>(null);
  /* The most recently lit word (mic correct event or Listen's
   * sounding word) — the follow-the-word scroll reads this. */
  const latestLitKeyRef = useRef<string | null>(null);
  /* The loaded pages in a continuous mode, in order, with their verses
   *  AND their tajweed data — the continuous modes colour from the
   *  same per-page tajweed the Book reader uses (2026-11-26: the
   *  memo used to drop tajweed here, so Quran Text / Translation
   *  never had any colours to show). */
  const textPages = useMemo(() => {
    if (!textRange) return [];
    const out: { page: number; verses: MushafVerse[]; meta: ReaderPageData['meta']; tajweed: ReaderPageData['tajweed'] }[] = [];
    for (let p = textRange.start; p <= textRange.end; p++) {
      const d = pages[p];
      if (d && pagesEditionRef.current[p] === edition) {
        out.push({ page: p, verses: d.verses, meta: d.meta, tajweed: d.tajweed });
      }
    }
    return out;
  }, [textRange, pages, edition]);
  /* Identity of the loaded continuous pages, for the font-swap
   * re-anchor (2026-11-29 WebKit follow-up, item e): the
   * ResizeObserver callback must tell a range/data change (new
   * baseline) from a content shift under a stationary viewport
   * (re-anchor). Synced in declaration order before the
   * continuous scroll effect, so check() reads the fresh identity
   * when it refreshes the anchor baseline. */
  const textPagesRef = useRef(textPages);
  useEffect(() => {
    textPagesRef.current = textPages;
  }, [textPages]);
  /* The passage the mic / Listen should use: in a continuous mode
   * the surah the user is actually looking at, on the VISIBLE PAGE
   * ONLY (2026-11-27: the passage used to span the whole loaded
   * range, so the checker expected head words — whole ayahs above
   * the viewport — the reciter never started on; narrowing it to the
   * page shrinks that head to at most one page, and the anchor floor
   * covers the rest). Otherwise the current page's first surah. */
  const activeExpected = useMemo(() => {
    if (isContinuous) {
      const surah =
        visibleText?.surah ??
        (textPages.length > 0 ? pageExpected(textPages[0].verses)?.surah : undefined);
      if (!surah) return null;
      // Visible page only; before the first scroll check (no
      // visibleText yet) the first loaded page. If that page has no
      // verses of the visible surah (should not happen — the surah
      // comes from that page), fall back to the whole loaded range
      // rather than reporting nothing to recite.
      const pages =
        visibleText != null
          ? textPages.filter((pg) => pg.page === visibleText.page)
          : textPages.slice(0, 1);
      const verses: MushafVerse[] = [];
      for (const pg of pages) {
        for (const v of pg.verses) {
          if (v.verse_key.startsWith(`${surah}:`)) verses.push(v);
        }
      }
      if (verses.length === 0) {
        for (const pg of textPages) {
          for (const v of pg.verses) {
            if (v.verse_key.startsWith(`${surah}:`)) verses.push(v);
          }
        }
      }
      if (verses.length === 0) return null;
      return pageExpected(verses);
    }
    return pageExpected(data.verses);
  }, [layoutMode, visibleText, textPages, data]);
  /**
   * Mic round 2, Job 2 (114:1 fix): the passage for a GIVEN surah on
   * the visible page. `activeExpected` above is memoised from
   * `visibleText` STATE, which can lag the live topmost ayah — and a
   * session covers one surah, so on a two-surah page (604: 113 +
   * 114) a tap whose topmost ayah is the SECOND surah built a
   * first-surah-only passage and the recited surah could never be
   * scored (the engine locked 114:1:1–4 at confidence 1.00 on both
   * Tilawa versions, but the declared passage didn't contain it).
   * The tap-time and restart paths call this with the topmost ayah's
   * surah from `visibleTextRef` (live — the scroll check writes the
   * ref synchronously, state follows on re-render), so the passage
   * always covers the ayah being recited. Null when the loaded
   * range has no verses of that surah — callers then keep
   * `activeExpected` (today's behaviour) rather than failing.
   */
  const expectedForSurah = useCallback(
    (surah: number) => {
      // v1.37: passage extends
      // beyond the page end using every loaded page (continuous
      // range + page cache), so reciting past the page bottom stays
      // inside the declared passage instead of running off its end.
      {
        const lists: MushafVerse[][] = [
          ...textPages.map((pg) => pg.verses),
          ...Object.values(pagesRef.current).map((pg) => pg.verses),
          data.verses,
        ];
        const ext = extendedExpected(surah, lists);
        if (ext) return ext;
      }
      const vt = visibleTextRef.current ?? visibleText;
      const verses: MushafVerse[] = [];
      if (isContinuous) {
        const pages =
          vt != null ? textPages.filter((pg) => pg.page === vt.page) : textPages.slice(0, 1);
        for (const pg of pages) {
          for (const v of pg.verses) {
            if (v.verse_key.startsWith(`${surah}:`)) verses.push(v);
          }
        }
        if (verses.length === 0) {
          for (const pg of textPages) {
            for (const v of pg.verses) {
              if (v.verse_key.startsWith(`${surah}:`)) verses.push(v);
            }
          }
        }
      } else {
        for (const v of data.verses) {
          if (v.verse_key.startsWith(`${surah}:`)) verses.push(v);
        }
      }
      if (verses.length === 0) return null;
      return pageExpected(verses);
    },
    [isContinuous, visibleText, textPages, data],
  );
  /* IndexedDB mirror (2026-11-25 final pass): migrateToIdb() used to
   * run only in the /hifz/* AppShell, so the landing page `/` never
   * created the `ili-hifz` database until the first write — a reader
   * session saved from `/` would have had no mirror yet. The landing
   * page is the reader, so it migrates on mount too. Idempotent
   * (openDb is cached, put() overwrites the same keys), and the
   * AppShell call stays for /hifz/* visits. */
  useEffect(() => {
    void migrateToIdb();
  }, []);
  useEffect(() => {
    try {
      const v = window.localStorage.getItem('ili_reader_layout_v1');
      // Book layout removed: only Mushaf Page ('text') and
      // Translation remain. Stored 'text' and 'book' both migrate to
      // the fixed-layout mushaf mode.
      if (v === 'text' || v === 'translation') setLayoutMode(v);
      else if (v === 'book') {
        try {
          window.localStorage.setItem('ili_reader_layout_v1', 'text');
        } catch {
          /* storage unavailable — the 'text' default stands */
        }
      }
      setPageFlow(readPageFlow());
      const z = Number(window.localStorage.getItem('ili_reader_mushaf_zoom_v1'));
      if (Number.isFinite(z) && z >= 0.5 && z <= 3) {
        setMushafZoom(z);
      } else {
        // Migrate the old flowing-text size to an equivalent page
        // zoom (1.6rem was the default = fit width).
        const s = Number(window.localStorage.getItem('ili_reader_text_size_v1'));
        if (Number.isFinite(s) && s >= 1.2 && s <= 2.2) {
          setMushafZoom(Math.min(3, Math.max(0.5, s / 1.6)));
        }
      }
    } catch {
      /* storage unavailable — defaults stand */
    }
  }, []);
  /* WORD PLAY TIP (2026-11-27): first reader open since the word
   *  feature shipped shows the tip once; the flag is written on
   *  first show so it never reappears, even if the user never taps
   *  Got it. */
  useEffect(() => {
    try {
      if (window.localStorage.getItem('ili_reader_word_tip_seen_v1') !== '1') {
        window.localStorage.setItem('ili_reader_word_tip_seen_v1', '1');
        setShowWordTip(true);
      }
    } catch {
      /* storage unavailable — the tip just never shows */
    }
  }, []);
  /* ------------------- resume position (2026-11-26) -------------------
   * Mehran: closing the tool must return to the same position.
   * Until now this reader never saved or restored position at all
   * — every fresh open was page 1 — while /hifz/mushaf persisted
   * it under `ili_mushaf_reader_pos_v1`. This ports that mechanism
   * here, on the SAME key (see lib/reader-position.ts), extended
   * with the layout, the edition and the visible ayah, so a reopen
   * lands on the exact ayah in the right layout and edition.
   * Covers all three layouts: Book restores the page; Quran Text
   * and Translation restore the page AND scroll the saved ayah to
   * the top of the viewport. The server still renders page 1 for
   * first paint (it cannot read localStorage). The client jump runs
   * in a LAYOUT effect, so it lands before the browser paints the
   * hydrated page — and while the restore is pending the reader
   * chrome + list stay visibility:hidden (see restoreHiding), so
   * neither page 1 nor the target page's top is ever painted
   * (Class A flash, 2026-11-28: the old passive-effect restore let
   * both paint before its 100ms-timeout scroll).
   * Precedence: an explicit position in the URL beats the stored
   * spot (`?page=` deep link; `?mode=` — e.g. a recite landing —
   * skips the restore entirely). `?dashboard=1` is NOT a position:
   * the dashboard still opens over the reader (its own mount
   * effect above), and the reader underneath restores as usual, so
   * closing the dashboard lands where the user was reading.
   * In-session jumps (ChapterSheet, search result, gift) run after
   * mount, so they naturally win over the one-shot restore — and
   * each of them clears any pending restore scroll. */
  const restoringRef = useRef(false);
  const restoreSkippedRef = useRef(false);
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRestoreRef = useRef<{ page: number; ayah: string | null; since: number } | null>(null);
  /** The restore this session is landing (page + saved ayah), kept
   *  after pendingRestoreRef clears so the post-landing verification
   *  can re-check — and re-land — it. */
  const lastRestoreRef = useRef<{ page: number; ayah: string | null } | null>(null);
  /** How many times the current restore has landed (initial landing
   *  + verification re-landings). Capped — a restore that cannot
   *  land must never retry forever. */
  const restoreLandingsRef = useRef(0);
  /** When (epoch ms) the current restore last landed. The
   *  verification only re-scrolls if the scroll position is still
   *  the landing one — a user who has scrolled away must never be
   *  yanked back. */
  const restoreLandedAtRef = useRef(0);
  /** Whether the document.fonts.ready re-verification hook has been
   *  attached for the current restore (one hook per restore). */
  const fontsHookedRef = useRef(false);
  /** Whether the armed pending restore is a SHEET JUMP (2026-11-29):
   *  a ChapterSheet tap arms the same landing machinery as the mount
   *  restore, but with the tapped row's first ayah as the anchor —
   *  and when it lands, that anchor (not the tracker's topmost) is
   *  written to the stored position (see doScroll). Cleared by
   *  cancelRestore and by the landing write itself. */
  const jumpLandingRef = useRef(false);
  /** Bump to re-run the restore-landing effect when the
   *  verification re-arms a restore (a ref change alone would not
   *  re-render). */
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  /** While a restore is pending, the reader chrome (top bar, word
   *  tip, header row) and the scroll list render visibility:hidden:
   *  the page-top state the restore scrolls away from (the previous
   *  surah's tail, or page 1 before the target page arrives) must
   *  never be painted (Class A flash, 2026-11-28). Layout is
   *  preserved, so the restore scroll still measures correctly.
   *  Cleared the moment the restore lands, or when it is cancelled
   *  / gives up. */
  const [restoreHiding, setRestoreHidingState] = useState(false);
  const restoreHidingRef = useRef(false);
  const setRestoreHiding = useCallback((v: boolean) => {
    restoreHidingRef.current = v;
    setRestoreHidingState(v);
  }, []);
  /** Where the restore scroll landed (scrollTop). The upward-extend
   *  branch must not fire off this position (see check()). */
  const restoreLandingScrollTopRef = useRef<number | null>(null);
  /** Last scrollTop observed on a real (non-programmatic) scroll
   *  event (2026-11-29 jump-back fix): stamped with the landing
   *  value by doScroll itself and updated in the scroll listener.
   *  verifyLanding used to compare this against the landing
   *  position — it no longer does (2026-11-29 WebKit follow-up):
   *  on iOS scroll events are deferred during momentum scrolling,
   *  so the ref is stale at verify time and the live
   *  mainEl.scrollTop is read instead. Kept as the last observed
   *  position. */
  const lastObservedScrollTopRef = useRef<number | null>(null);
  /** When (epoch ms) the current restore was armed (2026-11-29):
   *  a gesture after arming but before the landing stamp (a flick
   *  whose momentum carries the view down after landing) still
   *  counts as the user having moved, even though
   *  lastUserScrollRef <= restoreLandedAtRef for it. */
  const restoreArmedAtRef = useRef(0);
  /** Monotonic landing counter (2026-11-29): the scrollTo(0) race
   *  fix compares the counter captured at schedule time with the
   *  counter at fire time — a landing in between, even in the same
   *  millisecond, must suppress the zeroing. */
  const restoreLandedSeqRef = useRef(0);
  /** Until when (epoch ms) a restore is still settling. Saves are
   *  skipped until then, so a transient position shown while the
   *  range settles can never overwrite the restored spot. */
  const restoreSettleUntilRef = useRef(0);
  const storedAtMountRef = useRef<string | null>(null);
  const lastSavedRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Cancel a pending restore scroll (a deliberate jump wins). */
  const cancelRestore = useCallback(() => {
    pendingRestoreRef.current = null;
    lastRestoreRef.current = null;
    jumpLandingRef.current = false;
    if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
    restoreTimerRef.current = null;
    restoringRef.current = false;
    restoreLandingScrollTopRef.current = null;
    restoreSettleUntilRef.current = 0;
    fontsHookedRef.current = false;
    setRestoreHiding(false);
  }, []);
  /** Arm the restore-landing machinery for a sheet jump (2026-11-29):
   *  the tapped row's first ayah becomes the landing anchor, exactly
   *  as the mount restore's saved ayah is. The list-restart effect
   *  skips its scrollTo(0) while a restore is pending, and the
   *  landing effect scrolls the anchor to the top once the target
   *  page renders (growing the range first when the anchor sits too
   *  low on the page — the same path the mount restore takes, so a
   *  mid-page start lands on its own ayah instead of the previous
   *  row's tail). Saves are held until the landing settles (see
   *  restoreSettleUntilRef): without this, the debounced save fired
   *  off the page-top transient — while the target page is still
   *  arriving — would store the previous row's tail before the
   *  landing scroll ever runs. The restoreAttempt bump re-runs the
   *  landing effect even when the target page is already in view
   *  (same-page tap: no textPages change would trigger it). */
  const armJumpLanding = useCallback((targetPage: number, ayahKey: string) => {
    pendingRestoreRef.current = { page: targetPage, ayah: ayahKey, since: Date.now() };
    lastRestoreRef.current = { page: targetPage, ayah: ayahKey };
    restoreLandingsRef.current = 0;
    restoreLandedAtRef.current = 0;
    fontsHookedRef.current = false;
    jumpLandingRef.current = true;
    restoreArmedAtRef.current = Date.now();
    /* Port the mount restore's guards to sheet jumps (2026-11-29
     * jump-back fix): while the landing is pending the tracker must
     * not extend the range (check() tests restoringRef) and the
     * reader stays hidden, so the user cannot start scrolling a
     * view the landing is about to move. Every exit path clears
     * both — finishRestore, cancelRestore, the grow give-up timer
     * (via cancelRestore) and the landing reveal itself. */
    restoringRef.current = true;
    setRestoreHiding(true);
    restoreSettleUntilRef.current = Date.now() + 8000;
    setRestoreAttempt((a) => a + 1);
  }, []);
  /** Write the current visible position now. Book: the anchor page
   * (the whole page is in view). Continuous: the visible page +
   * the topmost visible ayah. The anchor `page` never moves while
   * scrolling in a continuous mode, so it must NOT be written —
   * visibleText is the position there. */
  const savePosition = useCallback(() => {
    // A session that skipped the restore (explicit ?mode= landing)
    // owns no position — never let it overwrite the stored spot.
    if (restoreSkippedRef.current) return;
    // Never save while a restore is landing or settling: the restore
    // scroll + the range extension that follows it can briefly show
    // the previous page's tail (seen 2026-11-28: a Juz 30 restore
    // showed p581/77:23 for ~3s), and saving then would overwrite
    // the good restored spot with the transient one — self-reinforcing,
    // because every reopen then restores to the wrong page.
    if (restoringRef.current) return;
    if (Date.now() < restoreSettleUntilRef.current) return;
    try {
      const layout = layoutModeRef.current;
      const continuous =
        layout === 'translation' ||
        (layout === 'text' && pageFlowRef.current === 'continuous');
      const vt = visibleTextRef.current;
      const page = continuous ? vt?.page ?? pageRef.current : pageRef.current;
      const ed = editionRef.current;
      const pos: ReaderSavedPos = {
        page: Math.min(totalPagesForEdition(ed), Math.max(1, page)),
        mode: continuous ? 'continuous' : 'page',
        zoom: 1,
        frac: 0,
        layout,
        edition: ed,
        ayah: continuous ? vt?.ayah ?? null : null,
      };
      const raw = writeReaderSavedPos(pos);
      if (raw) lastSavedRef.current = raw;
    } catch {
      /* storage unavailable */
    }
  }, []);
  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(savePosition, 800);
  }, [savePosition]);
  /* Restore on mount. A LAYOUT effect (not a passive one): the
   * state writes below must flush before the browser paints the
   * hydrated page, or page 1 paints first and the restore flashes
   * it. Declared after the settings/layout mount effects above;
   * its storage writes (layout + edition) still win, because those
   * effects read storage fresh when they run after it. Runs once. */
  useLayoutEffect(() => {
    try {
      storedAtMountRef.current = window.localStorage.getItem(READER_POS_KEY);
    } catch {
      storedAtMountRef.current = null;
    }
    let q: URLSearchParams | null = null;
    try {
      q = new URLSearchParams(window.location.search);
    } catch {
      q = null;
    }
    /* Deep link (2026-12-25 unification): route page
     * (/hifz/mushaf/[page]) and ?page/surah/ayah/edition/mode/
     * memorize/layout params from the retired secondary readers
     * land HERE, in this reader, at the exact location. A practice
     * mode (?mode=recite …) with no location still owns the
     * landing as before; ?mode=continuous|page is the secondary
     * reader's page flow, not a practice mode. */
    const link = parseDeepLink(q ?? new URLSearchParams(), routePage);
    if (link.practiceMode && !deepLinkHasLocation(link)) {
      restoreSkippedRef.current = true;
      return;
    }
    if (link.flow) {
      writePageFlow(link.flow);
      setPageFlow(link.flow);
    }
    if (link.memorize) setHideVerses(true);
    const hasLocation = deepLinkHasLocation(link);
    const saved = hasLocation ? null : readReaderSavedPos();
    // No stored spot and no deep link: a fresh user stays on
    // Al-Fatihah / page 1, exactly as before.
    if (!hasLocation && !saved) return;
    // Resolve the edition first: an explicit ?edition= wins, then
    // the saved one (the page number belongs to it), else settings.
    let ed: MushafEditionId = 'madani-1405';
    try {
      ed = editionFromSettings(loadSettings(), getScriptPref());
    } catch {
      /* default stands */
    }
    if (saved?.edition) ed = saved.edition;
    if (link.edition) ed = link.edition;
    const total = totalPagesForEdition(ed);
    const explicitPage =
      link.page ??
      (link.ayah
        ? editionPageForVerse(ed, link.ayah)
        : link.surah
          ? (surahFirstPageForEdition(ed)[link.surah] ?? 1)
          : null);
    const target = Math.min(total, Math.max(1, explicitPage ?? saved!.page));
    const layout: ReaderLayoutMode =
      link.layout ??
      // v1.15: a spot saved by an old Book session (layout 'book'),
      // flowing-text session ('text') or MushafReader (mode 'page')
      // lands in the fixed-layout mushaf mode, not a dead layout.
      (saved?.layout === 'translation' ? 'translation' : saved?.layout ? 'text' : null) ??
      (saved?.mode === 'page' ? 'text' : null) ??
      (() => {
        try {
          const v = window.localStorage.getItem('ili_reader_layout_v1');
          if (v === 'text' || v === 'translation') return v;
        } catch {
          /* default stands */
        }
        return 'text' as ReaderLayoutMode;
      })();
    // A bare ?surah=N is a chosen surah start, not a page: anchor on
    // its first ayah (often mid-page under the previous surah's
    // tail) so landing AND the mic start there (Workstream C).
    const ayah = hasLocation ? deepLinkMicAnchor(link) : saved?.ayah ?? null;
    // Book has no scroll to land: the page commit IS the restore,
    // so there is no restoring window and saving stays live. (An
    // earlier version set restoringRef here unconditionally and
    // nothing ever cleared it in Book mode, which silently blocked
    // every save for the session.) Continuous modes get the window:
    // while it is true the scroll tracker below must not extend
    // the range — on mount the list is still a single page, and a
    // check() running in the same commit as the restore would
    // otherwise extend the STALE {1,1} range to {1,2} AFTER the
    // layout effect queued {300,300}, and the stale extend wins
    // the batch (seen live 2026-11-26: the restore fetched page
    // 300 but the reader stayed on pages 1–2).
    restoringRef.current = layout !== 'book';
    pendingRestoreRef.current =
      layout === 'book' ? null : { page: target, ayah, since: Date.now() };
    if (layout !== 'book') restoreArmedAtRef.current = Date.now();
    // The mic start intent is recorded in EVERY layout (one-page
    // included): a mid-page surah start must not fall back to the
    // page head at mic tap (Workstream C).
    lastRestoreRef.current = { page: target, ayah };
    if (layout !== 'book') {
      // Arm the restore: hide the reader until the landing scroll
      // has put the saved ayah in place (see restoreHiding), and
      // reset the landing/verification bookkeeping.
      restoreLandingsRef.current = 0;
      restoreLandedAtRef.current = 0;
      fontsHookedRef.current = false;
      setRestoreHiding(true);
    }
    // Apply the edition (persisted, so the settings effect's value
    // does not win back on the next mount) and the layout (persisted
    // the same way — the layout-load effect above already ran this
    // commit, and this write wins because it runs after it).
    if (ed !== editionRef.current) {
      setEdition(ed);
      try {
        saveSettings({ ...loadSettings(), mushafEdition: ed });
        setScriptPref(scriptForEdition(ed));
      } catch {
        /* storage unavailable — the choice applies this session */
      }
    }
    if (layout !== layoutModeRef.current) {
      setLayoutMode(layout);
      try {
        window.localStorage.setItem('ili_reader_layout_v1', layout);
      } catch {
        /* storage unavailable */
      }
    }
    // A deep-linked surah stays the chosen surah (pill + mic start),
    // exactly as a chapter-sheet tap sets it (Workstream C).
    setJumpSurah(link.surah ? { id: link.surah, page: target } : null);
    // Move the anchor NOW (synchronously), then fetch the target
    // page in its edition: the layout-mode effect restarts the
    // continuous list at the new anchor page, and the
    // pending-restore effect below scrolls the saved ayah into view
    // once it renders. Setting the anchor first matters: if the
    // user closes the tab while the fetch is still in flight, the
    // pagehide save already sees the restored page instead of
    // page 1 (which would clobber the stored spot). A failed fetch
    // retries once, then falls back to page 1 rather than leaving
    // the reader on an empty page.
    setPage(target);
    void fetchPage(target, ed)
      .catch(() => fetchPage(target, ed))
      .catch(() => {
        cancelRestore();
        setPage(1);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Save on page hide (the reliable moment before the tab goes
  // away) and when the tab is backgrounded. Never clobber a stored
  // spot this session doesn't own: if the stored value changed
  // after mount to something this session never wrote (another tab,
  // or an external write), it is fresher than this session's page
  // — leave it alone. (Same guard as MushafReader.)
  useEffect(() => {
    const onHide = () => {
      try {
        const cur = window.localStorage.getItem(READER_POS_KEY);
        if (cur !== null && cur !== storedAtMountRef.current && cur !== lastSavedRef.current) {
          return;
        }
      } catch {
        /* fall through and save */
      }
      savePosition();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onHide();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      // A pending debounced save must not fire after unmount: the
      // navigation target (a surah/Juz page) owns the position from
      // here on, and a stale reader save would overwrite its write
      // (2026-11-28 resume fix).
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [savePosition]);
  /* Persist deliberate navigation: a page jump, a Book swipe
   * (both commit via setPage), an edition switch or a layout
   * switch. Skips the mount run (nothing has moved yet) and the
   * restore window (the stored spot is the source of the restore,
   * not something to overwrite). Continuous scrolling is saved
   * from check() instead — the anchor `page` never moves there. */
  const saveEffectFirstRunRef = useRef(true);
  useEffect(() => {
    if (saveEffectFirstRunRef.current) {
      saveEffectFirstRunRef.current = false;
      return;
    }
    if (restoringRef.current) return;
    scheduleSave();
  }, [page, edition, layoutMode, scheduleSave]);
  /* Land the pending restore scroll in a continuous mode: once the
   * restored page's verses have rendered, scroll the saved ayah to
   * the top of the viewport (RESTORE_TOP_PX below it, so the
   * TOPMOST_PX line cuts the ayah and the tracker names it the
   * topmost). If the ayah is not on the page (edition drift, or a
   * spot saved by /hifz/mushaf with no ayah), the list already
   * starts at the page top — just clear. Gives up after 8s so a
   * failed fetch can never wedge saving for the session.
   * A LAYOUT effect, no timeout: the scroll lands synchronously in
   * the commit that renders the target page, before the browser
   * paints it — the old 100ms timeout is what let the page top
   * paint first (Class A flash). The layout-mode effect's own
   * scrollTo(0) is skipped while a restore is pending (see there),
   * so nothing zeroes the scroll after this lands. */
  useLayoutEffect(() => {
    const pending = pendingRestoreRef.current;
    if (!pending || !isContinuous) return;
    /* USER-SCROLL CANCEL (2026-11-29 jump-back fix, prime suspect
     * S1): a real gesture after arming means the position now
     * belongs to the user — the landing must never fire after it.
     * Gestures BEFORE arming (scrolling the old surah, then
     * opening the sheet) have lastUserScrollRef <= pending.since
     * and still land. This runs before any scroll, on every
     * re-run of the effect (every textPages change while pending),
     * so a scroll during the fetch/grow window cancels the landing
     * instead of being yanked back by it. */
    if (lastUserScrollRef.current > pending.since) {
      cancelRestore();
      return;
    }
    /* Give-up landing (2026-12-26): a hung/slow fetch must never
     * reveal the page top (previous surah's tail) under the new
     * surah's name. Land clamped at the anchor instead — heading
     * visible, position honest — then reveal. */
    const landBestEffort = () => {
      const main = containerRef.current;
      const el = pending.ayah && main
        ? main.querySelector(`[data-verse-key="${pending.ayah}"]`)
        : null;
      if (!main || !el) {
        cancelRestore();
        return;
      }
      const top = (el as HTMLElement).getBoundingClientRect().top
        - main.getBoundingClientRect().top + main.scrollTop;
      main.scrollTop = Math.max(0, top - landingTopPx(pending.ayah));
      restoreLandingScrollTopRef.current = main.scrollTop;
      restoreLandedAtRef.current = Date.now();
      restoreLandedSeqRef.current += 1;
      pendingRestoreRef.current = null;
      jumpLandingRef.current = false;
      restoringRef.current = false;
      restoreSettleUntilRef.current = Date.now() + 3000;
      setRestoreHiding(false);
      main.dispatchEvent(new Event('scroll'));
    };
    const hasPage = textPages.some((p) => p.page === pending.page);
    if (!hasPage) {
      // The 8s give-up below only fires when this effect re-runs
      // (a textPages change). If the target-page fetch hangs —
      // never resolves nor rejects — nothing re-runs and
      // restoreHiding would wedge the reader hidden indefinitely.
      // Arm the same real timer the grow branch uses, once, so a
      // hung fetch still gives up (2026-11-29 latent hole, found
      // while investigating the missing-footer report; the guard
      // holds because every new restore is preceded by
      // cancelRestore — jumpToPage — or a fresh mount, so the ref
      // is null when a new pending is armed).
      if (!restoreTimerRef.current) {
        restoreTimerRef.current = setTimeout(() => {
          if (pendingRestoreRef.current === pending) landBestEffort();
        }, 8000);
      }
      if (Date.now() - pending.since > 8000) landBestEffort();
      return;
    }
    const mainEl = containerRef.current;
    if (!mainEl) return;
    /* Finish the restore window: the landing has been verified (or
     * the retry budget is spent) — saving may resume after the
     * settle, and the range re-evaluates now. The synthetic scroll
     * runs with the window over, so check() loads the next page
     * and the list becomes scrollable: the scroll above ran while
     * restoringRef was still true, so check() could not extend; if
     * the restored list is a single short page (Al-Fatihah fills
     * the viewport exactly), no real scroll event can ever fire to
     * trigger the extend, and the reader would be wedged on that
     * page forever (seen 2026-11-28: saved position 1:1,
     * scrollHeight == clientHeight, swipes did nothing). */
    const finishRestore = () => {
      restoringRef.current = false;
      // The restore is landing; give the range a moment to settle
      // before any save may overwrite the restored spot (see
      // savePosition).
      restoreSettleUntilRef.current = Date.now() + 3000;
      mainEl.dispatchEvent(new Event('scroll'));
    };
    /* Verify the landing ayah is actually the topmost one (stuck
     * restore, 2026-11-28: under load the layout can shift after
     * the scroll — late fonts, slow fetch — so the scroll that was
     * exact when it ran no longer is, and the wrong topmost would
     * then be saved and self-reinforce). Re-land, bounded, and
     * only while the scroll position is still the landing one — a
     * user who has scrolled away must never be yanked back. */
    const verifyLanding = () => {
      const saved = lastRestoreRef.current;
      if (!saved) return; // restore was cancelled (a jump wins)
      if (!saved.ayah) {
        finishRestore();
        return;
      }
      const topmost = topmostAyahIn(mainEl);
      if (topmost && topmost.dataset.verseKey === saved.ayah) {
        finishRestore();
        return;
      }
      // No re-landing can help if the saved ayah is not rendered.
      if (!mainEl.querySelector(`[data-verse-key="${saved.ayah}"]`)) {
        finishRestore();
        return;
      }
      /* (2026-11-29 first-touch fix) Never re-land while a pointer
       * is down on the reader: the 1200 ms / fonts.ready verify
       * can otherwise fire inside the < 4 px race (the user has
       * touched but not yet moved 4 px) and yank the view under
       * their finger. The user keeps the landing they have and can
       * scroll manually; a genuinely stuck restore is still
       * re-landed on the next verify once the pointer is up. */
      if (pointerDownRef.current || touchActiveRef.current) {
        finishRestore();
        return;
      }
      const landing = restoreLandingScrollTopRef.current;
      // Re-land unless the user has scrolled away since the landing:
      // scrollTop alone cannot tell that — a font swap can move it
      // by clamping (layout shrink), and a prepend compensation
      // moves it too. lastUserScrollRef only moves on a real user
      // gesture (wheel / touch / pointer / scroll key — see the
      // scroll-listener effect), never on a scroll event: the
      // browser fires trusted scroll events for layout shifts too,
      // so a scroll event is not the user. Bounded — a restore that
      // cannot land must never retry forever.
      const userScrolled = lastUserScrollRef.current > restoreLandedAtRef.current;
      /* MOMENTUM HOLE (2026-11-29 jump-back fix, second suspect
       * S2): the gesture guard above is blind to inertial scrolling
       * after touchend — a flick that started before the landing
       * stamp carries the view down after it, and the 1200ms /
       * fonts.ready re-verification would yank it back. Close it
       * with the LIVE scroll position (2026-11-29 WebKit
       * follow-up): the observed ref used to serve here, but on
       * iOS scroll events are deferred during momentum scrolling,
       * so the ref is stale at verify time — mainEl.scrollTop is
       * exact regardless of event deferral. A move DOWN from the
       * landing position can never be a clamp (clamping only ever
       * lowers scrollTop), so it is the user by itself; a move UP
       * counts only when a gesture followed the arming (a clamp
       * can also move it up). Either signal refuses the re-land.
       * A genuine stuck restore (topmost wrong, position unmoved)
       * still re-lands exactly as before. */
      const observed = mainEl.scrollTop;
      const movedDown = landing !== null && observed > landing + 4;
      const movedUpByUser =
        landing !== null &&
        observed < landing - 4 &&
        lastUserScrollRef.current > restoreArmedAtRef.current;
      if (!userScrolled && !movedDown && !movedUpByUser && restoreLandingsRef.current < 3) {
        pendingRestoreRef.current = { page: saved.page, ayah: saved.ayah, since: Date.now() };
        setRestoreAttempt((a) => a + 1);
        return;
      }
      finishRestore();
    };
    const doScroll = () => {
      const el = pending.ayah
        ? mainEl.querySelector(`[data-verse-key="${pending.ayah}"]`)
        : null;
      if (el) {
        const top =
          (el as HTMLElement).getBoundingClientRect().top -
          mainEl.getBoundingClientRect().top +
          mainEl.scrollTop;
        const desired = Math.max(0, top - landingTopPx(pending.ayah));
        // The list is still a single page at restore time, so the
        // scroll clamps at scrollHeight - clientHeight — an ayah in
        // the lower half of the page can never become topmost (its
        // target scroll exceeds the clamp; seen 2026-11-26: 18:58
        // needs 720, max is 574 on page 300). Grow the range one
        // page down first — check() would load it a moment later
        // anyway — and retry when it lands; pending stays set so
        // this effect re-runs on the new textPages.
        const maxScroll = mainEl.scrollHeight - mainEl.clientHeight;
        const range = textRangeRef.current;
        // The list is still a single page at restore time, so the
        // scroll clamps at scrollHeight - clientHeight — an ayah in
        // the lower half of the page can never become topmost (its
        // target scroll exceeds the clamp; seen 2026-11-26: 18:58
        // needs 720, max is 574 on page 300). Grow the range one
        // page down first — check() would load it a moment later
        // anyway — and retry when it lands; pending stays set so
        // this effect re-runs on the new textPages.
        //
        // NEVER land short when growth can still satisfy the
        // desired scroll (stuck restores, 2026-11-28): this effect
        // re-runs on every textPages identity change, including the
        // setTextRange from the grow branch itself — so a second
        // run lands while the growth fetch is still in flight, the
        // `!textExtendingRef` condition below blocks the branch,
        // and the code used to fall through to a clamped landing
        // that revealed the previous surah's last ayah as topmost
        // (29:1 clamped to 444 = maxScroll, topmost 28:88, and the
        // close then saved 28:88). Instead, wait for the growth:
        // return early without landing or revealing, and the effect
        // re-runs when the page lands. Only land short when growth
        // is impossible (range already at the last page) — then the
        // clamp is genuine and the topmost is whatever is actually
        // visible (An-Nas behaviour).
        if (desired > maxScroll && pending.page < totalPages && range && range.end < totalPages) {
          if (!textExtendingRef.current) {
            textExtendingRef.current = true;
            textRangeRef.current = { start: range.start, end: range.end + 1 };
            setTextRange(textRangeRef.current);
            fetchPage(range.end + 1)
              .catch(() => {})
              .finally(() => {
                textExtendingRef.current = false;
              });
          }
          // If that fetch never lands, this effect never re-runs —
          // give up on the restore rather than wedging saving for
          // the session (armed once — re-runs while waiting must
          // not keep resetting the clock).
          if (!restoreTimerRef.current) {
            restoreTimerRef.current = setTimeout(() => {
              if (pendingRestoreRef.current === pending) landBestEffort();
            }, 8000);
          }
          return;
        }
        // Land the saved ayah RESTORE_TOP_PX below the container
        // top: the TOPMOST_PX line then cuts the ayah 10px in, so
        // the tracker names it the topmost (see TOPMOST_PX). An
        // ayah parked exactly on the line leaves its predecessor —
        // whose bottom sits on the line — as the topmost, and the
        // reopen lands one ayah up.
        mainEl.scrollTop = desired;
        // Self-correct with the tracker's own rule — but only when
        // scrolling down can help. In flowing text two ayahs can
        // share one line, and then no fixed offset separates them:
        // the predecessor's bottom is the shared line's bottom. If
        // the saved ayah itself is already ABOVE the line (it ends
        // within the first TOPMOST_PX of its page, so even scrollTop
        // 0 leaves it above the line), scrolling down only pushes
        // it further up — the old loop walked Juz 27 from 51:31 to
        // 51:36 this way. Likewise a nudge that would push the
        // saved ayah's bottom above the line (shared last line)
        // is refused.
        for (let i = 0; i < 3; i++) {
          const topmost = topmostAyahIn(mainEl);
          if (!topmost || topmost.dataset.verseKey === pending.ayah) break;
          const savedEl = mainEl.querySelector(
            `[data-verse-key="${pending.ayah}"]`,
          ) as HTMLElement | null;
          if (!savedEl) break;
          const line = mainEl.getBoundingClientRect().top + TOPMOST_PX;
          const savedBottom = savedEl.getBoundingClientRect().bottom;
          if (savedBottom <= line) break;
          const nudge = topmost.getBoundingClientRect().bottom - line + 2;
          if (nudge >= savedBottom - line) break;
          mainEl.scrollTop += nudge;
        }
        // Record where the restore landed: the upward-extend branch
        // must not fire off this scroll position (see check()).
        restoreLandingScrollTopRef.current = mainEl.scrollTop;
        restoreLandedAtRef.current = Date.now();
        restoreLandedSeqRef.current += 1;
        // Stamp the observed position too: no scroll event fires
        // when the landing scrolls nowhere (desired == current),
        // and a stale observed value would then misread the
        // position as moved in verifyLanding (see there).
        lastObservedScrollTopRef.current = mainEl.scrollTop;
        restoreLandingsRef.current += 1;
        /* Sheet-jump landing (2026-11-29): the anchor ayah is the
         * position the jump was asked for — write it directly. The
         * scroll tracker would otherwise save whatever the
         * TOPMOST_PX line cuts once the list settles (the previous
         * row's tail on a mid-page start, or the clamped neighbour
         * on a short last page — e.g. tapping An-Nas must store
         * 114:1, not the 112:1/113:1 the line cuts), and the
         * debounced save is blocked by the settle window anyway, so
         * without this the jump's position would never be stored at
         * all. The anchor is known-correct here, not a
         * tracker-derived transient, so the settle guard does not
         * apply to this write — but a ?mode= session still owns no
         * position (see savePosition) and never writes. */
        if (jumpLandingRef.current) {
          jumpLandingRef.current = false;
          if (!restoreSkippedRef.current) {
            const raw = writeReaderSavedPos({
              page: pending.page,
              mode: 'continuous',
              zoom: 1,
              frac: 0,
              layout: layoutModeRef.current,
              edition: editionRef.current,
              ayah: pending.ayah,
            });
            if (raw) lastSavedRef.current = raw;
          }
        }
      }
      pendingRestoreRef.current = null;
      // The tracker only re-derives the visible ayah on a scroll
      // event or a range change — a page-top restore scrolls
      // nowhere, so neither fires and the pill would keep naming
      // the old page. Derive it now from the landed position, and
      // reveal the reader (hidden since mount — see restoreHiding).
      const landed = topmostAyahIn(mainEl);
      if (landed) {
        const ds = landed.dataset;
        const cur = {
          surah: Number(ds.surah),
          page: Number(ds.page),
          juz: Number(ds.juz),
          hizb: Number(ds.hizb ?? 1),
          ayah: typeof ds.verseKey === 'string' && ds.verseKey ? ds.verseKey : null,
        };
        visibleTextRef.current = cur;
        setVisibleText(cur);
      }
      setRestoreHiding(false);
      // Nudge the tracker: a synthetic scroll event makes check()
      // run once against the landed position (the save itself stays
      // guarded by restoringRef until the window below ends).
      mainEl.dispatchEvent(new Event('scroll'));
      if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = setTimeout(() => {
        verifyLanding();
      }, 1200);
      // Late layout shifts (webfont swaps) can move the landed ayah
      // after the window above has run: re-verify once the
      // document's fonts have settled, within the same retry
      // budget and only if the user has not scrolled away (see
      // verifyLanding).
      if (
        !fontsHookedRef.current &&
        typeof document !== 'undefined' &&
        document.fonts?.ready
      ) {
        fontsHookedRef.current = true;
        void document.fonts.ready.then(() => {
          // Only a restore that landed recently can still be
          // re-scrolled: after that the position belongs to the user.
          if (restoreLandedAtRef.current && Date.now() - restoreLandedAtRef.current < 10000) {
            verifyLanding();
          }
        });
      }
    };
    doScroll();
  }, [textPages, isContinuous, cancelRestore, fetchPage, totalPages, restoreAttempt]);
  /* Hide Verses mode + per-line/verse reveals. Reveal keys:
   * `L{page}:{line}` for the Madani page, `V{verse_key}` for the
   * text/translation views. */
  const [hideVerses, setHideVerses] = useState(false);
  /* v1.36 tap-to-LISTEN (Mehran correction 2026-12-18): screen tap
   * is for LISTENING to the qari, never the microphone. The green
   * toolbar button gates it: ON (default) = tapping anywhere on
   * the page starts listening from that word/ayah and continues;
   * OFF = taps never start listening. The v1.35 tap-to-recite pill
   * is removed entirely; the mic starts only from its own button.
   * Persisted in Studio prefs; long-press word play and hidden-
   * verse peek are untouched either way. */
  const [tapListen, setTapListen] = useState(true);
  const tapListenRef = useRef(true);
  useEffect(() => {
    try {
      const on = readStudioPrefs().tapListen !== false;
      tapListenRef.current = on;
      setTapListen(on);
    } catch { /* default on stands */ }
  }, []);
  const toggleTapListen = useCallback(() => {
    setTapListen((v) => {
      const next = !v;
      tapListenRef.current = next;
      try { saveStudioPrefs({ tapListen: next }); } catch { /* session only */ }
      return next;
    });
  }, []);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  // Settings subtree (commit F): Hide Verses is a persisted setting
  // — restore the saved choice on mount. Test flows still flip it
  // in-session only (leaving a take turns it off); only the Settings
  // toggle writes the document.
  useEffect(() => {
    try {
      // ?memorize=1 (secondary-reader deep link) wins over the
      // stored choice for this visit only.
      const memorize =
        new URLSearchParams(window.location.search).get('memorize') === '1';
      setHideVerses(memorize || (loadSettings().hideVerses ?? false));
    } catch {
      /* default stands */
    }
  }, []);
  /** The Settings toggle for Hide Verses: flips the reader state
   *  and persists the choice. */
  const toggleHideVerses = useCallback(() => {
    setHideVerses((v) => {
      const next = !v;
      try {
        saveSettings({ ...loadSettings(), hideVerses: next });
      } catch {
        /* storage unavailable — the choice applies this session */
      }
      return next;
    });
  }, []);
  /* Phase 6 (Testing Mode): refs the mic callbacks read without
   * stale closures. `hideVersesRef` mirrors the toggle; `testTakeRef`
   * is true while the live take started with the text hidden (a
   * memorisation test); `peekMapRef` holds the peeks logged this
   * take, keyed `peek:…` — the mistakeMap state alone cannot be
   * read from stopMic's stable callback. */
  const hideVersesRef = useRef(false);
  useEffect(() => {
    hideVersesRef.current = hideVerses;
  }, [hideVerses]);
  const testTakeRef = useRef(false);
  const peekMapRef = useRef(new Map<string, ReaderMistake>());
  /* Page bookmark, persisted in the shared bookmarks store. */
  const [bookmarked, setBookmarked] = useState(false);
  useEffect(() => {
    setBookmarked(loadBookmarks().some((b) => b.kind === 'page' && b.page === visiblePage));
  }, [visiblePage]);
  const [contentWidth, setContentWidth] = useState(390);
  /* Uncapped <main> width: the page column (contentWidth, capped
   * at the 760px control column) is centred inside it on desktop
   * (v6.2 desktop layout fix — the 520px cap left the Mushaf at
   * the extreme left while controls centred at 760px). */
  const [containerWidth, setContainerWidth] = useState(390);
  /* Measured <main> height (v1.18): flex leftover after header,
   * tip, control strip, status strip, footer, banner reserve and
   * safe areas. One-page fit scale reads width AND height. */
  const [contentHeight, setContentHeight] = useState(600);
  const contentHeightRef = useRef(contentHeight);
  contentHeightRef.current = contentHeight;
  const containerRef = useRef<HTMLDivElement | null>(null);
  /* Fit-to-height shrink, PER PAGE (2026-11-25 third refinement):
   * 1 normally; reduced only when that page would overflow the
   * viewport. The old single shared shrink was fitted only to the
   * current page and applied after the commit — so an incoming page
   * rendered at the outgoing page's shrink during the drag (full
   * width) and then suddenly narrowed when its own shrink landed:
   * the "drop" Mehran saw, and the swipe felt un-smooth. Each
   * column now carries its own shrink, computed from its own frame
   * before any drag, so the zoom a page has mid-drag is exactly
   * the zoom it keeps after the commit. */
  const [shrinks, setShrinks] = useState<Record<number, number>>({});
  const shrinksRef = useRef<Record<number, number>>({});
  const contentWidthRef = useRef(contentWidth);
  contentWidthRef.current = contentWidth;
  const layoutModeRef = useRef(layoutMode);
  layoutModeRef.current = layoutMode;
  const busyRef = useRef(false);
  const dragRef = useRef<{ startX: number; startY: number; active: boolean; pointerId: number | null; captured: boolean }>({
    startX: 0,
    startY: 0,
    active: false,
    pointerId: null,
    captured: false,
  });

  /* Phase 1 helpers. */
  const selectLayoutMode = useCallback((m: ReaderLayoutMode) => {
    // Stored/legacy 'book' migrates to the mushaf page mode.
    if (m === 'book') m = 'text';
    setLayoutMode(m);
    try {
      window.localStorage.setItem('ili_reader_layout_v1', m);
    } catch {
      /* storage unavailable */
    }
  }, []);
  /* Switch page flow, preserving the page being read: entering
   * continuous starts the list at the current page; entering
   * one-page lands on the visible page. Zoom resets to the flow
   * base (fit-page / fit-width) so neither mode inherits a
   * meaningless multiplier. */
  const selectPageFlow = useCallback(
    (flow: PageFlow) => {
      if (flow === pageFlowRef.current) return;
      const vt = visibleTextRef.current;
      if (flow === 'page' && vt && vt.page !== pageRef.current) {
        setPage(vt.page);
      }
      writePageFlow(flow);
      setPageFlow(flow);
      mushafZoomRef.current = 1;
      setMushafZoom(1);
      persistMushafZoomRef.current?.(1);
      setOffset(0);
      if (flow === 'continuous') {
        setTextRange({ start: pageRef.current, end: pageRef.current });
        setVisibleText(null);
      }
    },
    [],
  );
  const persistMushafZoomRef = useRef<((z: number) => void) | null>(null);
  useEffect(() => {
    const onFlow = (e: Event) => {
      const v = (e as CustomEvent<PageFlow>).detail;
      if (v === 'page' || v === 'continuous') selectPageFlow(v);
    };
    window.addEventListener(PAGE_FLOW_EVENT, onFlow);
    return () => window.removeEventListener(PAGE_FLOW_EVENT, onFlow);
  }, [selectPageFlow]);
  const persistMushafZoom = useCallback((z: number) => {
    try {
      window.localStorage.setItem('ili_reader_mushaf_zoom_v1', String(z));
    } catch {
      /* storage unavailable */
    }
  }, []);
  persistMushafZoomRef.current = persistMushafZoom;
  /* Apply a page zoom keeping the focal point stable: scroll offsets
   * scale by next/prev around the focal point, exactly as the
   * secondary single-page reader does. The page itself is only
   * re-scaled (CSS zoom) — never re-laid-out. */
  const applyMushafZoom = useCallback(
    (next: number, focalX?: number, focalY?: number, dx=0, dy=0) => {
      const clamped = clampUserZoom(next);
      const main = containerRef.current;
      const prev = mushafZoomRef.current;
      if (Math.abs(clamped - prev) < 0.001 && !dx && !dy) return;
      const ticket=++epoch148.current;
      let fx = 0;
      let fy = 0;
      let fromLeft = 0;
      let sy = 0;
      const rtl = documentIsRtl();
      if (main) {
        const rect = main.getBoundingClientRect();
        fx = focalX !== undefined ? focalX - rect.left : main.clientWidth / 2;
        fy = focalY !== undefined ? focalY - rect.top : main.clientHeight / 2;
        fromLeft = scrollFromLeft(main, rtl);
        sy = main.scrollTop;
      }
      const focus=main&&pageFocus148(main,fx,fy,dx,dy);
      mushafZoomRef.current = clamped;
      setMushafZoom(clamped);
      persistMushafZoom(clamped);
      if (main && prev > 0) {
        const ratio = clamped / prev;
        const target = focalScroll(fromLeft, sy, fx, fy, ratio);
        // Post-layout anchoring: wait for the scaled container to
        // reach its new size (double rAF), then set scroll clamped
        // to the real scrollable range — no jumps, no lost edges.
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if(ticket!==epoch148.current||containerRef.current!==main||focus?.())return;
            main.scrollLeft = scrollLeftFor(target.fromLeft, main, rtl);
            main.scrollTop = Math.min(
              Math.max(0, main.scrollHeight - main.clientHeight),
              target.top,
            );
          });
        });
      }
    },
    [persistMushafZoom],
  );
  const applyMushafZoomRef = useRef(applyMushafZoom);
  applyMushafZoomRef.current = applyMushafZoom;
  /* ONE Fit control. v1.20 (Mehran: "no space at the sides"):
   * Fit zooms so the page covers the FULL available width edge
   * to edge — renderScale = availW/intrinsicW, no gutter, in
   * both flows and every edition. Height is not fitted: the
   * page may run past the viewport bottom and stays fully
   * reachable by scroll/pan (header, toolbar, banner reserve
   * and safe areas are already outside <main>). The user zoom
   * is that scale over the flow's base scale (continuous:
   * fit-width with gutters; one-page: fit-page). Continuous
   * also scrolls the most-visible page's separator to the top
   * of <main>; one-page scrolls to the page top. The saved
   * flow preference is untouched and natural scrolling resumes
   * from there. Aspect, line positions and boundaries never
   * change — only the whole-page scale. */
  const fitFillWidth = useCallback(() => {
    const main = containerRef.current;
    if (!main) return;
    const spec = mushafDesignSpec(editionRef.current);
    const availW =
      contentWidthRef.current > 0 ? contentWidthRef.current : main.clientWidth;
    const base =
      pageFlowRef.current === 'page'
        ? fitOnePageScale(
            availW,
            contentHeightRef.current > 0 ? contentHeightRef.current : main.clientHeight,
            spec.designWidth,
            mushafFrameHeight(spec),
            undefined,
            ONE_PAGE_RESERVE_H,
          )
        : fitWidthScale(availW, spec.designWidth);
    const target = fillWidthUserZoom(availW, spec.designWidth, base);
    if (pageFlowRef.current === 'page') {
      applyMushafZoom(target);
      // After the zoom's own focal anchoring settles, land on
      // the page top, flush left (no side space).
      const fitTicket=++epoch148.current;
      window.setTimeout(() => {
        if(fitTicket!==epoch148.current||containerRef.current!==main)return;
        main.scrollTo({ top: 0, left: 0 });
      }, 90);
      return;
    }
    const pageNo = visibleTextRef.current?.page ?? pageRef.current;
    applyMushafZoom(target);
    // After the zoom's own focal anchoring settles, align the
    // fitted page's separator with the top of the viewport.
    const fitTicket=++epoch148.current;
    window.setTimeout(() => {
      if(fitTicket!==epoch148.current||containerRef.current!==main)return;
      const section = main.querySelector<HTMLElement>(
        `[data-mushaf-page="${pageNo}"]`,
      );
      if (!section) return;
      const top =
        main.scrollTop +
        section.getBoundingClientRect().top -
        main.getBoundingClientRect().top;
      main.scrollTo({ top: Math.max(0, top), left: 0 });
    }, 90);
  }, [applyMushafZoom]);
  /* v1.22 fullscreen Fit fix: the one-page base scale depends on
   * the measured height, so entering/leaving immersive (height
   * changes, width does not) used to rescale a Fit/zoomed page —
   * measured 390px Fit page becoming 573px wide in fullscreen,
   * edges off-screen and swipe dead. When only the height jumps
   * (immersive toggle, banner show/hide) and the user zoom is not
   * the fit-page 1, counter-adjust the zoom so the RENDER scale
   * (what Fit set: full width edge-to-edge) is preserved. At
   * zoom 1 the whole page simply refits the taller area. */
  const prevMainSizeRef = useRef<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const prev = prevMainSizeRef.current;
    prevMainSizeRef.current = { w: contentWidth, h: contentHeight };
    if (!prev) return;
    if (pageFlowRef.current !== 'page' || layoutModeRef.current !== 'text') return;
    if (Math.abs(prev.w - contentWidth) > 1) return;
    if (Math.abs(prev.h - contentHeight) < 40) return;
    const zoom = mushafZoomRef.current;
    if (zoom <= 1.01) return;
    const spec = mushafDesignSpec(editionRef.current);
    const baseOld = fitOnePageScale(prev.w, prev.h, spec.designWidth, mushafFrameHeight(spec), undefined, ONE_PAGE_RESERVE_H);
    const baseNew = fitOnePageScale(contentWidth, contentHeight, spec.designWidth, mushafFrameHeight(spec), undefined, ONE_PAGE_RESERVE_H);
    if (baseOld <= 0 || baseNew <= 0) return;
    const next = clampUserZoom(zoom * (baseOld / baseNew));
    if (Math.abs(next - zoom) < 0.001) return;
    mushafZoomRef.current = next;
    setMushafZoom(next);
    persistMushafZoom(next);
  }, [contentWidth, contentHeight, persistMushafZoom]);

  /* Pinch + Ctrl-wheel zoom for the mushaf page (v1.15). Native
   * non-passive listeners so the browser's own pinch/scroll is
   * suppressed while pinching; one-finger pan stays native
   * (touch-action: pan-x pan-y on <main>). Double-tap is handled by
   * onDoubleClick on <main> plus the tap tracker below for touch. */
  useEffect(() => {
    const main = containerRef.current;
    if (!main) return;
    const pinch = {
      active: false, d0: 0, z0: 1, cx: 0, cy: 0, cx0: 0, cy0: 0,
      ox: 0, oy: 0, pending: 0, raf: 0,
    };
    const dist = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    /* v1.21 transform pinch: during the gesture ONLY a compositor
     * transform scales the inner container (measured 0.3ms/move vs
     * 157-215ms for CSS zoom relayout of 4 pages). CSS zoom commits
     * once on release via applyMushafZoom, so rest geometry / Fit /
     * pan bounds are byte-identical to v1.20. Slight raster
     * softness mid-gesture only, like a PDF viewer. */
    const innerEl = () => main.querySelector<HTMLElement>('[data-mushaf-inner]');
    const applyDirect = (zoom: number) => {
      const inner = innerEl();
      if (!inner || pinch.z0 <= 0) return;
      const scale = zoom / pinch.z0;
      inner.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`;
      inner.style.transform =
        `translate(${pinch.cx - pinch.cx0}px, ${pinch.cy - pinch.cy0}px) scale(${scale})`;
    };
    const clearDirect = () => {
      const inner = innerEl();
      if (inner) {
        inner.style.transform = '';
        inner.style.transformOrigin = '';
        inner.style.willChange = '';
      }
    };
    const onTouchStart = (e: TouchEvent) => {
      if (layoutModeRef.current !== 'text') return;
      if (e.touches.length === 2) {
        epoch148.current++;
        pinch.active = true;
        pinch.d0 = dist(e.touches);
        pinch.z0 = mushafZoomRef.current;
        pinch.cx = pinch.cx0 = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        pinch.cy = pinch.cy0 = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        pinch.pending = pinch.z0;
        const inner = innerEl();
        if (inner) {
          const r = inner.getBoundingClientRect();
          pinch.ox = pinch.cx - r.left;
          pinch.oy = pinch.cy - r.top;
          inner.style.willChange = 'transform';
        }
        suppressWordTaps(600);
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch.active || e.touches.length !== 2 || pinch.d0 <= 0) return;
      e.preventDefault();
      suppressWordTaps(600);
      pinch.cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      pinch.cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      pinch.pending = clampUserZoom(pinch.z0 * (dist(e.touches) / pinch.d0));
      if (!pinch.raf) {
        pinch.raf = requestAnimationFrame(() => {
          pinch.raf = 0;
          applyDirect(pinch.pending);
        });
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (pinch.active && e.touches.length < 2) {
        pinch.active = false;
        if (pinch.raf) cancelAnimationFrame(pinch.raf);
        pinch.raf = 0;
        suppressWordTaps(450);
        clearDirect();
        const z = pinch.pending;
        mushafZoomRef.current = pinch.z0;
        applyMushafZoomRef.current(z,pinch.cx0,pinch.cy0,pinch.cx-pinch.cx0,pinch.cy-pinch.cy0);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (layoutModeRef.current !== 'text' || !e.ctrlKey) return;
      e.preventDefault();
      applyMushafZoomRef.current(
        mushafZoomRef.current * Math.exp(-e.deltaY * 0.002),
        e.clientX,
        e.clientY,
      );
    };
    main.addEventListener('touchstart', onTouchStart, { passive: true });
    main.addEventListener('touchmove', onTouchMove, { passive: false });
    main.addEventListener('touchend', onTouchEnd);
    main.addEventListener('touchcancel', onTouchEnd);
    main.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      main.removeEventListener('touchstart', onTouchStart);
      main.removeEventListener('touchmove', onTouchMove);
      main.removeEventListener('touchend', onTouchEnd);
      main.removeEventListener('touchcancel', onTouchEnd);
      main.removeEventListener('wheel', onWheel);
    };
  }, []);
  /* Touch double-tap zoom: two short taps within 320ms / 40px toggle
   * fit <-> 200%. The second tap's word tap is suppressed (v1.16) so
   * zooming never also plays audio; the first tap still plays with
   * no added delay. */
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const tapDownRef = useRef<{ t: number; x: number; y: number } | null>(null);
  /* The browser also fires dblclick after a touch double-tap; without
   * this guard onDoubleClick toggled the zoom straight back (QA
   * 2026-12-15: real double-tap left zoom at 1, synthetic pointer
   * events without dblclick reached 2). */
  const doubleTapToggleAtRef = useRef(0);
  const toggleBookmark = useCallback(() => {
    const list = loadBookmarks();
    const exists = list.some((b) => b.kind === 'page' && b.page === visiblePage && (!b.edition || b.edition === edition));
    saveBookmarks(
      exists
        ? list.filter((b) => !(b.kind === 'page' && b.page === visiblePage && (!b.edition || b.edition === edition)))
        : [...list, { kind: 'page', page: visiblePage, edition, addedAt: Date.now() }],
    );
    setBookmarked(!exists);
  }, [visiblePage, edition]);
  const reveal = useCallback((key: string, info?: PeekInfo) => {
    setRevealed((r) => {
      const next = new Set(r);
      next.add(key);
      return next;
    });
    // Phase 6 — peek logging: a tap on a blurred line/verse DURING a
    // live test take (mic recording, text hidden at take start) is a
    // peek — the reciter needed help, so it joins the mistake list
    // with kind 'peek' and counts in the live count and the final
    // score. A peek outside a test take (browsing with hidden verses,
    // or a normal visible take) is not a mistake and is not logged.
    // DECISION: a peek counts as a mistake in the score. Mehran can
    // redirect this (e.g. peeks shown but not counted) — see the
    // Phase 6 report.
    if (info && micStateRef.current === 'recording' && testTakeRef.current) {
      const peekKey = `peek:${key}`;
      const entry: ReaderMistake = {
        key: peekKey,
        surah: info.surah,
        ayah: info.ayah,
        word: 0,
        display: info.display,
        type: 'peek',
      };
      peekMapRef.current.set(peekKey, entry);
      setMistakeMap((prev) => {
        if (prev.has(peekKey)) return prev;
        const next = new Map(prev);
        next.set(peekKey, entry);
        return next;
      });
      console.log('[reader-mic] peek:', peekKey, info.display);
    }
  }, []);
  /* Which line indices of page n are currently revealed (peeks).
   * The track renders three page columns, each with its own
   * `L{n}:` prefix, so the revealed set is computed per page. */
  /* Stable per-page reveal callbacks (v1.16): inline arrows defeated
   * MushafFixedPage memo and refired its kashida effect. */
  const revealLineCacheRef = useRef(new Map<number, (ln: number, info?: PeekInfo) => void>());
  const revealLineFor = useCallback(
    (n: number) => {
      let fn = revealLineCacheRef.current.get(n);
      if (!fn) {
        fn = (ln: number, info?: PeekInfo) => reveal(`L${n}:${ln}`, info);
        revealLineCacheRef.current.set(n, fn);
      }
      return fn;
    },
    [reveal],
  );
  const openTafsirSheet = useCallback((verseKey: string) => {
    setTafsirMode('read');
    setTafsirSheet(verseKey);
  }, []);
  /* Cached per page (v1.20): a fresh Set on every render defeated
   * ReaderPage/MushafFixedPage memo, so every scroll-driven
   * visible-ayah change re-rendered every mounted page — a direct
   * scroll-lag source, worse with the wider pre-render window.
   * The cache is keyed to the `revealed` identity and dropped
   * wholesale when it changes (peek/reveal is rare, scroll is not). */
  const revealedLinesCacheRef = useRef<{
    src: ReadonlySet<string> | null;
    byPage: Map<number, ReadonlySet<number>>;
  }>({ src: null, byPage: new Map() });
  const revealedLinesFor = useCallback(
    (n: number) => {
      const cache = revealedLinesCacheRef.current;
      if (cache.src !== revealed) {
        cache.src = revealed;
        cache.byPage = new Map();
      }
      let out = cache.byPage.get(n);
      if (!out) {
        const set = new Set<number>();
        const prefix = `L${n}:`;
        for (const k of revealed) {
          if (k.startsWith(prefix)) {
            const v = Number(k.slice(prefix.length));
            if (Number.isFinite(v)) set.add(v);
          }
        }
        out = set;
        cache.byPage.set(n, out);
      }
      return out;
    },
    [revealed],
  );

  /** A red word was tapped: open its tooltip next to the word.
   *  Above the word when there is room, else below it; clamped
   *  inside the viewport. The tooltip is fixed-position (the rect
   *  is already viewport coords, zoom included). */
  const openMistakeTooltip = useCallback((mistake: ReaderMistake, rect: DOMRect) => {
    const W = Math.min(264, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - W - 8, rect.left + rect.width / 2 - W / 2));
    if (rect.top > 180) {
      setMistakeTooltip({ mistake, bottom: window.innerHeight - rect.top + 8, left });
    } else {
      setMistakeTooltip({ mistake, top: rect.bottom + 8, left });
    }
  }, []);

  /* Phase 2 — reader mic (Tilawa on-device engine, same as the coach).
   * `spokenText` is the final transcript so far (the expected words
   * the tracker locked onto, in passage order). Phase 3 highlights
   * words from the engine's onWord events: each 'correct' word's key
   * goes into `highlightedWords` and the word's span lights up green.
   * The engine is loaded once and kept for the reader's lifetime; the
   * model stays in the Cache API. */
  const [micState, setMicState] = useState<MicState>('idle');
  const [micSupported, setMicSupported] = useState(true);
  /** True once the shared engine is loaded AND warmed (mic round 2,
   * Job 1 — 'ready' means a take starts fast). Gates the lite-checker
   * notice; the ready line was removed in v1.8 (item 4),
   * the warm-up behaviour itself is unchanged. */
  const [engineReady, setEngineReady] = useState(false);
  /** True when the loaded engine is the lite fallback (B-5) — a
   * one-line notice, never silent. */
  const [engineDowngraded, setEngineDowngraded] = useState(false);
  const [spokenText, setSpokenText] = useState('');
  const [micWarningText,setMicWarningText]=useState(''); const micLevelsRef=useRef<number[]>([]); const micWarnStartRef=useRef(0);
  const [interimText, setInterimText] = useState('');
  /** Words spoken correctly this take (Phase 3): engine keys
   *  `surah:ayah:word` (1-based). The rendered word spans light up
   *  green while their key is in this set. Cleared on a new take and
   *  on page change; kept after stop so the reciter can review what
   *  was said. */
  const [highlightedWords, setHighlightedWords] = useState<ReadonlySet<string>>(new Set());
  /** Words the checker flagged this take (Phase 5): engine key →
   *  mistake. The word's span lights up red; the Mistakes button
   *  shows the live count; the modal lists them. Live checker
   *  events add to it; stop() replaces it with the authoritative
   *  final list from the result (words the reciter demonstrably
   *  went past count too, even when the checker never confirmed
   *  them live). Cleared on a new take and on page change; kept
   *  after stop for review, like the green highlights. */
  const [mistakeMap, setMistakeMap] = useState<ReadonlyMap<string, ReaderMistake>>(new Map());
  // v1.30 smoothness: batch onWord setStates per animation frame, tail transcript.
  const wordBatchRef = useRef<{hl:Array<(p:ReadonlySet<string>)=>ReadonlySet<string>>;mk:Array<(p:ReadonlyMap<string,ReaderMistake>)=>ReadonlyMap<string,ReaderMistake>>;text:string|null;raf:number}>({hl:[],mk:[],text:null,raf:0});
  const discardLiveBatch = useCallback(() => {
    const b = wordBatchRef.current;
    if (b.raf) cancelAnimationFrame(b.raf);
    b.raf = 0; b.hl.length = 0; b.mk.length = 0; b.text = null;
  }, []);
  useEffect(() => discardLiveBatch, [discardLiveBatch]);
  const flushWordBatch = useCallback(()=>{
    const b=wordBatchRef.current; b.raf=0;
    if(b.hl.length){const fns=b.hl.splice(0); setHighlightedWords(prev=>fns.reduce((acc,fn)=>fn(acc),prev));}
    if(b.mk.length){const fns=b.mk.splice(0); setMistakeMap(prev=>fns.reduce((acc,fn)=>fn(acc),prev));}
    if(b.text!==null){setSpokenText(b.text); setInterimText(b.text); b.text=null;}
  },[]);
  const queueWordBatch = useCallback((kind:'hl'|'mk'|'text',fn:unknown)=>{
    const b=wordBatchRef.current;
    if(kind==='hl') b.hl.push(fn as never); else if(kind==='mk') b.mk.push(fn as never); else b.text=fn as string;
    if(!b.raf) b.raf=requestAnimationFrame(flushWordBatch);
  },[flushWordBatch]);

  /** True once a take has started this visit — the Mistakes modal
   *  shows "recite first" before any take, and "no mistakes" after
   *  a clean one. */
  const [hasRecited, setHasRecited] = useState(false);
  /** The red-word tooltip: the tapped mistake + its fixed position
   *  (`top` when below the word, `bottom` when above it). */
  const [mistakeTooltip, setMistakeTooltip] = useState<{
    mistake: ReaderMistake;
    top?: number;
    bottom?: number;
    left: number;
  } | null>(null);
  /** The current take's mistakes in passage order, for the modal. */
  const mistakesList = useMemo(() => [...mistakeMap.values()], [mistakeMap]);
  /**
   * Phase 1 (mic upgrade): the pill counts DEFINITE mistakes only —
   * 'uncertain' words sit in the same map (amber, retry them) but
   * must not be counted as mistakes.
   */
  const mistakeCount = useMemo(
    () => [...mistakeMap.values()].filter((m) => m.type !== 'uncertain' && m.type !== 'provisional' && m.type !== 'tracking').length,
    [mistakeMap],
  );
  /** Phase 6 — the finished test take's score popup. Only set for a
   *  test take that counts (audio heard, ≥ 3 s); a normal visible
   *  take never shows it. Cleared on a new take and on page change. */
  const [testScore, setTestScore] = useState<{
    accuracy: number;
    mistakes: number;
    peeks: number;
    wordMistakes: number;
    reached: number;
    unsure: number;
    /** v1.34: live result shown while second verification refines. */
    checking?: boolean;
  } | null>(null);
  /** v1.6 FIX 2 — system back gesture: close the topmost reader layer
   *  first (tooltip → tafsir sheet → modes menu → open modal, search
   *  via closeSearch → test-score popup). Returns false when the
   *  reader is already at its root — the global handler then exits
   *  the app. Re-registered whenever a layer changes so the closure
   *  always reads fresh state. */
  const readerBackOwner = useRef({});
  const closeTopReaderLayer = useCallback((): boolean => {
    if (mistakeTooltip) {
      setMistakeTooltip(null);
      return true;
    }
    if (tafsirSheet) {
      setTafsirSheet(null);
      return true;
    }
    if (modesOpen) {
      setModesOpen(false);
      return true;
    }
    if (openModal === 'search') {
      closeSearch();
      return true;
    }
    if (openModal) {
      setOpenModal(null);
      return true;
    }
    if (testScore) {
      setTestScore(null);
      return true;
    }
    return false;
  }, [mistakeTooltip, tafsirSheet, modesOpen, openModal, testScore, closeSearch]);
  useEffect(() => {
    const owner = readerBackOwner.current;
    setReaderBackHandler(owner, closeTopReaderLayer);
    return () => setReaderBackHandler(owner, null);
  }, [closeTopReaderLayer]);
  const [micToast, setMicToast] = useState<string | null>(null);
  /** True while the take is paused (adapter context suspended). */
  const [micPaused, setMicPaused] = useState(false);
  /** Collapsed mic banner (default) vs the full live card. Reset to
   *  collapsed on every take start (startMic) — never persisted. */
  const [micExpanded, setMicExpanded] = useState(false);
  /* v1.7 (item 36/F7): the expanded mic card covers the bottom
     ayahs. A user scroll gesture (wheel / touchmove on the reader)
     collapses it back to the 40px pill mid-take so the covered ayahs
     can be seen again — the take keeps running, Pause/Retry stay on
     the pill. Programmatic scrolls (restores, follow-the-word) do
     not collapse it. */
  useEffect(() => {
    if (!micExpanded) return;
    const el = containerRef.current;
    if (!el) return;
    const collapse = () => setMicExpanded(false);
    el.addEventListener('wheel', collapse, { passive: true });
    el.addEventListener('touchmove', collapse, { passive: true });
    return () => {
      el.removeEventListener('wheel', collapse);
      el.removeEventListener('touchmove', collapse);
    };
  }, [micExpanded]);
  /** Elapsed seconds of the live take, for the collapsed pill's
   *  timer (the coach has recordingSecs; the reader had no clock). */
  const [micElapsedSecs, setMicElapsedSecs] = useState(0);
  /** "m:ss" elapsed time for the collapsed mic pill. */
  const micTimerText = `${Math.floor(micElapsedSecs / 60)}:${String(micElapsedSecs % 60).padStart(2, '0')}`;
  /** Live monitor for this take (null when no take is live). */
  const [monitor, setMonitor] = useState<MicMonitor | null>(null);
  /**
   * Silero VAD silence hint for this take (Phase 3): the
   * "listening / paused" indicator + pause markers, fed the same
   * 16 kHz PCM Tilawa hears. Hint only — it never stops a take.
   */
  const silero = useSileroVadTake();
  /** Ref mirrors of silero.detach / silero.attach, so
   * clearLiveMonitor (deps []) and startMic can use the hint
   * without taking the per-render hook object into their deps.
   * Assigned in an effect, not during render (react-hooks ref
   * rule): the effect runs after every render, so the mirrors are
   * fresh before any tap can use them. */
  const sileroDetachRef = useRef<() => void>(() => undefined);
  const sileroAttachRef = useRef<(capture: PreparedMicCapture) => void>(() => undefined);
  useEffect(() => {
    sileroDetachRef.current = silero.detach;
    sileroAttachRef.current = silero.attach;
  });
  /** This take's recording as a replayable WAV blob (Phase 2), or
   * null when there is none — see takeAudioNote for why. */
  const [takeAudio, setTakeAudio] = useState<SharedRecording | null>(null);
  /** Honest reason when a finished take has no replay (recording off
   * in Settings, or the tap captured nothing). */
  const [takeAudioNote, setTakeAudioNote] = useState<string | null>(null);
  /** The just-finished take's result, kept for the replay regions
   * (test-score popup + Mistakes modal). */
  const [lastTakeResult, setLastTakeResult] = useState<SessionResult | null>(null);
  const studioHelpRef = useRef<Set<string>>(new Set());
  /** Mushaf page the last finished take was recited on — the replay
   * card below only shows while the reader is still on that page, so
   * a page turn never offers a stale take's audio. */
  const [lastTakePage, setLastTakePage] = useState<number | null>(null);
  /** The replay card was dismissed (reset by the next take's startMic). */
  const [replayDismissed, setReplayDismissed] = useState(false);
  const engineRef = useRef<RecitationEngine | null>(null);
  const engineStateRef = useRef<'idle' | 'loading' | 'ready' | 'failed' | 'unsupported'>('idle');
  const enginePromiseRef = useRef<Promise<RecitationEngine | null> | null>(null);
  /** AbortController for the tap-path engine load (B-9, v1.7): the
   * reader's Cancel control aborts it; the background warm has no
   * signal (nothing to cancel — it runs before any tap). */
  const loadAbortRef = useRef<AbortController | null>(null);
  /** AbortController of an in-flight idle warm (v1.16 P1). A mic tap
   * that joins the warm's load adopts this controller, so the
   * reader's Cancel control / Back still cancels that load. */
  const idleWarmAbortRef = useRef<AbortController | null>(null);
  /** True when the last load ended by user cancel, not failure. */
  const loadCancelledRef = useRef(false);
  /** Per-load progress aggregator (B-7): reset per load. */
  const loadProgressTrackerRef = useRef(createLoadProgressTracker());
  /**
   * Phase 1 (mic upgrade): the last engine-load failure, with the stage
   * it died at and the real error — the coach has shown this since
   * 2026-12-01; the reader used to swallow it (`.catch(() => ...)`).
   * Shown in the toast when a tap then fails to load the model, so a
   * model/CDN failure in the reader is diagnosable instead of silent.
   */
  const engineLoadErrorRef = useRef<string | null>(null);
  const sessionRef = useRef<RecitationSession | null>(null);
  const micStateRef = useRef<MicState>('idle');
  /** Live level + waveform monitor (Phase 2) — see the coach's. */
  const monitorRef = useRef<MicMonitor | null>(null);
  /** Wall ms the live take started at (0 when no take is live). */
  const micStartRef = useRef<number>(0);
  /** Wall ms the current pause started at (0 when not paused) — the
   *  timer subtracts it live and folds it into micStartRef on resume,
   *  so paused time never counts (same as the coach's pauseStartRef). */
  const micPauseStartRef = useRef<number>(0);
  /** 500 ms ticker for the collapsed pill's elapsed timer. */
  const micElapsedTimerRef = useRef<number | null>(null);
  /** This take's AdaptiveVad (noise floor for the live meter). */
  const vadRef = useRef<AdaptiveVad | null>(null);
  /** AdaptiveVad noise floor, updated in onLevel. */
  const floorDbRef = useRef<number>(-60);
  /** Voice-detected latch for the live meter's warnings. */
  const voiceDetectedRef = useRef(false);
  /** True when the live mic track ended mid-take (C9). Declared
   *  here, above clearLiveMonitor (v1.7 repair): the teardown
   *  callback below calls these setters, and declaring them after
   *  it tripped the React Compiler's access-before-declaration
   *  rule. */
  const [micDeviceLost, setMicDeviceLost] = useState(false);
  /** True when the live input has gone silent mid-take (C9) — the
   *  reader had no silent-input warning at all before v1.7. */
  const [silentInput, setSilentInput] = useState(false);

  const clearLiveMonitor = useCallback(() => {
    try {
      monitorRef.current?.destroy();
    } catch {
      /* already destroyed */
    }
    monitorRef.current = null;
    setMonitor(null);
    // C24 (v1.7): the live-teardown also clears the silence
    // re-check interval and drops the live stream ref, so no orphan
    // interval or track listener survives the take.
    if (silenceIntervalRef.current !== null) {
      window.clearInterval(silenceIntervalRef.current);
      silenceIntervalRef.current = null;
    }
    liveStreamRef.current = null;
    setMicDeviceLost(false);
    setSilentInput(false);
    // The silence hint ends with the take (stop / abort / retry).
    sileroDetachRef.current();
  }, []);
  /** Words the mistake sound already played for this take (the
   *  checker can re-emit a word — one sound per newly flagged word). */
  const mistakeSoundKeysRef = useRef(new Set<string>());
  /* Dropped Connection feedback (Settings → Dropped Connection):
   * when the network goes away mid-take, a sound + vibration, if
   * enabled. The coach has its own identical listener. */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOffline = () => {
      if (micStateRef.current === 'recording') playDroppedFeedback();
    };
    window.addEventListener('offline', onOffline);
    return () => window.removeEventListener('offline', onOffline);
  }, []);
  /** Words recognised so far this take, keyed "surah:ayah:word" — the
   * tracker re-emits a word on every locked position event, so the
   * transcript must dedupe by key. */
  const micWordsRef = useRef(new Map<string, string>());
  // C9 (v1.7): a headset unplugged mid-take fires devicechange —
  // re-check the live tracks and flag the device as lost so the
  // take can be stopped and retried on the built-in mic.
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    const onChange = () => {
      if (micStateRef.current !== 'recording') return;
      const stream = liveStreamRef.current;
      if (!stream) return;
      const tracks = stream.getAudioTracks();
      if (tracks.length > 0 && tracks.every((t) => t.readyState === 'ended')) {
        setMicDeviceLost(true);
      }
    };
    md.addEventListener('devicechange', onChange);
    return () => md.removeEventListener('devicechange', onChange);
  }, []);
  /**
   * This take's expected ayahs as TOKEN lists, keyed "surah:ayah"
   * (word-numbering fix, 2026-11-30). The engine speaks REF
   * (Uthmani spoken); the rendered spans are TOKEN-numbered
   * (lib/reader-words.ts), so live highlights and mistake keys must
   * be translated REF -> TOKEN at this boundary — see
   * displayKeyForRef below. Populated in startSession; stopMic
   * reads the same map for the final mistake list.
   */
  const sessionExpectedTokensRef = useRef(new Map<string, RefWord[]>());
  /**
   * Display key for an engine (REF) word: the TOKEN key of the span
   * that renders it. A pause mark after the word shifts the token
   * index by one (two after a second mark); without the translation
   * every word after a pause mark would light its predecessor's
   * span. Falls back to the REF number when the take's token map
   * has no such ayah (old behaviour, never a crash).
   */
  const displayKeyForRef = useCallback((surah: number, ayah: number, refWord: number): string => {
    const tokens = sessionExpectedTokensRef.current.get(`${surah}:${ayah}`);
    if (tokens) {
      const tokenIdx = tokenIndexOfSpoken(tokens, refWord - 1);
      if (tokenIdx !== null) return readerWordKey(surah, ayah, tokenIdx + 1);
    }
    return readerWordKey(surah, ayah, refWord);
  }, []);
  /** The take's passage (first surah on the page + ayah range), for
   *  the Phase 4 session record saved when the take ends. */
  const micSessionMetaRef = useRef<{ surah: number; fromAyah: number; toAyah: number } | null>(null);
  /**
   * Job 2 (mic round 2) — re-anchor state. The prepared capture for
   * the live take (a restart reuses it: same mic, same tap, new
   * session); per-segment results for the stop-time merge; the last
   * LOCKED ayah (from onLockedPosition) + when it locked; whether
   * the tracker is holding (from onTrackerHold) + when the hold
   * started — a restart needs a hold PERSISTING ~3 s, never mere
   * lock-quiet (a lagging tracker emits no lock for minutes; proven
   * live 2026-12-02: the old lock-quiet arm restarted a plain
   * Fatihah take twice); the restart guard + 5 s cooldown; and the
   * watcher interval handle.
   */
  const preparedCaptureRef = useRef<PreparedMicCapture | null>(null);
  const segmentResultsRef = useRef<SessionResult[]>([]);
  const lastLockedAyahRef = useRef<{ surah: number; ayah: number } | null>(null);
  const lastLockedWallRef = useRef<number>(0);
  const trackerHoldingRef = useRef(false);
  /** Wall time the current hold started (0 = not holding). The
   * restart requires the hold to PERSIST ~3 s — a brief
   * re-acquisition after a stumble must not restart the take. */
  const holdSinceWallRef = useRef<number>(0);
  const restartInFlightRef = useRef(false);
  /** C8 (v1.7): the in-flight restart's completion promise — stopMic
   * awaits it (bounded) so a stop landing mid-restart cannot drop
   * the old segment's result. Set at restart start, resolved in its
   * finally. */
  const restartDoneRef = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null);
  /** C1/C23 (v1.7): the take generation — stamped at startMic,
   * checked after every await (start, restart, stop) so stale
   * results never update a newer take. */
  const takeGuardRef = useRef(new TakeGuard());
  /** C3 (v1.7): in-flight start guard — a double-tap in the cold
   * window starts one take, not two. Set synchronously at the top
   * of startMic, cleared in its finally. */
  /** Token object for the in-flight start (identity-compared): a
   * Cancel that unsticks the UI immediately also releases this
   * guard, so the next tap can start even while the cancelled
   * start is still parked on a wedged plugin/engine await; the
   * old start's finally then cannot clear the new take's guard. */
  const isStartingMicRef = useRef<object | null>(null);
  /** D-04/D-10 (v1.7): the in-flight stop gate — a second stop
   * awaits the same stop instead of re-running the post-block. */
  const stopInFlightRef = useRef<Promise<void> | null>(null);
  /** D-01/D-03 (v1.7): cancels the post-stop re-analysis. */
  const stopAbortRef = useRef<AbortController | null>(null);
  /** Which stop phase the UI is in while 'processing'. */
  const [stopStage, setStopStage] = useState<StopStage | null>(null);
  /** This take's session id (D-04): the saved record + audio carry
   * it, so a double stop dedupes instead of double-saving. */
  const readerSessionIdRef = useRef<string | null>(null);
  /** Recurring silent-input re-check (C9): the 4 s watchdog fires
   * once near take start; this re-checks every 2 s. */
  const silenceIntervalRef = useRef<number | null>(null);
  /** The live take's stream, for track.onended / devicechange (C9). */
  const liveStreamRef = useRef<MediaStream | null>(null);
  const lastRestartWallRef = useRef(0);
  /** Surah of the CURRENT segment's passage. The session record
   * (micSessionMetaRef) deliberately keeps the FIRST segment's surah
   * for the whole take, so the boundary check must NOT read it:
   * after one cross-surah restart the topmost surah would differ
   * from the first surah forever and the take would restart every
   * 5 s (cooldown) for its remaining duration. Set at tap time and
   * on every restart; cleared at stop. */
  const currentSegmentSurahRef = useRef<number | null>(null);
  const reanchorIntervalRef = useRef<number | null>(null);
  /** v1.37: declared passage end of the CURRENT segment — the
   *  boundary watcher (checkReanchor) rolls the segment over before
   *  the reciter runs off it / into the next surah at its end. Set
   *  at take start and on every restart; cleared at stop. */
  const segmentPassageEndRef = useRef<{ surah: number; ayah: number } | null>(null);
  /** v1.37: passage end a rollover already failed to extend past
   *  (offline / surah tail not loaded) — do not retry the fetch +
   *  restart every poll for the same end. */
  const rolloverFailedEndRef = useRef<string | null>(null);
  /** Start ayah of the current/last take: Retry re-declares the
   *  SAME start instead of re-inferring from the topmost ayah
   *  (which, for a mid-page surah start, is the previous surah). */
  const lastMicStartRef = useRef<{ surah: number; ayah: number } | null>(null);

  /**
   * Build the session options for one segment of a take (mic round 2,
   * Job 2): shared by the tap-time start and by a mid-take re-anchor
   * restart, so both segments get identical live handlers. Only refs
   * and stable setters are closed over — no stale-closure risk.
   */
  const buildReaderSessionOpts = useCallback(
    (
      sessionAyahs: ExpectedAyah[],
      startAyah: { surah: number; ayah: number },
      expected: { surah: number; fromAyah: number; toAyah: number; ayahs: ExpectedAyah[] },
    ): StartSessionOptions => {
      const sessionFromAyah = sessionAyahs[0].ayah;
      V150.begin(startAyah);const audioPrefs=readStudioPrefs();
      return {
      surah: expected.surah,
      fromAyah: sessionFromAyah,
      // Declared range ends at the last session ayah (v1.35 word
      // cap may trim the extended passage; original slices to the
      // passage end, so this is unchanged there).
      toAyah: sessionAyahs[sessionAyahs.length - 1].ayah,
      expected: sessionAyahs,
      // The ayah he is actually on (computed above); the adapter
      // floors the start anchor at the ayah BEFORE this one, so a lock
      // onto the passage head can never become the anchor (H1).
      // With the truncated passage the floor ayah IS the passage head.
      startAyah,
      positionGuard: true,
      coachMode: audioPrefs.mode,
      helpKeys: studioHelpRef.current,
      verifySecond: audioPrefs.verify,
      onWord: (e: WordEvent) => {
        // Display key (TOKEN) for the span; `e.word` stays the REF
        // number everywhere else in this handler (word-numbering
        // fix, 2026-11-30).
        const key = displayKeyForRef(e.surah, e.ayah, e.word);
        if (e.status === 'correct' || e.status === 'self-corrected') {
          // Light the word up green (Phase 3). The tracker re-emits a
          // word on every locked position event, so dedupe by key.
          // Also the follow-the-word scroll's latest lit word.
          latestLitKeyRef.current = key;
          queueWordBatch('hl',(prev: ReadonlySet<string>) => {
            if (prev.has(key)) return prev;
            const next = new Set(prev);
            next.add(key);
            return next;
          });
          // A self-correction (v1.17): the checker resolved its flag
          // because the word was genuinely said right — clear any
          // mistake/uncertain/provisional mark; it is no longer
          // outstanding. A plain 'correct' lock does NOT clear an
          // 'uncertain' mark (Phase 1: the adapter keeps it uncertain
          // at stop, so the live lights must agree).
          queueWordBatch('mk',(prev: ReadonlyMap<string, ReaderMistake>) => {
            if (!prev.has(key)) return prev;
            if (e.status === 'correct' && prev.get(key)?.type === 'uncertain') return prev;
            const next = new Map(prev);
            next.delete(key);
            return next;
          });
          const seen = micWordsRef.current;
          if (seen.has(key)) return;
          seen.set(key, e.display);
          const tail=micTailRef.current;
          tail.push(e.display);
          if(tail.length>6)tail.shift();
          const text=tail.join(' ');
          queueWordBatch('text',text);
        } else if ((e.status === 'wrong' || e.status === 'missed' || e.status === 'extra') && detectMistakesRef.current) {
          // Narrowed to 'wrong' | 'missed' by the branch — captured
          // here, because property narrowing does not survive into
          // the setState closure below.
          // Settings → Recitation → "Detect mistakes" off: this whole
          // branch is skipped — the word keeps whatever green it had
          // (follow-along only), no red flag, no mistake entry.
          if (micWordsRef.current.delete(key)) queueWordBatch('text',(micTailRef.current=[...micWordsRef.current.values()].slice(-6)).join(' '));
          const mistakeType: 'wrong' | 'missed' | 'extra' = e.status;
          // The checker flagged this word — it was not said correctly,
          // so drop any green it had and paint it red (Phase 5). The
          // Mistakes button count updates live from this map.
          queueWordBatch('hl',(prev: ReadonlySet<string>) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
          queueWordBatch('mk',(prev: ReadonlyMap<string, ReaderMistake>) => {
            if (prev.get(key)?.type === mistakeType) return prev; // v1.30 identity dedupe
            const next = new Map(prev);
            next.set(key, {
              key,
              surah: e.surah,
              ayah: e.ayah,
              word: e.word,
              display: e.display,
              type: mistakeType,
            });
            return next;
          });
          // Mistake Feedback (Settings → Mistake Feedback): one sound
          // + vibration per newly flagged word, not per re-emitted
          // event — the checker can re-emit a word, so the per-take
          // set dedupes. (The helper honours the sound/vibrate
          // toggles; detection-off never reaches this branch.)
          const fbKey=e.feedbackGroup??key;
          if (!mistakeSoundKeysRef.current.has(fbKey)) {
            mistakeSoundKeysRef.current.add(fbKey);
            playMistakeFeedback();
          }
        } else if ((e.status === 'uncertain' || e.status === 'provisional') && detectMistakesRef.current) {
          // Phase 1 (mic upgrade): the checker flagged this word and
          // then doubted it — neutral, never a definite mistake. Drop
          // any green it had and paint it AMBER (highlight-amber), so
          // the live lights agree with the final result; no mistake
          // sound, no entry in the saved mistake log (see stopMic).
          // Detection-off skips this branch like the red one above.
          queueWordBatch('hl',(prev: ReadonlySet<string>) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
          const amberType: 'uncertain' | 'provisional' = e.status;
          queueWordBatch('mk',(prev: ReadonlyMap<string, ReaderMistake>) => {
            if (prev.get(key)?.type === amberType) return prev;
            const next = new Map(prev);
            next.set(key, {
              key,
              surah: e.surah,
              ayah: e.ayah,
              word: e.word,
              display: e.display,
              // Provisional = a due omission still owed (v1.17):
              // amber like uncertain, taken down when it resolves,
              // never saved or counted.
              type: amberType,
            });
            return next;
          });
        } else if (e.status === 'tracking') {
          // Blue pending only — no credit, not a mistake, not counted.
          // It IS the recitation frontier though (green is
          // deferred): follow-scroll must track it across the page
          // boundary or the view stays on the old page while the
          // reciter is already on the next one.
          latestLitKeyRef.current = key;
          queueWordBatch('mk',(prev: ReadonlyMap<string, ReaderMistake>) => {
            if (prev.has(key)) return prev;
            const next=new Map(prev); next.set(key,{key,surah:e.surah,ayah:e.ayah,word:e.word,display:e.display,type:'tracking'}); return next;
          });
        } else if (e.status === 'withdrawn') {
          // Tracker took the word back (v1.17): un-light it and drop
          // it from the live transcript; final result decides.
          queueWordBatch('hl',(prev: ReadonlySet<string>) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
          queueWordBatch('mk',(prev: ReadonlyMap<string, ReaderMistake>) => {
            if (prev.get(key)?.type !== 'provisional' && prev.get(key)?.type !== 'tracking') return prev;
            const next = new Map(prev);
            next.delete(key);
            return next;
          });
          if (micWordsRef.current.delete(key)) {
            const text = (micTailRef.current=[...micWordsRef.current.values()].slice(-6)).join(' ');
            queueWordBatch('text',text);
          }
          if (latestLitKeyRef.current === key) latestLitKeyRef.current = null;
        }
        // 'not-reached' is never emitted live — ignore.
      },
      onLevel: (db: number) => {
        micLevelRef.current += 1;
        const now=performance.now();
        micSampleAtRef.current=now;
        if(!micWarnStartRef.current)micWarnStartRef.current=micVoiceAtRef.current=now;
        if(db>Math.max(-48,floorDbRef.current+8))micVoiceAtRef.current=now;
        const levels=micLevelsRef.current;
        levels.push(db);if(levels.length>200)levels.shift();
        if(now-micWarnAtRef.current>=400){
          micWarnAtRef.current=now;
          const clock={now,startedAt:micWarnStartRef.current,lastSampleAt:micSampleAtRef.current,floorDb:floorDbRef.current};
          const w=audioWarningV2({...clock,levelsDb:levels,recognized:micWordsRef.current.size>0});
          const mw=micWarning({...clock,lastSpokeAt:micVoiceAtRef.current,peakDb:Math.max(...levels),highCount:levels.filter(x=>x>=-3).length,lostSince:0,prefs:audioPrefs,hasIndex:true});
          const code=audioPrefs.noise?(w||mw):'';
          setMicWarningText(code==='clipping'?t('studio.clip'):code==='noise'?t('studio.noise'):code==='tooQuiet'?t('mic.warn.tooQuiet'):code==='interrupted'?t('mic.interrupted'):'');
        }
        // AdaptiveVad (lib/vad.ts) — the same display-only VAD the
        // coach uses: its noise floor drives the live meter's "noisy
        // background" warning, and its latch feeds the "too quiet"
        // warning (MicLiveFeedback reads these refs).
        const reading = vadRef.current?.push(db, 20);
        if (reading) {
          floorDbRef.current = reading.floorDb;
          if (reading.voiceDetected) voiceDetectedRef.current = true;
        }
      },
      onTrackerHold: (holding: boolean, timeMs: number) => {
        // Mic round 2, Job 2: the tracker is re-acquiring ("Finding
        // your place…", not an error). The toast flips back when the
        // hold ends; the hold flag itself drives the re-anchor
        // trigger (see checkReanchor) — with a start timestamp, so
        // only a PERSISTING hold restarts the take.
        trackerHoldingRef.current = holding;
        holdSinceWallRef.current = holding ? Date.now() : 0;
        if (micStateRef.current !== 'recording') return;
        setMicToast(holding ? t('reader.findingPlace') : t('reader.listeningRecite'));
      },
      onLockedPosition: (key: string) => {
        // Mic round 2, Job 2: the re-anchor trigger's "last locked
        // ayah" signal, in passage order.
        const [s, a] = key.split(':').map(Number);
        if (Number.isFinite(s) && Number.isFinite(a)) {
          lastLockedAyahRef.current = { surah: s, ayah: a };
          lastLockedWallRef.current = Date.now();
        }
      },
      onTrackerState: (s: string) => {
        console.log('[reader-mic] tracker:', s);
      },
      };
    },
    [displayKeyForRef, queueWordBatch],
  );

  /** onLevel callbacks this take (capture-health watchdog). */
  const micLevelRef = useRef(0);
  const micTimerRef = useRef<number | null>(null);
  const micWatchdogRef = useRef<number | null>(null);
  const micTailRef=useRef<string[]>([]);
  const micSampleAtRef=useRef(0);
  const micVoiceAtRef=useRef(0);
  const micWarnAtRef=useRef(0);
  useEffect(()=>{
    if(micState!=='recording'||micPaused)return;
    micSampleAtRef.current=performance.now();
    const timer=window.setInterval(()=>{
      if(micStateRef.current!=='recording'||sessionRef.current?.paused)return;
      if(performance.now()-micSampleAtRef.current>2500){
        setMicWarningText(t('mic.interrupted'));
        micLevelsRef.current.length=0;
        micWarnStartRef.current=0;
      }
    },500);
    return ()=>window.clearInterval(timer);
  },[micState,micPaused,t]);

  const setMic = useCallback((s: MicState) => {
    micStateRef.current = s;
    setMicState(s);
    // v1.9: hide the AdMob banner while a take is live.
    broadcastMicLiveState(s);
  }, []);

  /**
   * Toast for a mic failure (Phase 2 state machine, lib/mic-permission):
   * Phase 4 — the wording is the shared one-wording copy, so the
   * reader names the same failure the same way as the coach and the
   * diagnostics engine test. Only the "unknown" case keeps the
   * reader's own two-part form (message + next step).
   * v1.8 (items 1+5): a denial is never persisted and never a
   * terminal state — the mic returns to 'idle' with the toast, the
   * next tap asks again (Android shows its dialog when it can), and
   * Play works immediately.
   */
  const micToastFor = useCallback((err: unknown) => {
    // Mic round 2, capture job: always show the next step with the
    // message — the old code showed the next step only for 'unknown',
    // so a denied / not-found / in-use failure left the user with a
    // bare failure and no way forward.
    // v1.9: micErrorCopy appends the technical name in parentheses
    // (e.g. "(NotReadableError)") — a failure always names itself,
    // so the next phone report is diagnosable from the toast alone.
    setMic('idle');
    setMicToast(micErrorCopy(err));
  }, [setMic]);

  /**
   * The toast Cancel control while 'loading': abort the load
   * controller. The mic returns to idle at once and the start guard
   * is released — the parked start path sees the aborted signal
   * after its await (including a shared load another screen started,
   * which may still resolve for that screen) and exits without
   * going live or repainting this take's state over a newer one.
   */
  const cancelLoadingMic = useCallback(() => {
    loadAbortRef.current?.abort();
    takeGuardRef.current.invalidate();
    isStartingMicRef.current = null;
    setMic('idle');
    setMicPaused(false);
    setMicToast(null);
  }, [setMic]);

  /** Load the engine on demand (lite by default, Mehran
   *  2026-12-14 — bundled and offline at once, identical A/B scores;
   *  full 68 MB only when chosen in Settings). One
   *  in-flight load is shared by every caller.
   *  B-9 (v1.7): `signal` cancels the load — the tap path passes
   *  its own AbortController and the reader shows a Cancel control
   *  while waiting; the background warm passes none. */
  const ensureEngine = useCallback(async (signal?: AbortSignal): Promise<RecitationEngine | null> => {
    // A tier switch in the reader's own Settings overlay applies to
    // the next take without a reload: an already-loaded engine is
    // reused only when it serves the currently chosen tier. The one
    // exception is a downgraded lite engine for a chosen Full —
    // keep serving it instead of re-attempting the 68 MB download
    // on every tap (Settings → Full retries it explicitly).
    const choice = readEngineTierChoice();
    const current = engineRef.current;
    if (
      current &&
      (current.effectiveTier === choice || (choice === 'full' && current.downgraded))
    ) {
      return current;
    }
    if (enginePromiseRef.current) return enginePromiseRef.current;
    if (!engineSupport().supported) {
      engineStateRef.current = 'unsupported';
      setMicSupported(false);
      return null;
    }
    engineStateRef.current = 'loading';
    loadProgressTrackerRef.current.reset();
    loadCancelledRef.current = false;
    // Last load stage, for the failure log below — the onProgress
    // closure writes it, so the catch reads the stage the load
    // actually died at (same pattern as the coach, 2026-12-01).
    let lastStage: string | null = null;
    setEngineDowngraded(false);
    const p = loadEngine({
      tier: choice,
      signal,
      onProgress: (prog) => {
        lastStage = prog.stage;
        // B-7/B-8 (v1.7): aggregated progress — the loader contract
        // already carries stageFraction / overallFraction (never
        // decreasing), tier, tierLabel and downgraded.
        const agg = loadProgressTrackerRef.current.update(prog);
        // Honest staged status (mic round 2, Job 1): while a tap is
        // waiting on the load, the toast names the stage + % + cache
        // source instead of a generic "loading the model".
        if (micStateRef.current === 'loading') {
          setMicToast(
            `${stageLabel(agg.stage)}… ${Math.round(agg.stageFraction * 100)}%${agg.tierLabel ? ` (${agg.tierLabel})` : ''}${agg.fromCache ? ` — ${t('reader.loadedFromDevice')}` : ''}`,
          );
        }
      },
    })
      .then((eng) => {
        engineRef.current = eng;
        engineStateRef.current = 'ready';
        setEngineReady(true);
        // B-5 (v1.7): the lite fallback is surfaced, never silent.
        setEngineDowngraded(eng.downgraded);
        engineLoadErrorRef.current = null;
        return eng;
      })
      .catch((err: unknown) => {
        // A user Cancel is not a failure: the shared promise is
        // dropped so a later tap re-runs the load, and the caller
        // shows no error toast (loadCancelledRef).
        if ((err instanceof DOMException && err.name === 'AbortError') || (err instanceof Error && err.name === 'AbortError')) {
          loadCancelledRef.current = true;
          engineStateRef.current = 'idle';
          setEngineReady(false);
          enginePromiseRef.current = null;
          return null;
        }
        // Phase 1 (mic upgrade): the old code discarded `err` entirely,
        // so a model/CDN failure in the reader was undiagnosable. Log
        // the real error with its stage, and keep it for the toast.
        // B-15 (v1.7): the loader classifies the failure (stage +
        // kind) — the toast copy is the mapped headline + recovery
        // action, not one generic line. The stage comes from the
        // error itself, never from the last progress event (B-7).
        const stage = (err as { stage?: unknown })?.stage ?? lastStage ?? 'unknown';
        const detail =
          err instanceof Error
            ? `${err.name}: ${err.message}`
            : `stage=${stage} ${String(err)}`;
        console.error('[ReaderScreen] engine load failed', { stage, error: err });
        const mapped = describeLoadError(err);
        engineLoadErrorRef.current = `${mapped.title} (${mapped.actionLabel} — ${t('mic.load.failedStage').replace('{stage}', String(stage)).replace('{detail}', detail)})`;
        engineStateRef.current = 'failed';
        setEngineReady(false);
        enginePromiseRef.current = null;
        return null;
      });
    enginePromiseRef.current = p;
    return p;
  }, []);

  /* Warm the engine in the background once the reader is interactive:
   * first user interaction, else an idle callback. The model is then
   * usually ready when the mic is tapped, so prepareMicrophone() runs
   * synchronously inside that tap (the 2026-11-22 gesture fix). If the
   * user taps first, the tap shows the loading state and waits instead.
   * The engine module is never in the first-paint bundle.
   * H5 (2026-11-27): warm just the `@tilawa/core/web` JS module at
   * mount too (no model download — cheap) so the tap can prepare the
   * mic synchronously BEFORE awaiting the model load; the old order
   * (await engine, then prepare) prepared outside the gesture on a
   * cold first tap. See startMic.
   * Mic-lag (2026-11-27): once the engine is ready, warm a throwaway
   * session too — the first startSession of the page takes ~6 s
   * (tracker/checker construction + JIT), the second ~0.16 s, and
   * nothing buffers between the tap's prepare and listen(), so the
   * first tap's opening audio would otherwise be lost. Mic round 2,
   * Job 1: that warm-up now runs inside loadEngine() before it
   * resolves, so no throwaway session is scheduled here any more —
   * 'ready' already means warmed. */
  useEffect(() => {
    /* Idle engine warm (v1.16 P1, mic cold-start): the fully lazy
     * engine kept ~62 MB off reader load but made the cold first
     * take wait 14–16 s (VM) with sub-exact first-take scores. The
     * engine now warms ONLY at idle — after the reader is
     * interactive, inside requestIdleCallback, deferred while the
     * user is scrolling/zooming or the page is hidden — so load,
     * zoom and scroll are never blocked. Lite is bundled (no
     * download); full warms only when already cached, never as a
     * surprise 68 MB idle download; data-saver blocks a remote
     * warm. A tap landing before the warm finishes joins the same
     * load, keeps the 30 s in-tap buffer and the staged preparing
     * toast, and adopts the warm's AbortController so Cancel/Back
     * still work. The JS module warm is deferred to the same idle
     * slot (speed audit 2026-12-29): @tilawa/core/web bundles
     * onnxruntime-web (~288 KB brotli, ~1.1 MB to parse), so
     * warming at mount competed with first paint, landing and
     * scroll on slow connections for a mic most readers have not
     * tapped yet. A tap before the idle warm still works exactly
     * as a tap that beat the old mount warm did: startMic awaits
     * warmWebModule() then prepares (see startMic). */
    let lastInteractionAt = 0;
    const cancelModuleWarm = scheduleIdleWarm(
      () => { void warmWebModule(); },
      {
        now: () => performance.now(),
        setTimeout: (cb, ms) => window.setTimeout(cb, ms),
        clearTimeout: (id) => window.clearTimeout(id),
        requestIdleCallback:
          typeof window.requestIdleCallback === 'function'
            ? (cb, opts) => window.requestIdleCallback(cb, opts)
            : undefined,
        cancelIdleCallback:
          typeof window.cancelIdleCallback === 'function'
            ? (id) => window.cancelIdleCallback(id)
            : undefined,
        isHidden: () => document.hidden,
        lastInteractionAt: () => lastInteractionAt,
      },
    );
    const markInteraction = () => {
      lastInteractionAt = performance.now();
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'wheel', 'touchmove', 'keydown'];
    for (const ev of events) window.addEventListener(ev, markInteraction, { passive: true, capture: true });
    window.addEventListener('scroll', markInteraction, { passive: true, capture: true });
    const cancel = scheduleIdleWarm(
      () => {
        void (async () => {
          const tier = readEngineTierChoice();
          const inApp =
            typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined' ||
            window.location.origin === 'https://localhost';
          // V6.1: website model downloads only on a mic request —
          // idle warm loads from cache (or bundled app assets) only.
          const modelCached = inApp ? false : await isModelCached();
          const decision = idleWarmDecision({
            tier,
            fullModelCached: tier === 'full' ? await isFullModelCached() : false,
            modelCached,
            assetsLocal: inApp,
            saveData: Boolean(
              (navigator as { connection?: { saveData?: boolean } }).connection?.saveData,
            ),
            supported: engineSupport().supported,
            alreadyReadyOrLoading:
              engineStateRef.current === 'ready' || enginePromiseRef.current !== null,
          });
          if (!decision.warm) return;
          const controller = new AbortController();
          idleWarmAbortRef.current = controller;
          try {
            await ensureEngine(controller.signal);
          } finally {
            if (idleWarmAbortRef.current === controller) idleWarmAbortRef.current = null;
          }
        })();
      },
      {
        now: () => performance.now(),
        setTimeout: (cb, ms) => window.setTimeout(cb, ms),
        clearTimeout: (id) => window.clearTimeout(id),
        requestIdleCallback:
          typeof window.requestIdleCallback === 'function'
            ? (cb, opts) => window.requestIdleCallback(cb, opts)
            : undefined,
        cancelIdleCallback:
          typeof window.cancelIdleCallback === 'function'
            ? (id) => window.cancelIdleCallback(id)
            : undefined,
        isHidden: () => document.hidden,
        lastInteractionAt: () => lastInteractionAt,
      },
    );
    return () => {
      cancel();
      cancelModuleWarm();
      for (const ev of events) window.removeEventListener(ev, markInteraction, { capture: true });
      window.removeEventListener('scroll', markInteraction, { capture: true });
    };
    // ensureEngine is a stable useCallback([]); mount-only warm.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Unmount: stop any live take, release the engine refcount. The
   * model stays in the Cache API for the next visit, and the shared
   * engine itself lives until pagehide (mic round 2, Job 1) so the
   * next screen starts warm — releaseEngine() only drops the ref.
   * C4/C24 (v1.7): the teardown releases the prepared capture too
   * (it used to be only nulled, never released) and cancels an
   * in-flight start (generation invalidation) and any in-flight
   * re-analysis — a take started in the cold engine-load window can
   * no longer go on to start on an unmounted screen with no UI. */
  useEffect(() => {
    // Capture the guard object (not its .current) for the cleanup —
    // reading takeGuardRef.current inside the cleanup is a stale-ref
    // lint warning and the guard itself never changes identity.
    const guard = takeGuardRef.current;
    return () => {
      guard.invalidate();
      if (micTimerRef.current !== null) window.clearTimeout(micTimerRef.current);
      if (micWatchdogRef.current !== null) window.clearTimeout(micWatchdogRef.current);
      if (reanchorIntervalRef.current !== null) window.clearInterval(reanchorIntervalRef.current);
      if (silenceIntervalRef.current !== null) window.clearInterval(silenceIntervalRef.current);
      if (micElapsedTimerRef.current !== null) window.clearInterval(micElapsedTimerRef.current);
      loadAbortRef.current?.abort();
      stopAbortRef.current?.abort();
      const prepared = preparedCaptureRef.current;
      preparedCaptureRef.current = null;
      const s = sessionRef.current;
      sessionRef.current = null;
      // The prepared capture belongs to the session once startMic
      // has it — abort/dispose own that teardown. Release it here
      // only when no session exists yet (a start still in flight
      // before its session was created), so the capture cannot leak
      // a live mic stream after the screen is gone.
      if (!s) prepared?.release();
      try {
        monitorRef.current?.destroy();
      } catch {
        /* already destroyed */
      }
      monitorRef.current = null;
      if (s) {
        void s.abort().catch(() => undefined);
        s.dispose();
      }
      engineRef.current = null;
      releaseEngine();
    };
  }, []);

  const stopMic = useCallback(
    async (why: 'user' | 'dead') => {
      // D-04/D-10 (v1.7): one stop per take — a second stop (page
      // change during "processing", a double-tap, Back) awaits the
      // in-flight stop instead of re-running the post-block and
      // double-saving the take.
      if (stopInFlightRef.current) {
        await stopInFlightRef.current;
        return;
      }
      let releaseStopGate!: () => void;
      const stopGate = new Promise<void>((resolve) => {
        releaseStopGate = resolve;
      });
      stopInFlightRef.current = stopGate;
      // The generation stamped at take start (C1): a stop that
      // finishes after the user moved on must not write its result
      // or session onto the new screen.
      const generation = takeGuardRef.current.current;
      try {
      // C8 (v1.7): a stop landing mid-restart waits (bounded) for
      // the restart to push the old segment's result into
      // segmentResultsRef — otherwise the old segment's words
      // vanish from the merged take. The restart resolves its done
      // promise in its finally (and in its catch, before calling
      // stopMic itself), so this cannot deadlock.
      if (restartDoneRef.current) {
        await Promise.race([
          restartDoneRef.current.promise,
          new Promise((resolve) => setTimeout(resolve, 10000)),
        ]);
      }
      const session = sessionRef.current;
      if (!session) return;
      // C2 (v1.7): clear any pending trailing setMic('idle') timer
      // from the previous take before this stop schedules its own —
      // a stale timer must never fire into a newer take.
      if (micTimerRef.current !== null) {
        window.clearTimeout(micTimerRef.current);
        micTimerRef.current = null;
      }
      if (micWatchdogRef.current !== null) {
        window.clearTimeout(micWatchdogRef.current);
        micWatchdogRef.current = null;
      }
      // Mic round 2, Job 2: the re-anchor watcher stops with the take.
      if (reanchorIntervalRef.current !== null) {
        window.clearInterval(reanchorIntervalRef.current);
        reanchorIntervalRef.current = null;
      }
      // The collapsed pill's elapsed timer stops with the take.
      if (micElapsedTimerRef.current !== null) {
        window.clearInterval(micElapsedTimerRef.current);
        micElapsedTimerRef.current = null;
      }
      preparedCaptureRef.current = null;
      setMic('processing');
      setMicToast(t('reader.processingRecitation'));
      // The live panel ends with the take; the adapter's stop() drains
      // the take recording from the worklet tap below.
      clearLiveMonitor();
      setMicPaused(false);
      // An initial score reveals the page. Capture the test state before
      // that render so refinement can still replace the checking score.
      const hiddenTest = testTakeRef.current && hideVersesRef.current;
      let result: SessionResult | null = null;
      /** Id of the persisted take audio, when one is saved (Phase 2)
       * — rides on the saved session record below. */
      let takeAudioId: string | undefined;
      // D-01/D-03 (v1.7): the stop reports its two stages
      // ('flushing' → 'refining') and the re-analysis is
      // cancellable via stopAbortRef (Cancel button on the toast).
      const stopAbort = new AbortController();
      stopAbortRef.current = stopAbort;
      try {
        result = await session.stop({
          signal: stopAbort.signal,
          onStage: (stage) => {
            setStopStage(stage);
            setMicToast(stopStageLabel(stage, Date.now() - micStartRef.current));
          },
          // v1.34 fast results: show the live result the moment it
          // exists; second verification refines behind it and the
          // final result below replaces it. Refinement is
          // additive-only, so nothing shown correct is demoted.
          onLiveResult: (snapshot) => {
            if (!takeGuardRef.current.isCurrent(generation)) return;
            discardLiveBatch();
            const live = segmentResultsRef.current.length
              ? mergeSessionResults([...segmentResultsRef.current, snapshot]) : snapshot;
            const liveMistakes = new Map<string, ReaderMistake>();
            for (const [k, m] of peekMapRef.current) liveMistakes.set(k, m);
            for (const w of live.words) {
              if (!live.followOnly && (w.status === 'wrong' || w.status === 'missed' || w.status === 'extra' || w.status === 'uncertain') && detectMistakesRef.current) {
                const k = displayKeyForRef(w.surah, w.ayah, w.word);
                liveMistakes.set(k, { key: k, surah: w.surah, ayah: w.ayah, word: w.word, display: w.display, type: w.status });
              }
            }
            setMistakeMap(liveMistakes);
            setHighlightedWords(reviewGreens(live, displayKeyForRef));
            if (hiddenTest && hasGrade(live) && live.micHeardAudio && live.durationMs >= MIN_READER_SESSION_MS) {
              const wordMistakes = detectMistakesRef.current
                ? live.words.filter((w) => w.status === 'wrong' || w.status === 'missed' || w.status === 'extra').length
                : 0;
              const peekCount = peekMapRef.current.size;
              setHideVerses(false);
              setTestScore({
                accuracy: Math.round(live.reachedCount > 0 ? (live.correctCount / live.reachedCount) * 100 : 0),
                mistakes: wordMistakes + peekCount,
                peeks: peekCount,
                wordMistakes,
                reached: live.reachedCount, unsure: live.uncertainCount,
                checking: true,
              });
            }
          },
        });
      } catch {
        result = null;
      } finally {
        if (stopAbortRef.current === stopAbort) stopAbortRef.current = null;
      }
      if (!takeGuardRef.current.isCurrent(generation)) return;
      discardLiveBatch();
      setStopStage(null);
      if (!result) setTestScore((prev) => (prev?.checking ? null : prev));
      // D-10 (v1.7): only the current take may clear the session
      // ref — a newer take owns it now.
      if (sessionRef.current === session) sessionRef.current = null;
      // D-10 (v1.7): the take moved on while this stop was running
      // — its result and session belong to the old take.
      if (!takeGuardRef.current.isCurrent(generation)) return;
      // Mic round 2, Job 2: merge this take's segments (a take that
      // re-anchored mid-page) into one result before anything reads
      // it — transcript, mistake list, session record, test score.
      if (result && segmentResultsRef.current.length > 0) {
        const segments = segmentResultsRef.current;
        segmentResultsRef.current = [];
        result = mergeSessionResults([...segments, result]);
        console.log('[reader-mic] take-merged:', JSON.stringify({
          segments: segments.length + 1,
          correct: result.correctCount,
          reached: result.reachedCount,
          missed: result.missedCount,
          unclear: result.unclear,
          anchorKey: result.anchorKey,
        }));
      } else {
        segmentResultsRef.current = [];
      }
      // v1.29: weak-ayah spaced revision + Automatic bench.
      if (result && detectMistakesRef.current) {
        try {
          const book = rememberTake(readWeakBook(), {
            words: result.words as never,
            peeked: peekMapRef.current.size > 0,
            followOnly: result.followOnly,
            unclear: result.unclear,
            reachedCount: result.reachedCount,
          }, Date.now());
          localStorage.setItem(WEAK_BOOK_KEY, JSON.stringify(book));
          const prefs = readStudioPrefs();
          const lag = result.lagMs ? lagStats(result.lagMs) : null;
          if (lag && result.durationMs > 6000) {
            saveStudioPrefs({
              bench: { median: lag.median, p95: lag.p95 },
              autoFull: autoFullDecision({
                lagsMs: result.lagMs ?? [], durationMs: result.durationMs,
                fullReady: !!prefs.fullReady,
                deviceMemoryGb: (navigator as { deviceMemory?: number }).deviceMemory,
                hardwareConcurrency: navigator.hardwareConcurrency,
              }),
            });
          }
        } catch { /* revision book is best-effort */ }
      }
      lastLockedAyahRef.current = null;
      trackerHoldingRef.current = false;
      holdSinceWallRef.current = 0;
      currentSegmentSurahRef.current = null;
      segmentPassageEndRef.current = null;
      rolloverFailedEndRef.current = null;
      // D-04/D-10 (v1.7): claim this take's save id once, before any
      // persist below — the audio persist and the session record
      // both use it, so a re-entered stop saves nothing twice.
      const takeId = readerSessionIdRef.current ?? newCoachSessionId();
      const firstSave = claimSessionId(takeId);
      if (result) {
        // Final transcript, in passage order: the words the tracker
        // confirmed as correctly recited.
        const heard = result.words
          .filter((w) => w.status === 'correct' || w.status === 'self-corrected')
          .map((w) => w.display)
          .join(' ');
        setSpokenText(hasGrade(result) ? heard : '');
        setInterimText('');
        console.log('[reader-mic] result:', {
          correct: result.correctCount,
          reached: result.reachedCount,
          missed: result.missedCount,
          noSpeech: result.noSpeech,
          unclear: result.unclear,
          anchor: result.anchorIndex,
          anchorWord: result.anchorKey,
          micHeardAudio: result.micHeardAudio,
          durationMs: result.durationMs,
        });
        // Phase 5: the authoritative mistake list for this take — the
        // final per-word result, not just the live checker events.
        // Phase 1 (mic upgrade): only words the checker CONFIRMED are
        // 'wrong'/'missed' — an unobserved word without a confirmed
        // flag is 'not-reached', never a miss (the old "went past"
        // inference is gone). 'uncertain' words join the map too, in
        // amber, so the user can retry them — but they are never
        // logged as mistakes (see the fold-in below). The highlights
        // persist after stop for review.
        // Phase 6: peeks logged during a test take survive the stop —
        // they are merged in front of the word mistakes (passage
        // order is not defined for a peek, which covers a whole
        // line/verse).
        const finalMistakes = new Map<string, ReaderMistake>();
        for (const [k, m] of peekMapRef.current) finalMistakes.set(k, m);
        // Detection off: only peeks survive — the engine's word flags
        // are not recorded (same gate as the live branch above).
        for (const w of result.words) {
          if (!result.followOnly && (w.status === 'wrong' || w.status === 'missed' || w.status === 'extra' || w.status === 'uncertain') && detectMistakesRef.current) {
            // Display key (TOKEN) for the span; `word` stays the REF
            // number, so `m.word - 1` below is the spoken rank.
            const k = displayKeyForRef(w.surah, w.ayah, w.word);
            finalMistakes.set(k, {
              key: k,
              surah: w.surah,
              ayah: w.ayah,
              word: w.word,
              display: w.display,
              type: w.status,
            });
          }
        }
        setMistakeMap(finalMistakes);
        setHighlightedWords(reviewGreens(result, displayKeyForRef));
        setMistakeTooltip(null);
        // The saved log is the reader's archive too: fold this take's
        // word mistakes into it (peeks are not word mistakes and are
        // skipped), so the Mistakes modal's saved-log section and
        // /hifz/mistakes stay truthful for reader users. addMistake
        // dedupes a repeat of the same word in the same ayah on the
        // same day into attempts, never a duplicate row.
        {
          let log = loadMistakes();
          let changed = false;
          for (const m of finalMistakes.values()) {
            if (m.word <= 0) continue;
            // Phase 1: 'uncertain' words are never logged as mistakes —
            // the checker doubted them, so they must not enter the
            // mistake history, the weak-word washes, or the test score.
            if (m.type === 'uncertain') continue;
            // `m.word` is the REF number (Uthmani spoken), so `- 1`
            // is the canonical 0-based spoken rank — no conversion
            // (word-numbering fix, 2026-11-30).
            log = addMistake(log, {
              surah: m.surah,
              ayah: m.ayah,
              word: m.display,
              expected: m.display,
              date: new Date().toISOString(),
              wordIndex: m.word - 1,
              type: m.type === 'wrong' ? 'incorrect' : m.type === 'extra' ? 'extra' : 'missed',
              source: 'engine',
            });
            changed = true;
          }
          if (changed) saveMistakes(log);
        }
        if (finalMistakes.size > 0) {
          console.log(
            '[reader-mic] mistakes:',
            [...finalMistakes.values()].map((m) => `${m.key} ${m.display} (${m.type})`),
          );
        }
        // Take replay (Phase 2): the adapter recorded the take as PCM
        // via the worklet tap. Encode it as WAV; keep it in memory
        // for this visit's replay, and persist it ONLY when saveAudio
        // is on AND the take counts as a session (otherwise the audio
        // would be orphaned with no session record). The persisted
        // audioId rides on the saved session record, so My Progress
        // history can offer it.
        setLastTakeResult(result);
        // Phase 4: the page this take belongs to (replay card guard).
        setLastTakePage(pageRef.current);
        setReplayDismissed(false);
        try {
          let saveAudio = true;
          try {
            saveAudio = loadSettings().saveAudio ?? true;
          } catch {
            /* default stands */
          }
          if (result.takeRecording) {
            if (saveAudio !== false) {
              const metaForAudio = micSessionMetaRef.current;
              const blob = encodeWavPcm16(result.takeRecording.samples, result.takeRecording.sampleRate);
              const recording: SharedRecording = {
                blob,
                fileName: recordingFileName(
                  metaForAudio?.surah ?? result.words[0]?.surah ?? 1,
                  metaForAudio?.fromAyah ?? result.words[0]?.ayah ?? 1,
                  metaForAudio?.toAyah ?? result.words[0]?.ayah ?? 1,
                  'wav',
                ),
              };
              setTakeAudio(recording);
              setTakeAudioNote(null);
              const willSaveSession = hasGrade(result) && result.micHeardAudio && result.durationMs >= MIN_READER_SESSION_MS;
              if (firstSave && saveAudio === true && willSaveSession) {
                const id = takeId;
                const savedAudio = await saveSessionAudio(id, blob, {
                  date: new Date().toISOString(),
                  rangeLabel: `${metaForAudio?.surah ?? ''}:${metaForAudio?.fromAyah ?? ''}–${metaForAudio?.toAyah ?? ''}`,
                  durationSec: Math.round(result.durationMs / 1000),
                  mistakes: result.missedCount,
                });
                if (savedAudio) takeAudioId = id;
              }
            } else {
              setTakeAudio(null);
              setTakeAudioNote(t('reader.recordingOff'));
            }
          } else {
            setTakeAudio(null);
            setTakeAudioNote(t('reader.noAudioCaptured'));
          }
        } catch {
          /* recording unavailable — the take still counts */
          setTakeAudio(null);
          setTakeAudioNote(t('reader.noAudioCaptured'));
        }
      }
      if (why === 'dead') {
        // Capture never delivered a frame (e.g. a suspended
        // AudioContext from an out-of-gesture prepare on first use):
        // leave the message up so the user can read it — the retry tap
        // runs in-gesture with the engine already loaded.
        testTakeRef.current = false;
        setMic('idle');
        setMicToast(t('mic.noAudioSending'));
        micTimerRef.current = window.setTimeout(() => setMicToast(null), 4000);
        return;
      }
      // Phase 4: a finished take is a practice session — save it
      // (date, surah, duration, real accuracy, mistake list) to the
      // coach session store. A dead capture saves nothing; a take
      // too short or with no audio heard does not count either.
      // D-04/D-10 (v1.7): only the first stop of the take saves —
      // the id is the take's own, so recordCoachSession dedupes a
      // repeat even if this guard is ever bypassed.
      if (firstSave && result && hasGrade(result) && micSessionMetaRef.current) {
        const meta = micSessionMetaRef.current;
        micSessionMetaRef.current = null;
        const mistakeWords = result.words
          .filter((w) => w.status === 'wrong' || w.status === 'missed' || w.status === 'extra')
          .map((w) => w.display);
        // Phase 6: peeks count as mistakes, so they join the saved
        // record's count and word list.
        const peekLabels = [...peekMapRef.current.values()].map((m) => t('reader.peekAyah').replace('{n}', String(m.ayah)));
        const saved = saveReaderSession({
          id: takeId,
          surah: meta.surah,
          fromAyah: meta.fromAyah,
          toAyah: meta.toAyah,
          durationMs: result.durationMs,
          correct: result.correctCount,
          reached: result.reachedCount,
          missed: result.missedCount,
          // D-06 (v1.7): total words in the declared passage, so the
          // saved record carries reached/total + complete and a
          // partial take is never presented as a clean 100% session.
          totalWords: result.words.length,
          mistakeWords,
          micHeardAudio: result.micHeardAudio,
          peeks: peekMapRef.current.size,
          peekLabels,
          // The mushaf page the take was on — the Activity tab's
          // Pages chart counts distinct pages per day from this.
          // Phase 5 (2026-12-01, live verification): use pageRef,
          // not the `page` state — stopMic's dep array does not
          // include `page`, so the state here is the stale closure
          // from before the jump (a 2:255 take on page 42 saved
          // page=1). pageRef is re-synced on every render.
          page: pageRef.current,
          edition: editionRef.current,
          // Phase 2: the persisted take audio, when one was saved.
          ...(takeAudioId ? { audioId: takeAudioId } : {}),
        });
        if (saved) {
          console.log('[reader-mic] session saved:', {
            surah: saved.surah,
            range: saved.range,
            durationSec: saved.durationSec,
            accuracy: Math.round(saved.accuracy),
            mistakes: saved.mistakes,
          });
        } else {
          console.log('[reader-mic] session not saved: take too short or no audio heard');
        }
      }
      if (!takeGuardRef.current.isCurrent(generation)) return;
      if (result && !hasGrade(result)) setTestScore(null);
      // Phase 6 — test score: a take that started with the text
      // hidden and still has it hidden at stop is a memorisation
      // test. When it counts as a session (audio heard, ≥ 3 s),
      // unblur the text so the green/red review is visible, and
      // show the score popup: accuracy from the engine result,
      // mistake count = word mistakes + peeks. A normal visible take
      // shows no popup; a dead or too-short take shows none either
      // (an accidental tap should not pop a score). The flag is
      // cleared so a later stop cannot re-show the score.
      if (
        result &&
        hiddenTest && hasGrade(result) &&
        result.micHeardAudio &&
        result.durationMs >= MIN_READER_SESSION_MS
      ) {
        // Detection off: the score counts peeks only — the engine's
        // word flags were never shown, so they must not count either.
        const wordMistakes = detectMistakesRef.current
          ? result.words.filter((w) => w.status === 'wrong' || w.status === 'missed' || w.status === 'extra').length
          : 0;
        const peekCount = peekMapRef.current.size;
        const accuracy = result.reachedCount > 0 ? (result.correctCount / result.reachedCount) * 100 : 0;
        setHideVerses(false);
        setTestScore({
          reached: result.reachedCount, unsure: result.uncertainCount,
          accuracy: Math.round(accuracy),
          mistakes: wordMistakes + peekCount,
          peeks: peekCount,
          wordMistakes,
        });
        console.log('[reader-mic] test score:', {
          accuracy: Math.round(accuracy),
          mistakes: wordMistakes + peekCount,
          peeks: peekCount,
        });
      }
      testTakeRef.current = false;
      // Session Start & Stop feedback: the same sound + vibration
      // when the take ends, if enabled.
      playSessionFeedback();
      // Unclear take (2026-11-27): the mic heard audio but the tracker
      // never followed it well enough to trust per-word colours — e.g.
      // a very short take, or recitation too quiet for the model. The
      // words stay unlit (never falsely green or red), and the toast
      // says so plainly instead of leaving the user wondering why
      // nothing happened. A dead capture returns before this point.
      const showUnclear = result && (result.interrupted || (result.unclear && result.micHeardAudio));
      if (showUnclear) {
        // One wording for the "could not follow" verdict, shared with
        // the coach (i18n `coach.unclear`, Phase 1).
        setMicToast(t(result?.interrupted?'mic.interrupted':'coach.unclear'));
      }
      // C2 (v1.7): the trailing setMic('idle') timer only fires when
      // no newer take has started since this stop — a stale timer
      // must never label a live take 'idle' (the test-score
      // "Recite again" race). startMic also clears this timer.
      const stopGeneration = generation;
      micTimerRef.current = window.setTimeout(() => {
        if (takeGuardRef.current.isCurrent(stopGeneration)) {
          setMic('idle');
          setMicToast(null);
        }
      }, showUnclear ? 4000 : 350); // v1.34: was 1200 — ~70% of Stop→visible on clean takes (measured)
      } finally {
        // D-04/D-10 (v1.7): the stop gate always clears — even on a
        // failed stop or an early return — so the next stop is never
        // stuck behind a settled gate.
        if (stopInFlightRef.current === stopGate) stopInFlightRef.current = null;
        releaseStopGate();
      }
    },
    [setMic, displayKeyForRef, t, clearLiveMonitor],
  );

  /**
   * Mic round 2, Job 2 (114:1 fix): the ayah the user is about to
   * recite, read LIVE from the DOM at tap/restart time. `visibleText`
   * (state + ref) is only as fresh as the rAF scroll check, and the
   * topmost ayah alone cannot identify the recited ayah on a short
   * multi-surah page: Mushaf page 604 is 886 px tall in a 655 px
   * viewport (max scroll 231 px), so 114:1 sits at 396–441 px and can
   * NEVER be the topmost ayah — the topmost is 113:1 at max scroll,
   * 112:1 at landing — yet the user scrolled there to recite 114:1.
   * Priority:
   *  (a) the last jump/restore target ayah (search, sheet, deep
   *      link), when its element is still visible in the viewport —
   *      the user's own stated target. TAP-TIME ONLY
   *      (includeJumpTarget): mid-take the target is where the take
   *      STARTED, not where the user is — restartTake and the
   *      re-anchor trigger pass false;
   *  (b) at max scroll, the first visible ayah of the LAST visible
   *      surah, when it differs from the topmost surah — the user
   *      deliberately scrolled to the page tail to read it (on a
   *      single-surah page this is a no-op by construction);
   *  (c) the live DOM topmost ayah (topmostAyahIn), falling back to
   *      visibleTextRef when the DOM read is unavailable (or outside
   *      a continuous mode).
   * The caller builds the passage from the returned ayah's surah
   * (expectedForSurah) and truncates from its floor ayah, so the
   * passage always covers the recited ayah. Null when nothing can
   * be determined — callers then fall back to the passage head.
   */
  const micStartAyah = useCallback((includeJumpTarget: boolean) => {
    // v1.35: read the live DOM in one-page mode too (ayah anchors
    // are rendered there; zoomed/panned, the topmost visible ayah
    // is the actual start, not the page head it used to fall back
    // to). The max-scroll tail-surah rule below stays continuous-
    // only: in one-page the whole page is visible by design.
    const mainEl = containerRef.current;
    if (mainEl) {
      const mainRect = mainEl.getBoundingClientRect();
      const vhTop = mainRect.top;
      const vhBottom = mainRect.bottom;
      const visible = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        return r.bottom > vhTop && r.top < vhBottom;
      };
      // (a) Last jump/restore target, if it still expresses intent
      // (tap only). Visible is not enough in a continuous list: a
      // target scrolled past / far down the viewport is stale and
      // must not override the live topmost ayah (Workstream C).
      const target = includeJumpTarget ? lastRestoreRef.current?.ayah : undefined;
      if (target) {
        const el = mainEl.querySelector(`[data-verse-key="${target}"]`);
        if (el && jumpTargetStillIntent({
          continuous: isContinuous,
          visible: visible(el),
          targetTop: (el as HTMLElement).getBoundingClientRect().top,
          viewportTop: vhTop,
          viewportHeight: vhBottom - vhTop,
        })) {
          const [s, a] = target.split(':').map(Number);
          if (Number.isFinite(s) && Number.isFinite(a)) return { surah: s, ayah: a };
        }
      }
      // (b) Max scroll + a later surah visible below the topmost.
      const maxScroll = Math.max(0, mainEl.scrollHeight - mainEl.clientHeight);
      if (isContinuous && mainEl.scrollTop >= maxScroll - 4) {
        const els = mainEl.querySelectorAll('[data-text-ayah], [data-translation-ayah]');
        const seen: { surah: number; firstAyah: number }[] = [];
        for (const e of els) {
          if (!visible(e)) continue;
          const key = (e as HTMLElement).dataset.verseKey;
          if (!key) continue;
          const [s, a] = key.split(':').map(Number);
          if (!Number.isFinite(s) || !Number.isFinite(a)) continue;
          if (!seen.some((x) => x.surah === s)) seen.push({ surah: s, firstAyah: a });
        }
        if (seen.length > 1) {
          const lastSeen = seen[seen.length - 1];
          return { surah: lastSeen.surah, ayah: lastSeen.firstAyah };
        }
      }
      // (c) Live DOM topmost.
      const topmost = topmostAyahIn(mainEl);
      const key = topmost?.dataset?.verseKey;
      if (key) {
        const [s, a] = key.split(':').map(Number);
        if (Number.isFinite(s) && Number.isFinite(a)) return { surah: s, ayah: a };
      }
    }
    const vt = visibleTextRef.current;
    if (vt?.ayah) {
      const [s, a] = vt.ayah.split(':').map(Number);
      if (Number.isFinite(s) && Number.isFinite(a)) return { surah: s, ayah: a };
    }
    return null;
  }, [isContinuous]);

  /**
   * RE-ANCHOR (mic round 2, Job 2): restart the session mid-take when
   * the reciter has moved to another ayah on the page and the tracker
   * is stuck there. The engine has no setPassage/re-anchor API, so
   * the restart is the mechanism: the new segment listens FIRST
   * (same prepared capture — same mic, same tap — so no audio gap),
   * then the old segment is ended and its result kept for the
   * stop-time merge. The new passage is truncated from the new
   * topmost ayah exactly as the tap-time fix does (50da882). The
   * take recording is untouched by the restart — the tap runs
   * continuously and the final stop drains the whole take once.
   * Words recited in the ~0.5 s between the new listen and the old
   * end are heard by BOTH segments; the merge dedupes by key.
   */
  const restartTake = useCallback(
    async (
      reason: 'moved' | 'surah-boundary' | 'page-boundary' | 'next-surah',
      explicitStart?: { surah: number; ayah: number },
    ) => {
      if (restartInFlightRef.current) return;
      if (micStateRef.current !== 'recording') return;
      const session = sessionRef.current;
      const prepared = preparedCaptureRef.current;
      const engine = engineRef.current;
      if (!session || !engine || !prepared) return;
      if (session.paused || session.segmentEnded) return;
      // C1/C8 (v1.7): the take's generation at restart start — a
      // stop that lands mid-restart must not lose this segment, and
      // a stale restart must not touch a newer take.
      const generation = takeGuardRef.current.current;
      restartInFlightRef.current = true;
      // C8 (v1.7): stopMic awaits this promise (bounded) when it
      // lands mid-restart, so the old segment's result is pushed
      // before the stop merges.
      let resolveRestartDone!: () => void;
      const restartDone = new Promise<void>((resolve) => {
        resolveRestartDone = resolve;
      });
      restartDoneRef.current = { promise: restartDone, resolve: resolveRestartDone };
      try {
        // v1.37 boundary rollover: fetch the following pages FIRST
        // (old segment still listening; short budget, loaded pages
        // stand on failure) so the new passage can extend past the
        // old end / into the next surah even when those pages were
        // never rendered (one-page mode, no scroll).
        if (reason === 'page-boundary' || reason === 'next-surah' || reason === 'surah-boundary') {
          try {
            const basePage = visibleTextRef.current?.page ?? pageRef.current;
            await Promise.race([
              Promise.all([basePage + 1, basePage + 2, basePage + 3]
                .filter((n) => n >= 1 && n <= totalPages)
                .map((n) => fetchPage(n).catch(() => null))),
              new Promise((resolve) => setTimeout(resolve, 1200)),
            ]);
          } catch { /* loaded passage stands */ }
          if (!takeGuardRef.current.isCurrent(generation)) return;
          if (micStateRef.current !== 'recording') return;
        }
        // Mic round 2, Job 2 (114:1 fix): the restart passage is
        // built from the topmost ayah's surah AT RESTART TIME, not
        // from memoised `activeExpected` — a cross-surah move (113 →
        // 114 on page 604) used to restart with the old surah's
        // passage (findIndex -1 silently kept it whole) and the new
        // surah could never be scored.
        let expected = activeExpected;
        const startAyah = explicitStart ?? micStartAyah(false) ??
          (expected ? { surah: expected.surah, ayah: expected.fromAyah } : null);
        if (!startAyah) return;
        // Page-crossing root cause (phone report): the
        // restart segment declared only the VISIBLE page
        // (activeExpected), unlike the tap-time start which extends
        // past the page end. After a manual turn / boundary
        // rollover the segment therefore ran off its declared end
        // at the next page and captured nothing there. Always take
        // the extended passage for the start surah when it covers
        // the start ayah (loaded + just-fetched pages).
        const extended = expectedForSurah(startAyah.surah);
        if (
          extended &&
          extended.ayahs.some((a) => a.surah === startAyah.surah && a.ayah === startAyah.ayah) &&
          (!expected || extended.toAyah > expected.toAyah || startAyah.surah !== expected.surah)
        ) {
          expected = extended;
        }
        if (!expected) return;
        let startPos = expected.ayahs.findIndex(
          (a) => a.surah === startAyah.surah && a.ayah === startAyah.ayah,
        );
        if (startPos < 0) {
          // v1.35: no silent whole-passage fallback — rebuild the
          // range around the actual start ayah, or do not restart.
          const rebuilt = expectedForSurah(startAyah.surah);
          const pos = rebuilt?.ayahs.findIndex(
            (a) => a.surah === startAyah.surah && a.ayah === startAyah.ayah,
          ) ?? -1;
          if (!rebuilt || pos < 0) {
            console.log('[reader-mic] restart-start-not-in-passage:', JSON.stringify(startAyah));
            return;
          }
          expected = rebuilt;
          startPos = pos;
        }
        const sliced = ensureEntryContext(contiguousPassage(expected.ayahs,startPos), expected.ayahs, startAyah);
        // v1.37: cap applies to the extended passage.
        const sessionAyahs = capSessionAyahs(sliced);
        // v1.37 no-churn guard: a page-boundary rollover that cannot
        // actually extend past the old passage end (offline, tail
        // not loaded) keeps the OLD segment running instead of
        // restarting into the same end every poll.
        if (reason === 'page-boundary') {
          const oldEnd = segmentPassageEndRef.current;
          const newEnd = sessionAyahs[sessionAyahs.length - 1];
          if (oldEnd && newEnd.surah === oldEnd.surah && newEnd.ayah <= oldEnd.ayah) {
            rolloverFailedEndRef.current = `${oldEnd.surah}:${oldEnd.ayah}`;
            console.log('[reader-mic] rollover-no-extension:', JSON.stringify({ oldEnd, newEnd: newEnd.ayah }));
            return;
          }
        }
        // Token map: MERGE, never replace — the stop-time mistake
        // list reads this map for every segment's ayahs, and the
        // first segment's ayahs leave the new passage.
        const mergedTokens = new Map(sessionExpectedTokensRef.current);
        for (const a of sessionAyahs) mergedTokens.set(`${a.surah}:${a.ayah}`, splitWords(a.text));
        sessionExpectedTokensRef.current = mergedTokens;
        // Session record spans the whole take: keep the first
        // segment's head, extend the tail. A cross-surah take keeps
        // the first surah in the record (per-take, not per-surah).
        const prevMeta = micSessionMetaRef.current;
        micSessionMetaRef.current = {
          surah: prevMeta?.surah ?? expected.surah,
          fromAyah: prevMeta?.fromAyah ?? sessionAyahs[0].ayah,
          toAyah: sessionAyahs[sessionAyahs.length - 1].ayah,
        };
        currentSegmentSurahRef.current = expected.surah;
        segmentPassageEndRef.current = {
          surah: expected.surah,
          ayah: sessionAyahs[sessionAyahs.length - 1].ayah,
        };
        rolloverFailedEndRef.current = null;
        // New segment listens first (no audio gap), then the old one
        // ends. skipTapBufferFeed: the tap already fed this audio to
        // the previous segment — re-feeding would double-hear it.
        const newSession = engine.startSession(buildReaderSessionOpts(sessionAyahs, startAyah, expected));
        sessionRef.current = newSession;
        if (prepared) await newSession.startMic(prepared, { skipTapBufferFeed: true });
        // C8 (v1.7): the take moved on while the restart was in
        // flight — do not end the old segment onto a newer take.
        if (!takeGuardRef.current.isCurrent(generation)) return;
        const segResult = await session.endSegment();
        segmentResultsRef.current.push(segResult);
        lastLockedAyahRef.current = null;
        lastLockedWallRef.current = Date.now();
        trackerHoldingRef.current = false;
        holdSinceWallRef.current = 0;
        lastRestartWallRef.current = Date.now();
        setMicToast(t('reader.listeningRecite'));
        console.log('[reader-mic] re-anchored:', JSON.stringify({
          reason,
          surah: startAyah.surah,
          ayah: startAyah.ayah,
          segments: segmentResultsRef.current.length + 1,
        }));
      } catch (err) {
        // The take is unrecoverable mid-restart: end it cleanly with
        // whatever the segments heard, instead of leaving a dead
        // 'recording' state the user cannot stop.
        console.error('[reader-mic] re-anchor failed', err);
        // C8 (v1.7): resolve the done promise BEFORE calling stopMic
        // — stopMic waits on it when a restart is in flight, and
        // waiting on a promise this catch must resolve would hang
        // the stop on its 10 s bound.
        restartDoneRef.current = null;
        resolveRestartDone();
        await stopMic('user');
      } finally {
        restartInFlightRef.current = false;
        if (restartDoneRef.current) {
          restartDoneRef.current = null;
          resolveRestartDone();
        }
      }
    },
    [activeExpected, buildReaderSessionOpts, expectedForSurah, micStartAyah, stopMic, fetchPage, totalPages],
  );

  /**
   * Re-anchor trigger (mic round 2, Job 2): polled once a second
   * while recording. Ordinary scrolling must NOT restart the take —
   * the trigger needs BOTH halves: the recitation position
   * (micStartAyah, jump target excluded mid-take) moved ≥ 2 ayahs
   * from the last locked ayah (2 mirrors the engine's NEAR_AYAHS)
   * AND the tracker is holding or has emitted no on-passage locked
   * event for ~3 s. A recitation surah different from the segment
   * surah restarts on its own (the second surah was never in the
   * passage). A brief re-acquisition after a stumble never reaches
   * the threshold, so it never restarts the take.
   */
  const checkReanchor = useCallback(() => {
    if (micStateRef.current !== 'recording') return;
    if (restartInFlightRef.current) return;
    const session = sessionRef.current;
    if (!session || session.paused || session.segmentEnded) return;
    if (Date.now() - lastRestartWallRef.current < 5000) return;
    // The recitation position is micStartAyah (jump target excluded
    // mid-take — it is where the take STARTED), NOT the raw topmost
    // ayah: on page 604 at max scroll the topmost is 113:1 while
    // the user recites 114:1, so a topmost-vs-segment comparison
    // restarts the take every 5 s and each restart kills the
    // segment before it can lock (proven live 2026-12-02: G1b
    // churned 4 segments, 0 words scored, the last segment starting
    // after the 6 s speech had already played).
    const start = micStartAyah(false);
    const meta = micSessionMetaRef.current;
    if (!meta) return;
    if (currentSegmentSurahRef.current === null) return;
    const holdingMsEarly = trackerHoldingRef.current && holdSinceWallRef.current > 0
      ? Date.now() - holdSinceWallRef.current
      : 0;
    // v1.37 boundary watcher: roll the segment over before the
    // declared passage runs out (page/surah crossing without a
    // scroll or page turn used to deadlock: tracker holding, no
    // restart, no green on the new page). Decision is pure
    // (lib/mic-page-crossing boundaryAction, unit-tested).
    const segEnd = segmentPassageEndRef.current;
    const action = boundaryAction({
      segmentSurah: currentSegmentSurahRef.current,
      passageEndAyah: segEnd && segEnd.surah === currentSegmentSurahRef.current ? segEnd.ayah : null,
      surahAyahCount: getSurahById(currentSegmentSurahRef.current)?.ayahCount ?? null,
      lastLocked: lastLockedAyahRef.current,
      topmost: start,
      holdingMs: holdingMsEarly,
    });
    if (action === 'next-surah') {
      void restartTake('next-surah', { surah: currentSegmentSurahRef.current + 1, ayah: 1 });
      return;
    }
    if (action === 'extend' || action === 'extend-topmost') {
      const endKey = segEnd ? `${segEnd.surah}:${segEnd.ayah}` : null;
      if (action === 'extend' && endKey && rolloverFailedEndRef.current === endKey) {
        // Already proved this end cannot extend; keep listening.
        // extend-topmost is NOT blocked: the visible ayah moving
        // past the passage end (manual page turn) is new
        // information — the restart passage can extend now.
      } else {
        const anchor = action === 'extend-topmost' && start
          ? start
          : lastLockedAyahRef.current;
        if (anchor) {
          void restartTake('page-boundary', { surah: anchor.surah, ayah: anchor.ayah });
          return;
        }
      }
    }
    // No-lock rescue (Workstream C): never locked + tracker holding
    // + a different surah's first ayah visible in the upper half —
    // the mid-page start deadlock (declared previous-surah tail,
    // reciting the new surah). Roll onto that surah instead of
    // highlighting nothing for the whole take.
    if (!lastLockedAyahRef.current && holdingMsEarly >= 3000 && containerRef.current) {
      const mainEl = containerRef.current;
      const view = mainEl.getBoundingClientRect();
      const starts: { surah: number; top: number }[] = [];
      for (const el of Array.from(mainEl.querySelectorAll('[data-verse-key$=":1"]'))) {
        const key = (el as HTMLElement).dataset.verseKey ?? '';
        const surah = Number(key.split(':')[0]);
        if (!Number.isFinite(surah)) continue;
        const r = (el as HTMLElement).getBoundingClientRect();
        if (r.bottom > view.top && r.top < view.bottom) starts.push({ surah, top: r.top });
      }
      const rescue = noLockRescueSurah({
        segmentSurah: currentSegmentSurahRef.current,
        lastLocked: lastLockedAyahRef.current,
        holdingMs: holdingMsEarly,
        visibleSurahStarts: starts,
        viewportTop: view.top,
        viewportHeight: view.bottom - view.top,
      });
      if (rescue !== null) {
        console.log('[reader-mic] no-lock-rescue:', JSON.stringify({ from: currentSegmentSurahRef.current, to: rescue }));
        void restartTake('surah-boundary', { surah: rescue, ayah: 1 });
        return;
      }
    }
    if (!start) return;
    const { surah: s, ayah: a } = start;
    if (s !== currentSegmentSurahRef.current) {
      // A mixed page can start in the previous surah. Keep the chosen
      // passage while it is visible. Allow moving back once it leaves
      // the viewport, and keep all forward boundary transitions intact.
      const activeSurah = currentSegmentSurahRef.current;
      const reader = containerRef.current;
      if (s < activeSurah && reader) {
        const view = reader.getBoundingClientRect();
        const anchors = reader.querySelectorAll('[data-verse-key^="' + activeSurah + ':"]');
        for (const verse of Array.from(anchors)) {
          const rect = verse.getBoundingClientRect();
          if (rect.height > 0 && rect.bottom > view.top && rect.top < view.bottom) return;
        }
      }
      void restartTake('surah-boundary');
      return;
    }
    const lastLocked = lastLockedAyahRef.current;
    if (!lastLocked || lastLocked.surah !== s) return;
    const moved = Math.abs(a - lastLocked.ayah);
    // FIX (2026-12-02, proven live): the restart used to fire on
    // `moved >= 2 AND (holding OR no lock for 3 s)` — but a tracker
    // that is merely BEHIND (inference lagging real time; lastLagMs
    // reached 61 s on the VM) emits no lock for minutes, and the
    // reader auto-scrolls with the recitation, so the topmost ayah
    // runs ahead of the last locked ayah on EVERY normal take. The
    // old arm restarted a plain Fatihah take twice and the restarts
    // dropped 6 words (23/29). The hold is the only genuine
    // distress signal: restart only when the tracker is holding AND
    // the hold has persisted ~3 s (a brief re-acquisition after a
    // stumble still does not restart the take).
    if (moved >= 2 && holdingMsEarly >= 3000) {
      void restartTake('moved');
    }
  }, [restartTake, micStartAyah]);

  // C3 (v1.7): the inner take start. The public startMic wrapper
  // below owns the in-flight guard — a double-tap cannot start two
  // takes — and clears the flag in a finally, so every early return
  // inside this long body is covered.
  const startMicInner = useCallback(async (startToken: object, explicitStart?: { surah: number; ayah: number }) => {
    // Listen and the mic exclude each other: stop the audio first.
    // A PAUSED player is not sounding, so stop it and proceed: the
    // Play button is the reader's only in-place way to silence
    // Listen, and it pauses rather than stops — so after a pause
    // playState sat at 'paused' forever and this guard then blocked
    // the mic until a refresh (reported 2026-11-27; reproduced live:
    // Play → pause → mic showed "Stop the audio playback first"
    // with nothing sounding). A PLAYING or LOADING player still
    // blocks, exactly as before — the mic and the player never run
    // together.
    if (playStateRef.current === 'paused') {
      // stopPlaybackRef (assigned every render below): the direct
      // `stopPlayback` binding is declared after startMic, so it
      // cannot go in this callback's dep array (TDZ at render).
      stopPlaybackRef.current();
    } else if (playStateRef.current !== 'idle') {
      setMicToast(t('reader.stopPlaybackFirst'));
      micTimerRef.current = window.setTimeout(() => setMicToast(null), 4000);
      return;
    }
    // C2 (v1.7): clear any trailing setMic('idle') timer from the
    // previous take — it must never fire into this take.
    if (micTimerRef.current !== null) {
      window.clearTimeout(micTimerRef.current);
      micTimerRef.current = null;
    }
    // v1.8 (item 1): NO denied pre-check. Every tap attempts capture,
    // so Android shows its system permission dialog when permission
    // is not granted, records at once when it is, and Settings copy
    // appears only after a genuine denial in this tap. (v1.7's
    // persisted flag short-circuited every later tap forever.)
    // C3 (v1.7): flip to 'loading' synchronously in the tap, before
    // any await, so a second tap sees the take already starting.
    setMic('loading');
    // One mic only: the web Tilawa mic. The load controller exists
    // from the tap itself so Cancel/Back can cancel the model load
    // even while the passage below is still being built;
    // `startCancelled` is re-checked after every await in this
    // start path.
    const webLoadAbort = new AbortController();
    let activeLoadAbort: AbortController | null = webLoadAbort;
    loadAbortRef.current = webLoadAbort;
    const startCancelled = () => Boolean(activeLoadAbort?.signal.aborted);
    const exitCancelledStart = () => {
      prepared?.release();
      // Only this take may idle the UI: a Cancel-button exit already
      // idled it (and released the guard), and a newer take may
      // already own the state by the time this parked start resumes.
      if (isStartingMicRef.current === startToken && micStateRef.current === 'loading') {
        setMic('idle');
        setMicToast(null);
      }
    };
    // MIC PREPARE — H5 (2026-11-27): prepare SYNCHRONOUSLY in this tap,
    // BEFORE any await. `prepareMicrophoneStandalone()` needs only the
    // web module (warmed at mount — no model download), so the
    // AudioContext is created + resumed and getUserMedia starts while
    // the gesture is fresh, even on a cold first tap while the model
    // is still loading. The old order awaited ensureEngine()
    // first, so a cold tap prepared outside the gesture and the
    // context could stay suspended with zero frames reaching the
    // model. Only when the module itself is not warm yet do we fall
    // back to engine-first (the retry tap then runs with the engine
    // ready). A prepared capture whose engine then fails to load is
    // released below.
    let prepared: PreparedMicCapture | null = null;
    try {
      prepared = prepareMicrophoneStandalone();
    } catch {
      prepared = null;
    }
    if (!prepared) {
      // COLD-TAP HOLE (Phase 1, mic upgrade): the web module was not
      // warm yet, so the sync prepare above threw — the take used to
      // fall back to preparing after the engine load, outside the
      // gesture. Warm JUST the web module now (the small JS chunk,
      // never the model) and prepare again immediately, still inside
      // this tap while transient activation is alive. The H5 rule
      // stands: the model load is never awaited before the prepare.
      await warmWebModule();
      try {
        prepared = prepareMicrophoneStandalone();
      } catch {
        prepared = null;
      }
      if (startCancelled()) {
        exitCancelledStart();
        return;
      }
    }
    // The engine must be ready before the session can start (not
    // before the mic is prepared — see above). "Ready" also means
    // serving the tier chosen in Settings right now (a switch in
    // the reader's Settings overlay applies to this take; a
    // downgraded lite engine for a chosen Full keeps serving).
    const tierChoice = readEngineTierChoice();
    const loaded = engineRef.current;
    const tierReady =
      loaded !== null &&
      (loaded.effectiveTier === tierChoice ||
        (tierChoice === 'full' && loaded.downgraded));
    if (engineStateRef.current !== 'ready' || !tierReady) {
      setMic('loading');
      // Lite is bundled (no download to warn about); only a chosen
      // full model carries the one-time 68 MB download label.
      setMicToast(
        tierChoice === 'full'
          ? t('reader.loadingModelFull').replace('{tier}', tierLabel('full'))
          : t('reader.loadingModel'),
      );
      // B-9 (v1.7): the load is cancellable — the Cancel button in
      // the mic toast aborts this controller; ensureEngine drops
      // the shared promise on abort and returns null with no error
      // toast.
      // Joining an in-flight idle warm: adopt its controller so
      // Cancel/Back abort the actual load, not a dummy signal.
      const loadAbort =
        enginePromiseRef.current && idleWarmAbortRef.current
          ? idleWarmAbortRef.current
          : webLoadAbort;
      activeLoadAbort = loadAbort;
      loadAbortRef.current = loadAbort;
      const eng = await ensureEngine(loadAbort.signal);
      if (loadAbortRef.current === loadAbort) loadAbortRef.current = null;
      // Post-await abort check (the coach's rule): cancelling while
      // JOINING a shared load another screen started does not stop
      // that load, so it can still resolve with a ready engine —
      // this take must not then start recording anyway.
      if (loadAbort.signal.aborted || startCancelled()) {
        exitCancelledStart();
        return;
      }
      if (!eng) {
        prepared?.release();
        setMic('idle');
        if (loadCancelledRef.current) {
          // The user cancelled the download — back to idle quietly.
          setMicToast(null);
          return;
        }
        if (engineStateRef.current === 'unsupported') {
          setMicToast(micProblemMessage('unsupported'));
        } else {
          // Phase 4: one wording for the load failure, shared with
          // the coach (micLoadError()) — stage + real error in parens.
          const detail = engineLoadErrorRef.current;
          setMicToast(
            detail ? `${micLoadError()} (${detail})` : micLoadError(),
          );
        }
        return;
      }
    }
    const engine = engineRef.current;
    if (!engine) {
      prepared?.release();
      setMic('idle');
      setMicToast(micLoadError());
      return;
    }
    if (!prepared) {
      // Fallback path (web module was not warm at tap time): prepare
      // after the engine load, as before. May land outside the
      // gesture on a cold tap — the warm-up above makes this rare.
      try {
        prepared = engine.prepareMicrophone();
      } catch (err) {
        setMic('idle');
        micToastFor(err);
        return;
      }
    }
    setMic('loading');
    // Mic round 2, Job 1: stop calling the session-construction wait
    // "Waiting for microphone permission…" — permission was already
    // granted when the mic was prepared in the tap. The wait from
    // here is the synchronous startSession construction (fast when
    // warmed, ~6 s on a cold engine); the toast says so, and a paint
    // yield runs before the call so it actually shows.
    setMicToast(t('reader.preparingEngine'));
    // A previous take that never reached stop() is still live: abort
    // it first, so two live captures never overlap. The new session
    // only starts once the old one is fully stopped. Its live panel
    // ends with it.
    clearLiveMonitor();
    setMicPaused(false);
    try {
      if (sessionRef.current) {
        await sessionRef.current.abort();
        sessionRef.current = null;
      }
    } catch {
      /* already gone */
    }
    if (startCancelled()) {
      exitCancelledStart();
      return;
    }
    // C1/D-10 (v1.7): stamp this take's generation and save id now
    // — everything from here belongs to this take, and a stale
    // start finishing late must not touch a newer take.
    const generation = takeGuardRef.current.next();
    if (startCancelled()) {
      exitCancelledStart();
      return;
    }
    readerSessionIdRef.current = newCoachSessionId();
    setMicDeviceLost(false);
    setSilentInput(false);
    // Reference text: the passage the reader is on — the visible
    // surah in a continuous mode, else the current page's ayahs
    // (first surah on the page — a session covers one surah).
    // Mic round 2, Job 2 (114:1 fix): `activeExpected` is memoised
    // from visibleText state and can name the WRONG surah when the
    // topmost ayah is the second surah on a two-surah page, so the
    // passage is re-based below on the LIVE topmost ayah's surah
    // before the session is declared.
    let expected = activeExpected;
    if (!expected) {
      prepared?.release();
      setMic('idle');
      setMicToast(t('reader.nothingToRecite'));
      return;
    }
    micWordsRef.current = new Map();
    micTailRef.current=[];
    micLevelsRef.current=[];
    micWarnStartRef.current=micVoiceAtRef.current=micWarnAtRef.current=0;
    setMicWarningText('');
    // The ayah he is actually on (micStartAyah: visible jump target,
    // then the max-scroll tail surah, then the live topmost ayah;
    // Book mode: the page's first ayah, i.e. the passage head). The
    // adapter floors the start anchor at the ayah BEFORE this one, so
    // a lock onto the passage head can never become the anchor (H1).
    // An explicit start ayah (mic entry points only — screen taps
    // never start the mic, v1.36) wins over the topmost/jump-target
    // inference, in both continuous and one-page modes.
    const startAyah = explicitStart ?? micStartAyah(true) ?? { surah: expected.surah, ayah: expected.fromAyah };
    lastMicStartRef.current = startAyah;
    // MID-PAGE FIX (2026-12-01): declare the session passage from the
    // floor ayah — the ayah before the start ayah — not the page head.
    // Tilawa is a sequential tracker: on a mid-page start it spent
    // acquisition emitting positions for wrong (earlier) passages, and
    // those off-passage spans were dropped, so the take never locked
    // and scored `unclear`. Starting the declared passage at the floor
    // ayah makes the tracker expect the words he is actually reciting.
    // From the top the truncated passage IS the full passage (no
    // change). Mic round 2, Job 2 (114:1 fix): when the start ayah
    // (micStartAyah) belongs to a different surah than
    // `activeExpected` — the second surah on a two-surah page — the
    // passage is rebuilt from THAT surah (page 604: a tap on 114:1
    // used to declare 113:1–5 and 114:1 could never be scored); only
    // when the page has no verses of that surah does the take keep
    // the memoised passage.
    // `activeExpected` itself is untouched — Listen also uses it.
    if (startAyah.surah !== expected.surah) {
      const rebased = expectedForSurah(startAyah.surah);
      if (rebased) {
        console.log('[reader-mic] passage-rebased:', JSON.stringify({
          from: expected.surah,
          to: rebased.surah,
          fromAyah: rebased.fromAyah,
          toAyah: rebased.toAyah,
        }));
        expected = rebased;
      }
    }
    {
      // v1.37: extend
      // beyond the page end toward the surah end: loaded
      // pages first, then the next two pages fetched under a short
      // budget (the tap buffer covers the opening audio; a slow /
      // offline fetch falls back to what is loaded, never blocks
      // the take). Word-capped below.
      const fromLoaded = expectedForSurah(startAyah.surah);
      if (fromLoaded && fromLoaded.ayahs.length > expected.ayahs.length) expected = fromLoaded;
      try {
        const basePage = visibleTextRef.current?.page ?? pageRef.current;
        const fetched = await Promise.race([
          Promise.all([basePage - 1, basePage + 1, basePage + 2]
            .filter((n) => n >= 1 && n <= totalPages)
            .map((n) => fetchPage(n).catch(() => null))),
          new Promise<null[]>((resolve) => setTimeout(() => resolve([]), 240)),
        ]);
        const lists = fetched.filter(Boolean).map((d) => d!.verses);
        if (lists.length) {
          const ext = extendedExpected(startAyah.surah, [
            ...textPages.map((pg) => pg.verses),
            ...Object.values(pagesRef.current).map((pg) => pg.verses),
            data.verses,
            ...lists,
          ]);
          if (ext && ext.ayahs.length >= expected.ayahs.length && ext.ayahs.some(a=>a.ayah===startAyah.ayah)) expected = ext;
        }
      } catch { /* loaded passage stands */ }
    }
    if (startCancelled()) {
      exitCancelledStart();
      return;
    }
    let startPos = expected.ayahs.findIndex(
      (a) => a.surah === startAyah.surah && a.ayah === startAyah.ayah,
    );
    if (startPos < 0) {
      // v1.35: no silent whole-passage fallback. Rebuild around
      // the actual start ayah; if it truly is not loaded, say so
      // and do not start a take scored from the wrong place.
      const rebuilt = expectedForSurah(startAyah.surah);
      const pos = rebuilt?.ayahs.findIndex(
        (a) => a.surah === startAyah.surah && a.ayah === startAyah.ayah,
      ) ?? -1;
      if (!rebuilt || pos < 0) {
        console.log('[reader-mic] start-not-in-passage:', JSON.stringify(startAyah));
        prepared?.release();
        setMic('idle');
        setMicToast(t('reader.nothingToRecite'));
        return;
      }
      expected = rebuilt;
      startPos = pos;
    }
    // The page history may contain remote jumps within one surah.
    // Do not treat an unread gap as a sequence of omitted words.
    const slicedAyahs = ensureEntryContext(contiguousPassage(expected.ayahs,startPos), expected.ayahs, startAyah);
    const sessionAyahs = capSessionAyahs(slicedAyahs);
    const sessionFromAyah = sessionAyahs[0].ayah;
    // TOKEN lists for this take's ayahs (see sessionExpectedTokensRef):
    // the engine speaks REF, the spans are TOKEN-numbered.
    sessionExpectedTokensRef.current = new Map(
      sessionAyahs.map((a) => [`${a.surah}:${a.ayah}`, splitWords(a.text)]),
    );
    micLevelRef.current = 0;
    micSessionMetaRef.current = {
      surah: expected.surah,
      fromAyah: sessionFromAyah,
      toAyah: sessionAyahs[sessionAyahs.length - 1].ayah,
    };
    currentSegmentSurahRef.current = expected.surah;
    segmentPassageEndRef.current = {
      surah: expected.surah,
      ayah: sessionAyahs[sessionAyahs.length - 1].ayah,
    };
    rolloverFailedEndRef.current = null;
    console.log('[reader-mic] passage-declared:', JSON.stringify({
      surah: expected.surah,
      fromAyah: sessionFromAyah,
      toAyah: sessionAyahs[sessionAyahs.length - 1].ayah,
      startAyah,
    }));
    setSpokenText('');
    setInterimText('');
    discardLiveBatch();
    setHighlightedWords(new Set());
    setMistakeMap(new Map());
    mistakeSoundKeysRef.current.clear();
    setMistakeTooltip(null);
    // Phase 6: a take that starts with the text hidden is a
    // memorisation test. Re-hide anything peeked in an earlier take
    // so the test is fair, clear the old score, and start a fresh
    // peek log.
    testTakeRef.current = hideVersesRef.current;
    peekMapRef.current.clear();
    setTestScore(null);
    if (testTakeRef.current) setRevealed(new Set());
    // startSession() builds the tracker/checker synchronously (~6 s of
    // JIT on the first session of the page): a throw here used to
    // reject unhandled, stick the mic state, and leak the prepared
    // capture (mic stream left live) — the exact crash the coach was
    // guarded against on 2026-12-01. Guard it the same way (Phase 1).
    // Mic round 2, Job 1: a paint yield first, so the "Preparing
    // recognition engine…" toast above actually paints before the
    // main thread blocks. Job 0: log which warm-up path this take used.
    console.log('[reader-mic] take-start:', JSON.stringify({ warmup: engineWarmupState() }));
    if (startCancelled()) {
      exitCancelledStart();
      return;
    }
    preparedCaptureRef.current = prepared;
    setMicToast(t('reader.preparingEngine'));
    await new Promise((r) => setTimeout(r, 0));
    if (startCancelled()) {
      preparedCaptureRef.current = null;
      exitCancelledStart();
      return;
    }
    // prepared + engine are non-null by the guards above; this
    // check only restores that narrowing for the session code below.
    if (!prepared || !engine) return;
    let session: RecitationSession;
    try {
      session = engine.startSession(buildReaderSessionOpts(sessionAyahs, startAyah, expected));
    } catch (err) {
      // listen() was never called, so this take still owns the capture
      // — release it rather than leaking a live mic stream.
      prepared.release();
      preparedCaptureRef.current = null;
      testTakeRef.current = false;
      micSessionMetaRef.current = null;
      console.error('[ReaderScreen] startSession failed', err);
      setMic('idle');
      setMicToast(micStartError());
      return;
    }
    sessionRef.current = session;
    try {
      // Cancelled/Back while the session was being created: end this
      // start here — never fall through to a capture start.
      if (startCancelled() || !takeGuardRef.current.isCurrent(generation)) {
        // listen() never took ownership of the capture: release it.
        prepared.release();
        preparedCaptureRef.current = null;
        sessionRef.current = null;
        try { await session.abort(); } catch { /* already gone */ }
        session.dispose();
        return;
      }
      // listen() takes ownership of `prepared` — on failure it
      // releases the capture itself, so do NOT release it here.
      prepared = await startMicWithOneRetry(
        (capture) => session.startMic(capture),
        prepared,
        () => engine.prepareMicrophone(),
      );
      preparedCaptureRef.current = prepared;
    } catch (err) {
      // Mic round 2, capture job: listen() released the capture
      // itself on failure, so the ref must be cleared too — otherwise
      // a later stop/unmount path would act on a released capture.
      preparedCaptureRef.current = null;
      sessionRef.current = null;
      session.dispose();
      setMic('idle');
      micToastFor(err);
      return;
    }
    // C1 (v1.7): a start that finishes after the take moved on
    // (new take, unmount, Back) must not go live — end it.
    if (!takeGuardRef.current.isCurrent(generation)) {
      preparedCaptureRef.current = null;
      sessionRef.current = null;
      try {
        await session.abort();
      } catch {
        /* already gone */
      }
      session.dispose();
      return;
    }
    // A new take starts fresh: the last take's replay belongs to
    // that take, not this one.
    setTakeAudio(null);
    setTakeAudioNote(null);
    setLastTakeResult(null);
    setLastTakePage(null);
    setReplayDismissed(false);
    setMicPaused(false);
    vadRef.current = new AdaptiveVad();
    voiceDetectedRef.current = false;
    floorDbRef.current = -60;
    // The mic opened: clear any legacy v1.7 denied flag/label for
    // good (module load already does; belt-and-braces on success).
    clearLegacyMicFlags();
    setMic('recording');
    setMicToast(t('reader.listeningRecite'));
    setHasRecited(true);
    // Mic round 2, Job 2: watch for the reciter moving around the
    // page while recording (see checkReanchor — ordinary scrolling
    // never restarts the take on its own).
    lastLockedAyahRef.current = null;
    lastLockedWallRef.current = Date.now();
    trackerHoldingRef.current = false;
    holdSinceWallRef.current = 0;
    lastRestartWallRef.current = 0;
    if (reanchorIntervalRef.current !== null) window.clearInterval(reanchorIntervalRef.current);
    reanchorIntervalRef.current = window.setInterval(checkReanchor, 1000);
    // The banner starts collapsed on every take, and the collapsed
    // pill's elapsed timer starts with it (mirrors the coach's
    // timerRef — paused time never counts).
    setMicExpanded(false);
    micStartRef.current = Date.now();
    micPauseStartRef.current = 0;
    setMicElapsedSecs(0);
    if (micElapsedTimerRef.current !== null) window.clearInterval(micElapsedTimerRef.current);
    micElapsedTimerRef.current = window.setInterval(() => {
      const pausedFor = micPauseStartRef.current > 0 ? Date.now() - micPauseStartRef.current : 0;
      setMicElapsedSecs(Math.max(0, Math.floor((Date.now() - micStartRef.current - pausedFor) / 1000)));
    }, 500);
    // Live level + waveform (Phase 2): an AnalyserNode on a COPY of
    // the same stream Tilawa is listening to — the recognition stream
    // is untouched. Best effort: if the monitor cannot be built, the
    // take still works, just without the live panel.
    try {
      const stream = await prepared.stream;
      if (!stream) throw new Error('no web stream');
      // C12 (v1.7): a monitor built for a take that already moved on
      // is destroyed at once, not left running behind the new take.
      if (!takeGuardRef.current.isCurrent(generation)) {
        const staleLive = new MicMonitor(stream, prepared.context);
        staleLive.destroy();
        try {
          await session.abort();
        } catch {
          /* already gone */
        }
        session.dispose();
        return;
      }
      liveStreamRef.current = stream;
      // C9 (v1.7): a headset pulled mid-take ends its track — flag
      // it so the take can be stopped and retried on the built-in mic.
      for (const track of stream.getAudioTracks()) {
        track.onended = () => {
          if (takeGuardRef.current.isCurrent(generation)) setMicDeviceLost(true);
        };
      }
      const live = new MicMonitor(stream, prepared.context);
      monitorRef.current = live;
      setMonitor(live);
    } catch {
      monitorRef.current = null;
      setMonitor(null);
    }
    // C9 (v1.7): re-check silence every 2 s during the take — the
    // adapter's audio-health flag turns the live "no audio" warning
    // on, and a dead track flags the device as lost.
    if (silenceIntervalRef.current !== null) window.clearInterval(silenceIntervalRef.current);
    silenceIntervalRef.current = window.setInterval(() => {
      if (!takeGuardRef.current.isCurrent(generation)) return;
      const health = sessionRef.current?.getAudioHealth();
      setSilentInput(Boolean(health?.silentInput));
      const stream = liveStreamRef.current;
      if (stream && stream.getAudioTracks().length > 0 && stream.getAudioTracks().every((t) => t.readyState === 'ended')) {
        setMicDeviceLost(true);
      }
    }, 2000);
    // Silence hint (Phase 3): same 16 kHz PCM Tilawa hears, via the
    // worklet tap — no second capture, and a VAD failure can never
    // break this take (the hint just hides itself).
    sileroAttachRef.current(prepared);
    // Session Start & Stop feedback (Settings → Session Start & Stop):
    // a sound + a short vibration when the take starts, if enabled.
    playSessionFeedback();
    // Capture-health watchdog: if no audio frames reach the engine
    // within a few seconds, the capture is dead (e.g. a suspended
    // AudioContext from an out-of-gesture prepare on first use) —
    // stop and ask for a retry tap instead of listening to silence.
    // A paused take delivers no frames by design — never flag it dead.
    micWatchdogRef.current = window.setTimeout(() => {
      if (micStateRef.current !== 'recording') return;
      if (sessionRef.current?.paused) return;
      if (micLevelRef.current === 0) {
        void stopMic('dead');
      }
    }, 4000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureEngine, setMic, stopMic, activeExpected, displayKeyForRef, buildReaderSessionOpts, checkReanchor, expectedForSurah, micStartAyah, fetchPage, textPages, data, totalPages]);

  // C3 (v1.7): the public start — one start per take. The guard is
  // set synchronously in the tap and cleared in a finally, so a
  // double-tap (or a tap during the cold engine load) cannot start
  // two takes, and every early return inside startMicInner is covered.
  const startMic = useCallback(async (explicitStart?: { surah: number; ayah: number }) => {
    if (isStartingMicRef.current) return;
    const startToken = {};
    isStartingMicRef.current = startToken;
    try {
      // Called synchronously from the tap handler: startMicInner
      // prepares the mic synchronously before its first await.
      await startMicInner(startToken, explicitStart);
    } finally {
      // Identity check: a Cancel may have released this guard and a
      // newer take may own it by now — never clear theirs.
      if (isStartingMicRef.current === startToken) isStartingMicRef.current = null;
    }
  }, [startMicInner]);

  const toggleMic = useCallback(() => {
    if (micStateRef.current === 'recording') {
      void stopMic('user');
      return;
    }
    if (micStateRef.current === 'loading' || micStateRef.current === 'processing') return;
    // A jump-surah the user has scrolled away from in a continuous
    // list is stale intent: clear it so the live topmost ayah wins
    // (Workstream C). One-page keeps it — the whole page is visible.
    const mainEl = containerRef.current;
    const jump = jumpSurahRef.current;
    if (mainEl && jump && isContinuous) {
      const el = mainEl.querySelector(`[data-verse-key^="${jump.id}:"]`);
      const mainRect = mainEl.getBoundingClientRect();
      const r = el?.getBoundingClientRect();
      const still = r ? jumpTargetStillIntent({
        continuous: true,
        visible: r.bottom > mainRect.top && r.top < mainRect.bottom,
        targetTop: r.top,
        viewportTop: mainRect.top,
        viewportHeight: mainRect.bottom - mainRect.top,
      }) : false;
      if (!still) setJumpSurah(null);
    }
    V150.start(containerRef.current,startMic,jumpSurahRef.current,lastRestoreRef.current);
  }, [startMic,stopMic,t,isContinuous,setJumpSurah]);

  // C4/C10 (v1.7): Back during a live take stops the take first —
  // the mic back handler runs before the reader's layer unwind in
  // CapacitorBackHandler, so Back never leaves a live mic with no
  // UI and never exits the app with a live mic. Back during
  // 'processing' cancels the re-analysis and keeps the user on the
  // reader; Back during 'loading' cancels the model download.
  const micBackOwnerRef = useRef({});
  // v1.8 (item 6) stuck-state watchdog: the state the previous
  // Back press already acted on. A second press in the SAME state
  // means the first action never landed (wedged stop/load) — force
  // the mic back to idle instead of consuming every Back forever.
  const micBackWatchRef = useRef<string | null>(null);
  useEffect(() => {
    const owner = micBackOwnerRef.current;
    setMicBackHandler(owner, () => {
      const state = micStateRef.current;
      if (state !== 'recording' && state !== 'processing' && state !== 'loading') {
        micBackWatchRef.current = null;
        return false;
      }
      if (micBackWatchRef.current === state) {
        // Watchdog: force-reset and stay; the next Back is normal.
        micBackWatchRef.current = null;
        takeGuardRef.current.invalidate();
        loadAbortRef.current?.abort();
        stopAbortRef.current?.abort();
        const session = sessionRef.current;
        sessionRef.current = null;
        if (session) {
          void session.abort().catch(() => undefined);
          session.dispose();
        } else {
          preparedCaptureRef.current?.release();
        }
        isStartingMicRef.current = null;
        preparedCaptureRef.current = null;
        setMicToast(null);
        setMic('idle');
        return true;
      }
      // Return true ONLY when an action was actually taken: a
      // 'loading' take with no load to abort (engine ready, session
      // preparing) or a 'processing' take with no re-analysis to
      // cancel must not swallow the press.
      if (state === 'recording') {
        micBackWatchRef.current = state;
        void stopMic('user');
        return true;
      }
      if (state === 'processing' && stopAbortRef.current) {
        micBackWatchRef.current = state;
        stopAbortRef.current.abort();
        return true;
      }
      if (state === 'loading' && loadAbortRef.current) {
        micBackWatchRef.current = state;
        loadAbortRef.current.abort();
        return true;
      }
      return false;
    });
    return () => setMicBackHandler(owner, null);
  }, [stopMic, setMic]);

  /** Pause the live take (Phase 2): same take, same place — resume
   * continues it. The mic button still stops the take, paused or not. */
  const pauseTake = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || micStateRef.current !== 'recording' || micPaused) return;
    micPauseStartRef.current = Date.now();
    setMicPaused(true);
    await session.pause();
  }, [micPaused]);

  /** Resume a paused take. */
  const resumeTake = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || micStateRef.current !== 'recording' || !micPaused) return;
    if (micPauseStartRef.current > 0) {
      micStartRef.current += Date.now() - micPauseStartRef.current;
      micPauseStartRef.current = 0;
    }
    await session.resume();
    micWarnStartRef.current=0;
    micLevelsRef.current.length=0;
    setMicWarningText('');
    setMicPaused(false);
  }, [micPaused]);

  /**
   * Retry the take (Phase 2): abandon the live take, then start a
   * fresh one on the same page without leaving the screen. The abort
   * runs FIRST — preparing a second capture while the old take is
   * still live risks an in-use failure on mobile.
   */
  const retryMic = useCallback(async () => {
    if (micStateRef.current !== 'recording') return;
    const session = sessionRef.current;
    if (session) {
      clearLiveMonitor();
      setMicPaused(false);
      try {
        await session.abort();
      } catch {
        /* already gone */
      }
      sessionRef.current = null;
    }
    // Same start ayah as the abandoned take (Workstream C).
    void startMic(lastMicStartRef.current ?? undefined);
  }, [startMic, clearLiveMonitor]);

  /* ---------------- Phase 7 — Listen (audio playback) -------------
     Reuses the Mushaf Listen infrastructure (MushafReader.tsx): the
     same-origin proxy `/api/quran/verses/by_page/{n}?…&audio={reciter}`
     returns each verse's `audio.url` plus `audio.segments` — the
     per-word [index, position, startMs, endMs] timings inside the
     reciter's own audio. The reciter is the one picked in Settings →
     Reciters (default Mishary Alafasy, id 7 — the old reader's
     default, and the same voice as the spec's AlQuran Cloud
     `ar.alafasy` example). AlQuran Cloud's ayah audio carries
     NO word timings, so it cannot drive the word-by-word highlight;
     the Quran.com segments are the only source that can — which is
     why this reuses Listen instead of building a second audio system.
     The sounding word lights up green through the same highlight
     set Phase 3 uses (the union below): the segment's 1-based
     position maps straight onto the engine key `surah:ayah:word` —
     pause-mark words are their own segments (see MushafPageFrame),
     so the mapping holds across them. Scope is the first surah on
     the page (same as a mic take); a page turn stops playback, as
     it ends a take. The mic and playback exclude each other: you
     cannot recite-check while audio plays, or play while reciting. */
  const [playState, setPlayState] = useState<PlayState>('idle');
  const [playingWordKey, setPlayingWordKey] = useState<string | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);
  /** WORD PLAY TIP (2026-11-27): one-time, dismissible — the only
   *  affordance for the new word feature. It names ONLY the
   *  press-and-hold word gesture; tap-to-play stays undiscoverable
   *  by design (Mehran: "leave it hidden"). Shown once ever — the
   *  flag is set on first show — and the Got it button dismisses it
   *  for the session. */
  const [showWordTip, setShowWordTip] = useState(false);
  /* v1.12 immersive jump fix (same phone report as MushafReader):
     entering immersive unmounted header/strip/footer, so <main>
     grew upward by the whole top-chrome height and the page
     attached to the very top under the status bar; exiting jumped
     back down. <main> now keeps the safe-area top inset as padding
     in immersive (render below), and this layout effect shifts
     scrollTop by exactly the top offset change on any enter/exit
     path (button, tap, Escape, system Back), before paint, so the
     ayah in view stays put. At scrollTop 0 the top is the anchor
     both ways. Footer/banner growth only reveals more below. */
  const topChromeRef = useRef(0);
  const immersivePadRef = useRef(0);
  const prevImmersiveRef = useRef(false);
  useLayoutEffect(() => {
    const main = containerRef.current;
    if (!main) return;
    if (!immersive) {
      topChromeRef.current = main.getBoundingClientRect().top;
    } else {
      immersivePadRef.current = parseFloat(getComputedStyle(main).paddingTop) || 0;
    }
    if (prevImmersiveRef.current === immersive) return;
    prevImmersiveRef.current = immersive;
    if (main.scrollTop <= 0) return;
    const delta = immersive
      ? immersivePadRef.current - topChromeRef.current
      : topChromeRef.current - immersivePadRef.current;
    main.scrollTop = Math.max(0, main.scrollTop + delta);
  }, [immersive, isContinuous, showWordTip]);
  const playStateRef = useRef<PlayState>('idle');
  const playingWordKeyRef = useRef<string | null>(null);
  const playAudioRef = useRef<HTMLAudioElement | null>(null);
  const playQueueRef = useRef<PlayItem[]>([]);
  const playCurrentRef = useRef<PlayItem | null>(null);
  /** WORD PLAY (2026-11-27): while set, the sounding clip is a
   *  single word — `endMs` is the word's segment end inside its
   *  ayah MP3; the highlight loop stops playback there instead of
   *  letting the clip (and the queue) run on into the rest of the
   *  ayah. Cleared by any stop, any ayah playback, and any queue
   *  advance, so it can never stop a later ayah's clip. */
  const wordStopRef = useRef<{ endMs: number } | null>(null);
  /** LINE TAP (v1.17): seek into the first queued ayah at the tapped
   *  line's first word. Consumed by playNext for that ayah only;
   *  cleared by any stop/new run so it can never seek a later clip. */
  const playSeekRef = useRef<{ run: number; verseKey: string; startMs: number } | null>(null);
  /** Generation counter: a newer start/stop invalidates in-flight
   *  fetches and play() promises, so a stale one cannot restart
   *  audio after the user stopped it. */
  const playRunRef = useRef(0);
  /** v1.36 continuation: surah of the clip most recently started,
   *  so an emptied queue can roll into the next surah instead of
   *  stopping at the page/surah boundary. */
  const playLastSurahRef = useRef<number | null>(null);
  const playExtendRef = useRef<((surah: number) => Promise<PlayItem[]>) | null>(null);
  /** v1.36: whole-surah queue cache per surah+reciter — every tap
   *  used to refetch the entire surah (286 ayahs for Al-Baqarah). */
  const playItemsCacheRef = useRef(new Map<string, PlayItem[]>());
  const playErrorTimerRef = useRef<number | null>(null);

  const setPlay = useCallback((s: PlayState) => {
    playStateRef.current = s;
    setPlayState(s);
  }, []);

  const showPlayError = useCallback((msg: string) => {
    setPlayError(msg);
    if (playErrorTimerRef.current !== null) window.clearTimeout(playErrorTimerRef.current);
    playErrorTimerRef.current = window.setTimeout(() => setPlayError(null), 5000);
  }, []);

  const stopPlayback = useCallback(() => {
    playRunRef.current += 1;
    playLastSurahRef.current = null;
    playQueueRef.current = [];
    playCurrentRef.current = null;
    wordStopRef.current = null;
    playSeekRef.current = null;
    const a = playAudioRef.current;
    if (a) {
      a.pause();
      a.removeAttribute('src');
      a.load();
    }
    playingWordKeyRef.current = null;
    setPlayingWordKey(null);
    // A stale lit key must never be the follow-the-word scroll
    // target: a long-press that fired on a stationary pause at a
    // drag start leaves the old word lit, and the follow effect
    // would centre it — pulling the view back up mid-drag.
    latestLitKeyRef.current = null;
    setPlay('idle');
  }, [setPlay]);

  const playNextRef = useRef<() => void>(() => {});
  const playNext = useCallback(() => {
    const run = playRunRef.current;
    wordStopRef.current = null;
    const audio = playAudioRef.current;
    if (!audio) return;
    const item = playQueueRef.current.shift();
    if (!item) {
      // v1.36: queue exhausted at a surah boundary — roll into the
      // next surah (its first ayah's audio carries the Bismillah
      // for reciters who include it; surah 9 has none) instead of
      // stopping. A stop/pause/new tap during the fetch wins via
      // the run counter; failure ends playback honestly.
      const last = playLastSurahRef.current;
      const extend = playExtendRef.current;
      if (last !== null && last < 114 && extend && playStateRef.current !== 'paused') {
        setPlay('loading');
        void extend(last + 1)
          .then((items) => {
            if (playRunRef.current !== run) return;
            if (items.length === 0) { stopPlayback(); return; }
            playQueueRef.current = items;
            playNextRef.current();
          })
          .catch(() => {
            if (playRunRef.current === run) stopPlayback();
          });
        return;
      }
      stopPlayback();
      return;
    }
    playLastSurahRef.current = item.surah;
    playCurrentRef.current = item;
    try{ if('mediaSession' in navigator){ navigator.mediaSession.metadata=new MediaMetadata({title:'Quran',artist:'I Love Islam'}); navigator.mediaSession.setActionHandler('play',()=>{void playAudioRef.current?.play().then(()=>setPlay('playing')).catch(()=>{});}); navigator.mediaSession.setActionHandler('pause',()=>{playAudioRef.current?.pause(); setPlay('paused');}); navigator.mediaSession.setActionHandler('stop',()=>stopPlayback()); navigator.mediaSession.setActionHandler('nexttrack',()=>playNextRef.current()); navigator.mediaSession.setActionHandler('seekforward',()=>{const a=playAudioRef.current; if(a)a.currentTime+=10;}); navigator.mediaSession.setActionHandler('seekbackward',()=>{const a=playAudioRef.current; if(a)a.currentTime=Math.max(0,a.currentTime-10);}); } }catch{}
    playingWordKeyRef.current = null;
    setPlayingWordKey(null);
    audio.src = item.url.startsWith('/offline-audio/7/') ? item.url : `${AUDIO_BASE}${item.url}`;
    // Listen play speed (Settings → Listening): the picked speed,
    // applied to every clip as it loads.
    try {
      audio.playbackRate = playSpeedRef.current;
    } catch {
      /* playbackRate unsupported — the clip still plays at 1x */
    }
    // One play attempt for this clip. Two rejections are NOT "unplayable":
    // AbortError means the play was cut short by a pause (the user paused
    // while this clip was still loading) or by a superseding skip — never
    // skip on it, or the pause silently un-pauses itself and the next
    // "resume" tap pauses again instead. NotSupportedError can mean the
    // element still holds the PREVIOUS clip's error while the new src
    // loads: retry once shortly; if that fails too, the error event owns
    // the skip, so the retry must not skip on its own (or one bad clip
    // would be skipped twice).
    const attemptPlay = (isRetry: boolean) => {
      audio
        .play()
        .then(() => {
          if (playRunRef.current === run) setPlay('playing');
        })
        .catch((err: unknown) => {
          if (playRunRef.current !== run) return;
          const name = (err as { name?: string })?.name;
          if (name === 'AbortError') return;
          if (name === 'NotAllowedError') {
            // Autoplay blocked (the fetch outlasted the tap's
            // activation): stop and ask for another tap instead of
            // silently skipping through the whole queue.
            stopPlayback();
            showPlayError(t('reader.audioBlockedPlay'));
            return;
          }
          if (name === 'NotSupportedError' && !isRetry) {
            window.setTimeout(() => {
              if (playRunRef.current === run && playStateRef.current !== 'paused') attemptPlay(true);
            }, 700);
            return;
          }
          if (isRetry) return; // the error event owns the skip from here
          // Unplayable clip — skip to the next ayah, never stall.
          playNextRef.current();
        });
    };
    // LINE TAP seek (v1.17): play only once the seek completes, so
    // the ayah never sounds from its start first (the word-play
    // lesson). Timeout plays anyway rather than leaving silence.
    const seek = playSeekRef.current;
    if (seek && seek.run === run && seek.verseKey === item.key && seek.startMs > 0) {
      playSeekRef.current = null;
      const seekAndPlay = () => {
        if (playRunRef.current !== run) return;
        try {
          audio.currentTime = Math.max(0, seek.startMs / 1000);
        } catch {
          attemptPlay(false);
          return;
        }
        if (!audio.seeking) {
          attemptPlay(false);
          return;
        }
        let done = false;
        const go = () => {
          if (done || playRunRef.current !== run) return;
          done = true;
          window.clearTimeout(timer);
          attemptPlay(false);
        };
        const timer = window.setTimeout(go, 1200);
        audio.addEventListener('seeked', go, { once: true });
      };
      if (audio.readyState >= 1) seekAndPlay();
      else audio.addEventListener('loadedmetadata', seekAndPlay, { once: true });
      return;
    }
    playSeekRef.current = null;
    attemptPlay(false);
  }, [stopPlayback, setPlay, showPlayError]);
  playNextRef.current = playNext;

  /** The Listen queue for one displayed page, in the edition being
   *  read — extracted from startPlayback (2026-11-27) so word play
   *  can load the same single ayah's clip from the same source; the
   *  fetch is identical, only the caller differs. Throws on a
   *  failed fetch; returns [] when the page holds no audio. */
  const loadPlayItems = useCallback(async (filterSurah: number, playPage: number): Promise<PlayItem[]> => {
    // QUEUE SCOPE — THE DISPLAYED PAGE, IN THE CURRENT EDITION
    // (2026-11-27): the queue used to be fetched from
    // `/verses/by_page/{playPage}`, which is ALWAYS the Madani-1405
    // pagination — but playPage is the page number of the EDITION
    // being read. On any other edition (1421, 1441, Indo-Pak) the
    // fetched page holds different verses, so the tapped/first ayah
    // was often not in the queue at all: findIndex(ayah >= fromAyah)
    // then returned 0, no slice happened, and playback started at
    // the fetched page's first ayah — the displayed page's SECOND
    // ayah (measured against the real layouts: Indo-Pak wrong on 93
    // pages, 66 of them exactly the second ayah, from p3 on; 1421 /
    // 1441 wrong on 8 pages, 3 of them the second ayah). The fix:
    // the queue is the DISPLAYED page's own verse list (pagesRef
    // holds the edition's page data — the same verses on screen),
    // and the audio for that surah comes from by_chapter (one
    // request, per_page=all — the fetchSurahVerses pattern),
    // filtered to those verse keys. The tapped ayah is then always
    // in the queue, in every edition.
    void playPage;
    const items: PlayItem[] = [];
    // The reciter is the one picked in Settings → Reciters
    // (settings doc `reciterId`, default 7 Alafasy).
    const reciterId = loadSettings().reciterId ?? DEFAULT_RECITER_ID;
    const cacheKey = `${filterSurah}:${reciterId}`;
    const cached = playItemsCacheRef.current.get(cacheKey);
    if (cached) return cached.map((it) => ({ ...it }));
    // v1.36 continuation: queue the WHOLE surah from the tapped
    // ayah to its end (startPlayback slices), not just this page —
    // listening used to stop dead at the page boundary. Words are
    // fetched so segKeys/highlight stay exact for ayahs beyond
    // the displayed page too.
    const local = Number(reciterId) === 7 ? bundledRecitations[filterSurah] : undefined;
    const res = local ? null : await fetch(
      `/api/quran/verses/by_chapter/${filterSurah}?fields=text_uthmani&words=true&word_fields=text_uthmani,position,char_type_name&audio=${reciterId}&per_page=all`,
    );
    if (res && !res.ok) throw new Error(`by_chapter ${filterSurah}: ${res.status}`);
    const d = (local ?? await res!.json()) as {
      verses?: {
        verse_key: string;
        text_uthmani?: string;
        audio?: { url?: string; segments?: AudioSegment[] };
        words?: { text_uthmani?: string; char_type_name?: string; position?: number }[];
      }[];
    };
    for (const v of d.verses ?? []) {
      if (!v.audio?.url) continue;
      const [s, a] = v.verse_key.split(':').map(Number);
      // Full-ayah fetched words for segKeys (never the page subset,
      // whose padding could shift keys after a page split).
      items.push({ key: v.verse_key, surah: s, ayah: a, url: v.audio.url, segments: normaliseSegments(v.audio.segments), segKeys: audioDisplayKeys(v) });
    }
    items.sort((x, y) => x.ayah - y.ayah);
    if (items.length > 0) playItemsCacheRef.current.set(cacheKey, items.map((it) => ({ ...it })));
    return items;
  }, []);

  // v1.36: next-surah queue extender used by playNext.
  playExtendRef.current = (surah: number) => loadPlayItems(surah, visiblePage);

  // TAP TO LISTEN: `fromVerseKey` / `fromPage` start the qari's
  // recitation at the ayah/word the user tapped, in any of the
  // three layouts, when the green Listening button is ON (v1.36).
  // Screen taps never start the microphone. The tapped ayah's surah
  // is the queue filter (a page can hold two surahs; the visible
  // surah would be the wrong filter for the second one) and its
  // page is the fetched page (in the continuous modes the tapped
  // ayah can sit on a loaded page other than the topmost one).
  // With no arguments the behaviour is exactly the old one: green
  // Play / Practice Mode → Listen start at the topmost visible
  // ayah of the visible page's first surah.
  const startPlayback = useCallback(async (fromVerseKey?: string, fromPage?: number, lineTarget?: LineTapTarget) => {
    // v1.8 (item 5): block only on a live take — never on idle or a
    // past denial.
    if (isLiveMicState(micStateRef.current)) {
      showPlayError(t('reader.stopRecitingFirst'));
      return;
    }
    // Listening is not testing: unhide the words so the follow-along
    // is visible instead of a blurred page.
    if (hideVersesRef.current) setHideVerses(false);
    // v1.36: silence the superseded clip NOW. The old code left it
    // sounding through the fetch, and a failed fetch then set state
    // idle while audio kept playing invisibly (mic could start over
    // the qari). Queue/current cleared for the same reason.
    playAudioRef.current?.pause();
    playQueueRef.current = [];
    playCurrentRef.current = null;
    playLastSurahRef.current = null;
    setPlay('loading');
    setPlayError(null);
    const run = playRunRef.current + 1;
    playRunRef.current = run;
    wordStopRef.current = null;
    playSeekRef.current = null;
    // The passage the reader is on — the visible surah in
    // a continuous mode, else the page's ayahs, first surah only
    // (same scope as a mic take). A tap overrides both: the tapped
    // ayah's surah filters the queue, its page is the fetched page.
    const expected = activeExpected;
    if (!expected && !fromVerseKey) {
      setPlay('idle');
      showPlayError(t('reader.nothingToPlay'));
      return;
    }
    const fromSurah = fromVerseKey ? Number(fromVerseKey.split(':')[0]) : undefined;
    const fromAyah = fromVerseKey ? Number(fromVerseKey.split(':')[1]) : undefined;
    const filterSurah = fromSurah ?? expected!.surah;
    const playPage = fromPage ?? visiblePage;
    let items: PlayItem[] = [];
    try {
      items = await loadPlayItems(filterSurah, playPage);
    } catch {
      if (playRunRef.current !== run) return;
      setPlay('idle');
      showPlayError("Couldn't load the audio — check your connection and try again.");
      return;
    }
    if (playRunRef.current !== run) return;
    if (items.length === 0) {
      setPlay('idle');
      showPlayError(t('reader.noAudioPage'));
      return;
    }
    // PLAY FROM HERE (2026-11-26): start at the ayah the user is
    // actually looking at, not the top of the page. visibleText.ayah
    // is the verse_key of the topmost visible ayah (scroll tracker,
    // RESUME FIX) — in Book mode it is null and the whole page is
    // in view, so the page's first ayah is already the right start.
    // A tap (2026-11-27) slices at the tapped ayah instead.
    // Fall back to the full queue when no ayah is known or it is not
    // on this page (e.g. it has no audio clip).
    if (fromAyah !== undefined) {
      // v1.36 exact tap: the tapped ayah itself must be the first
      // clip. The old >= slice silently played a LATER ayah (or,
      // when none matched, the surah from ayah 1) when the tapped
      // ayah had no audio for this reciter.
      const startIdx = items.findIndex((it) => it.ayah === fromAyah);
      if (startIdx === -1) {
        setPlay('idle');
        showPlayError(t('reader.noAudioWord'));
        return;
      }
      if (startIdx > 0) items = items.slice(startIdx);
    } else {
      const vt = visibleTextRef.current;
      if (vt?.ayah) {
        const [vs, va] = vt.ayah.split(':').map(Number);
        if (expected && vs === expected.surah) {
          const startIdx = items.findIndex((it) => it.ayah >= va);
          if (startIdx === -1) {
            setPlay('idle');
            showPlayError(t('reader.noAudioWord'));
            return;
          }
          if (startIdx > 0) items = items.slice(startIdx);
        }
      }
    }
    // LINE TAP exactness (v1.17): seek the first ayah to the tapped
    // line's first recitable word (may sit mid-ayah), then continue
    // through the queue with the usual word highlighting. When this
    // reciter has no exact segment for that word, start at the
    // nearest earlier segment / ayah start AND say so — never claim
    // a line start that did not happen.
    if (lineTarget && fromVerseKey) {
      const first = items[0];
      if (first && first.key === fromVerseKey) {
        const seek = segmentSeekForPosition(first.segments, lineTarget.position);
        if (seek.startMs > 0) {
          playSeekRef.current = { run, verseKey: first.key, startMs: seek.startMs };
        }
        const limitation = lineTapLimitationMessage(
          seek,
          fromVerseKey,
          reciterName(loadSettings().reciterId ?? DEFAULT_RECITER_ID),
        );
        if (limitation) showPlayError(limitation);
      } else if (first) {
        showPlayError(
          t('reader.noAudioAyah').replace('{from}', fromVerseKey).replace('{to}', first.key),
        );
      }
    }
    playQueueRef.current = items;
    playNextRef.current();
  }, [activeExpected, visiblePage, setPlay, showPlayError, loadPlayItems]);

  const togglePlayback = useCallback(() => {
    const st = playStateRef.current;
    if (st === 'playing') {
      const a = playAudioRef.current;
      if (a) a.pause();
      setPlay('paused');
      return;
    }
    if (st === 'paused') {
      const a = playAudioRef.current;
      if (!a) {
        void startPlayback();
        return;
      }
      a.play()
        .then(() => setPlay('playing'))
        .catch(() => {
          showPlayError(t('reader.audioBlockedPlay'));
        });
      return;
    }
    if (st === 'loading') { stopPlayback(); return; }
    void startPlayback();
  }, [setPlay, showPlayError, startPlayback, stopPlayback]);

  /** TAP TO PLAY (2026-11-27, Design B): an ayah/word tap starts
   *  the recitation at that ayah (startPlayback with the tapped
   *  verse + page). A live mic take owns the audio, so a tap mid-
   *  take is ignored — silently, not via startPlayback's error path
   *  ("Stop reciting first…") as the normal flow. The take keeps
   *  its recitation and score; the mic button stops it, and then a
   *  tap plays. Tapping while audio is already playing or paused
   *  restarts from the tapped ayah (startPlayback supersedes the
   *  old run). */
  const playFromVerse = useCallback(
    (
      verseKey: string,
      pageNo: number,
      wordTarget?: { position: number; keys: string[] },
      force?: boolean,
    ) => {
      if (isLiveMicState(micStateRef.current)) return;
      // v1.36: tap = LISTENING only, gated by the green button.
      // OFF = the tap does nothing (no listening, never the mic).
      // `force` is the ayah menu's explicit Play action, which is a
      // deliberate button press, not a screen tap.
      if (!force && !tapListenRef.current) return;
      void startPlayback(
        verseKey,
        pageNo,
        wordTarget && wordTarget.position >= 1
          ? { verseKey, position: wordTarget.position, keys: wordTarget.keys }
          : undefined,
      );
    },
    [startPlayback],
  );

  /** LINE TAP (v1.17): start at the tapped line's first recitable
   *  word (exact segment seek where the reciter's timings allow,
   *  honest limitation notice otherwise), then continue. A live mic
   *  take owns the audio, so a tap mid-take is ignored silently. */
  const playFromLineWord = useCallback(
    (target: LineTapTarget, pageNo: number) => {
      if (isLiveMicState(micStateRef.current)) return;
      // v1.36 tap-to-listen gate (see playFromVerse).
      if (!tapListenRef.current) return;
      void startPlayback(target.verseKey, pageNo, target);
    },
    [startPlayback],
  );

  /** WORD PLAY (2026-11-27): press and hold a word to hear JUST
   *  that word — additional to tap-to-play, which plays the whole
   *  ayah. The ayah's MP3 is loaded, seeked to the word's segment
   *  start (audio.currentTime — the first seek in this reader; the
   *  v1 tap-to-play deliberately had none), and stopped at its
   *  segment end by the highlight loop (wordStopRef). The queue is
   *  left empty, so nothing follows the word — no next word, no
   *  next ayah — unless the user taps again.
   *
   *  SEGMENT LOOKUP (v1.36 exact-word fix): the held word's RAW
   *  position (1-based inside its ayah, from the printed word
   *  itself) is the primary identity — the segment whose position
   *  equals it, exactly. Keys/segKeys are only a fallback when no
   *  position was supplied. If this reciter has no segment for
   *  that exact position, say so — never play a neighbouring word
   *  and call it the held word (Mehran: long-press said the word
   *  AFTER the one he held). A live mic take owns the audio, so a
   *  hold mid-take is ignored silently, like an ayah tap mid-take. */
  const playWord = useCallback(
    async (verseKey: string, pageNo: number, keys: string[], position?: number) => {
      if (isLiveMicState(micStateRef.current)) return;
      // v1.36: silence superseded clip; a held word must NEVER roll
      // into the next surah (clear last-surah + queue).
      playAudioRef.current?.pause();
      playQueueRef.current = [];
      playCurrentRef.current = null;
      playLastSurahRef.current = null;
      setPlay('loading');
      setPlayError(null);
      const run = playRunRef.current + 1;
      playRunRef.current = run;
      wordStopRef.current = null;
      const [surah] = verseKey.split(':').map(Number);
      let items: PlayItem[] = [];
      try {
        items = await loadPlayItems(surah, pageNo);
      } catch {
        if (playRunRef.current !== run) return;
        setPlay('idle');
        showPlayError("Couldn't load the audio — check your connection and try again.");
        return;
      }
      if (playRunRef.current !== run) return;
      const item = items.find((it) => it.key === verseKey);
      if (!item) {
        setPlay('idle');
        showPlayError(t('reader.noAudioWord'));
        return;
      }
      // Exact segment for the held word's raw position; keys only
      // as fallback. No exact segment -> honest error below, never
      // the next/previous word.
      const segIdx =
        position !== undefined && position >= 1
          ? item.segments.findIndex((seg) => seg[1] === position)
          : item.segments.findIndex((seg) => keys.includes(item.segKeys[seg[1] - 1] ?? ''));
      if (segIdx === -1) {
        setPlay('idle');
        showPlayError("Couldn't play that word — try tapping the ayah instead.");
        return;
      }
      const seg = item.segments[segIdx];
      // v1.36: seek a breath early so output latency cannot eat a
      // short word whole (the stop at seg[3] stays exact).
      const startMs = Math.max(0, seg[2] - 80);
      // A degenerate zero-length segment still sounds a beat, so the
      // hold is never a silent no-op.
      const endMs = Math.max(seg[3], startMs + 200);
      const audio = playAudioRef.current;
      if (!audio) {
        setPlay('idle');
        return;
      }
      playQueueRef.current = [];
      playCurrentRef.current = item;
      playingWordKeyRef.current = null;
      // Fresh playback starts with no lit word: a stale key from
      // an earlier session must never be the follow-the-word
      // scroll target (see stopPlayback).
      latestLitKeyRef.current = null;
      setPlayingWordKey(null);
      wordStopRef.current = { endMs };
      audio.src = item.url.startsWith('/offline-audio/7/') ? item.url : `${AUDIO_BASE}${item.url}`;
      try {
        audio.playbackRate = playSpeedRef.current;
      } catch {
        /* playbackRate unsupported — the word still plays at 1x */
      }
      // One play attempt for this word, mirroring playNext: an
      // AbortError is a superseding skip/pause, never a failure;
      // NotAllowedError stops and asks for another hold; a
      // NotSupportedError retries once; anything else stops (there
      // is no next word to skip to).
      const attemptPlay = (isRetry: boolean) => {
        audio
          .play()
          .then(() => {
            if (playRunRef.current === run) setPlay('playing');
          })
          .catch((err: unknown) => {
            if (playRunRef.current !== run) return;
            const name = (err as { name?: string })?.name;
            if (name === 'AbortError') return;
            if (name === 'NotAllowedError') {
              stopPlayback();
              showPlayError(t('reader.audioBlockedHold'));
              return;
            }
            if (name === 'NotSupportedError' && !isRetry) {
              window.setTimeout(() => {
                if (playRunRef.current === run && playStateRef.current !== 'paused') attemptPlay(true);
              }, 700);
              return;
            }
            if (isRetry) return; // the error event owns the stop from here
            stopPlayback();
          });
      };
      // Seek once the clip's metadata is in (the seek is the whole
      // feature: without it the ayah would sound from its start).
      // readyState is already ≥1 when the clip is cached, so check
      // first instead of waiting for an event that already fired.
      // The seek itself is ASYNC: currentTime stays at the old
      // position until it completes, and a play() issued meanwhile
      // sounds the ayah from its start — measured live 2026-11-27:
      // the first word lit green and ~200ms of it sounded before
      // the seek landed. So play only once the seek completes
      // ('seeked'), with a timeout that plays anyway rather than
      // leaving the user with silence on a stuck seek.
      const seekAndPlay = () => {
        if (playRunRef.current !== run) return;
        try {
          audio.currentTime = Math.max(0, startMs / 1000);
        } catch {
          /* a failed seek still plays the ayah from its start — the
             word highlight follows the sounding word, so the user
             hears the word in context rather than nothing */
          attemptPlay(false);
          return;
        }
        if (!audio.seeking) {
          attemptPlay(false);
          return;
        }
        let done = false;
        const go = () => {
          if (done || playRunRef.current !== run) return;
          done = true;
          window.clearTimeout(timer);
          attemptPlay(false);
        };
        const timer = window.setTimeout(go, 1200);
        audio.addEventListener('seeked', go, { once: true });
      };
      if (audio.readyState >= 1) seekAndPlay();
      else audio.addEventListener('loadedmetadata', seekAndPlay, { once: true });
    },
    [setPlay, showPlayError, stopPlayback, loadPlayItems],
  );

  /* One <audio> element drives Listen: the sounding position maps
   * onto the current verse's segments (between words, the last
   * sounded word stays lit until the next starts — the same rule as
   * MushafReader); ended / error moves to the next ayah. The map
   * runs on requestAnimationFrame while the clip plays (see below),
   * with timeupdate as the fallback. Unmount pauses the audio so
   * Listen never plays invisibly after leaving the reader. */
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    playAudioRef.current = audio;
    // Map the sounding position onto the current verse's segments.
    // The segment's 1-based position is a RAW-word ordinal, NOT the
    // engine index — cur.segKeys (audioDisplayKeys) translates it
    // onto the display key, so the green word is the spoken word
    // even after a pause-mark word (the old code lit the previous
    // word from there on). The mapping is absolute (currentTime →
    // segment), so a missed tick self-corrects on the next one.
    const updateLitWord = () => {
      const cur = playCurrentRef.current;
      if (!cur || cur.segments.length === 0) return;
      const ms = audio.currentTime * 1000;
      // WORD PLAY (2026-11-27): a single word ends at its segment
      // end — stop there instead of playing on into the rest of the
      // ayah. The rAF loop drives this at ~60fps (timeupdate is the
      // fallback), so the overshoot past the word is a frame or two.
      const wordStop = wordStopRef.current;
      if (wordStop && ms >= wordStop.endMs) {
        stopPlayback();
        return;
      }
      let idx = -1;
      for (let i = 0; i < cur.segments.length; i++) {
        const seg = cur.segments[i];
        if (ms >= seg[2] && ms < seg[3]) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        for (let i = cur.segments.length - 1; i >= 0; i--) {
          if (ms >= cur.segments[i][3]) {
            idx = i;
            break;
          }
        }
      }
      if (idx === -1) {
        if (playingWordKeyRef.current !== null) {
          playingWordKeyRef.current = null;
          setPlayingWordKey(null);
        }
        return;
      }
      // Segment position (1-based) → display key via the item's
      // precomputed map; fall back to the plain engine key when the
      // map is short (a verse whose words were not available).
      const pos = cur.segments[idx][1];
      const key = cur.segKeys[pos - 1] ?? readerWordKey(cur.surah, cur.ayah, pos);
      if (playingWordKeyRef.current !== key) {
        playingWordKeyRef.current = key;
        latestLitKeyRef.current = key;
        setPlayingWordKey(key);
      }
    };
    // SYNC (2026-11-27): timeupdate alone fires ~every 266ms
    // (measured live), so the lit word lagged the voice by up to a
    // third of a second and short words could be skipped outright.
    // A requestAnimationFrame loop (~60fps) drives the same absolute
    // mapping while the clip plays; timeupdate stays as the fallback
    // for a hidden tab (rAF stops there). The loop starts on play
    // and stops on pause / ended / error / unmount — never while
    // paused, so a paused clip cannot advance the highlight.
    const rafRef = { id: 0 };
    const tick = () => {
      if (audio.paused || audio.ended) {
        rafRef.id = 0;
        return;
      }
      updateLitWord();
      rafRef.id = requestAnimationFrame(tick);
    };
    const startLoop = () => {
      if (rafRef.id === 0) {
        updateLitWord();
        rafRef.id = requestAnimationFrame(tick);
      }
    };
    const stopLoop = () => {
      if (rafRef.id !== 0) {
        cancelAnimationFrame(rafRef.id);
        rafRef.id = 0;
      }
    };
    const onPlay = () => {
      startLoop();
      // v1.36: external resume (lock screen/headset) syncs UI state.
      if (playCurrentRef.current) { playStateRef.current = 'playing'; setPlayState('playing'); }
    };
    const onPause = () => {
      stopLoop();
      // External pause (call/lock screen) syncs UI; stopPlayback
      // clears current first, so its pause never resurrects paused.
      if (playCurrentRef.current && playStateRef.current === 'playing') {
        playStateRef.current = 'paused'; setPlayState('paused');
      }
    };
    const onEnded = () => {
      stopLoop();
      playNextRef.current();
    };
    const onError = () => {
      stopLoop();
      // A clip that fails while paused must not restart the audio by
      // itself: point the element at the next ayah and stay paused, so
      // Resume plays it instead of the player resuming on its own.
      if (playStateRef.current === 'paused') {
        const item = playQueueRef.current.shift();
        if (!item) {
          stopPlayback();
          return;
        }
        playCurrentRef.current = item;
        playingWordKeyRef.current = null;
        setPlayingWordKey(null);
        audio.src = item.url.startsWith('/offline-audio/7/') ? item.url : `${AUDIO_BASE}${item.url}`;
        return;
      }
      playNextRef.current();
    };
    audio.addEventListener('timeupdate', updateLitWord);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    return () => {
      stopLoop();
      audio.removeEventListener('timeupdate', updateLitWord);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.pause();
      playAudioRef.current = null;
    };
  }, []);

  /** Words lit on screen this take: the recitation greens (Phase 3)
   *  plus the word currently sounding in Listen (Phase 7). The
   *  renderers light any key in this set green. */
  const displayHighlightedWords = useMemo(
    () => (playingWordKey ? new Set([...highlightedWords, playingWordKey]) : highlightedWords),
    [highlightedWords, playingWordKey],
  );
  /* v1.21 highlight/mistake scoping (P0): the mounted window used
   * to receive the FULL lit-word set + mistake map, so every lit
   * word (new Set identity) re-rendered all 4 mounted pages
   * (~560 word spans). Each page now receives only its own keys,
   * with identity preserved while its filtered contents are
   * unchanged — a lit word re-renders only its own page. */
  const scopedHighlightCacheRef = useRef(
    new Map<number, { verses: unknown; result: ReadonlySet<string> }>(),
  );
  const highlightedForPage = useCallback(
    (pageNo: number, verses: readonly { verse_key: string }[]) => {
      if (displayHighlightedWords.size === 0) return NO_HIGHLIGHT;
      const filtered = filterHighlightsForPage(displayHighlightedWords, verses);
      if (filtered.size === 0) return NO_HIGHLIGHT;
      const prev = scopedHighlightCacheRef.current.get(pageNo);
      if (
        prev &&
        prev.result.size === filtered.size &&
        [...filtered].every((k) => prev.result.has(k))
      ) {
        return prev.result;
      }
      scopedHighlightCacheRef.current.set(pageNo, { verses, result: filtered });
      return filtered;
    },
    [displayHighlightedWords],
  );
  const scopedMistakeCacheRef = useRef(
    new Map<number, { result: ReadonlyMap<string, ReaderMistake> }>(),
  );
  const mistakesForPage = useCallback(
    (pageNo: number, verses: readonly { verse_key: string }[]) => {
      if (mistakeMap.size === 0) return NO_MISTAKES;
      const verseKeys = new Set(verses.map((v) => v.verse_key));
      const filtered = new Map<string, ReaderMistake>();
      for (const [k, m] of mistakeMap) {
        if (verseKeys.has(`${m.surah}:${m.ayah}`)) filtered.set(k, m);
      }
      if (filtered.size === 0) return NO_MISTAKES;
      const prev = scopedMistakeCacheRef.current.get(pageNo);
      if (
        prev &&
        prev.result.size === filtered.size &&
        [...filtered].every(([k, m]) => prev.result.get(k) === m)
      ) {
        return prev.result;
      }
      scopedMistakeCacheRef.current.set(pageNo, { result: filtered });
      return filtered;
    },
    [mistakeMap],
  );

  /** Reset button beside the mic (v1.13): clear this take's green/red
   *  screen markers and result/replay state for a fresh start on the
   *  same page. Saved progress and mistake history are untouched. */
  const resetMicMarkers = useCallback(() => {
    if (isLiveMicState(micStateRef.current)) return;
    discardLiveBatch();
    setHighlightedWords(new Set());
    setMistakeMap(new Map());
    setMistakeTooltip(null);
    setSpokenText('');
    setInterimText('');
    setTestScore(null);
    setLastTakeResult(null);
    setLastTakePage(null);
    setTakeAudio(null);
    setTakeAudioNote(null);
    setReplayDismissed(true);
    setHasRecited(false);
    setMicToast(null);
  }, []);

  /* v1.37 PAGE-TRANSITION FIX: an adjacent page turn (±1, one-page
   * or immersive) during a live take KEEPS the take and its
   * highlights — the declared passage now extends past the page
   * end and the boundary watcher rolls the segment
   * over, so reciting onto the new page lights green there. This
   * effect used to stop the take and clear every highlight on ANY
   * page change: the new page started dead (Mehran 2026-12-18).
   * A far jump or an edition switch still ends the take exactly as
   * before. Listen still stops on a manual page turn (v1.36
   * behaviour preserved; playback and mic never run together, so
   * this is a no-op during a take).
   * D-04/D-05 (v1.7): only a live ('recording') take is stopped here
   * — during 'processing' the in-flight stop already owns the save,
   * and re-entering it would double-save the take. */
  const prevPageEditionRef = useRef<{ page: number; edition: string } | null>(null);
  useEffect(() => {
    const prev = prevPageEditionRef.current;
    prevPageEditionRef.current = { page, edition };
    const keepTake = prev !== null && keepTakeOnPageChange({
      micState: micStateRef.current,
      prevPage: prev.page,
      nextPage: page,
      editionChanged: prev.edition !== edition,
    });
    stopPlayback();
    if (keepTake) {
      console.log('[reader-mic] page-turn-keeps-take:', JSON.stringify({ from: prev?.page, to: page }));
      return;
    }
    if (micStateRef.current === 'recording') void stopMic('user');
    discardLiveBatch();
    setHighlightedWords(new Set()); // the new page starts unhighlighted
    setMistakeMap(new Map()); // and with no red words
    setMistakeTooltip(null);
    setTestScore(null); // and with no score popup
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // v1.17: edition in deps — switching edition changes the page's
    // ayahs even when the page number stays, so a live take's
    // passage is stale exactly as on a page change.
  }, [page, edition, stopPlayback]);

  /* Practice-mode switcher (R2 fix, 2026-11-26): the "/" reader
   * never listened for hifz:set-mode, so the 5-mode switcher could
   * not apply anything in place here. Memorise / Reading / Listen
   * are applied in place, exactly like MushafReader's listener
   * (Stage 4): Memorise hides the verses (blur + tap-to-peek),
   * Reading shows them again, Listen plays the reciter audio.
   * Switching mode stops Listen first and ends a live mic take
   * (Stage 3 contract: never abandon a live mic session or playing
   * audio invisibly). Recite / Test are NOT handled here — the
   * switcher navigates for them, exactly as it did before. */
  const startPlaybackRef = useRef<() => Promise<void>>(() => Promise.resolve());
  startPlaybackRef.current = startPlayback;
  const stopPlaybackRef = useRef(stopPlayback);
  stopPlaybackRef.current = stopPlayback;
  const stopMicRef = useRef<(why: 'user' | 'dead') => Promise<void>>(() => Promise.resolve());
  stopMicRef.current = stopMic;
  /* Mic lifecycle (v1.17): backgrounding the app/tab ends a live
   * take (result saved as a normal stop) instead of recording on
   * invisibly; a lost mic device (call interruption, headset
   * pulled, track ended) likewise stops rather than recording
   * silence. Android indicator/audio-focus behaviour itself is
   * phone-only proof. */
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && micStateRef.current === 'recording') {
        void stopMicRef.current('user');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  useEffect(() => {
    if (micDeviceLost && micStateRef.current === 'recording') {
      void stopMicRef.current('user');
    }
  }, [micDeviceLost]);
  useEffect(() => {
    const onMode = (e: Event) => {
      const m = (e as CustomEvent<{ mode: HifzMode }>).detail?.mode;
      if (m === 'memorise') {
        e.preventDefault();
        stopPlaybackRef.current();
        if (micStateRef.current === 'recording') void stopMicRef.current('user');
        setHideVerses(true);
        setRevealed(new Set());
        saveMode('memorise');
      } else if (m === 'reading') {
        e.preventDefault();
        stopPlaybackRef.current();
        if (micStateRef.current === 'recording') void stopMicRef.current('user');
        setHideVerses(false);
        setRevealed(new Set());
        saveMode('reading');
      } else if (m === 'listen') {
        e.preventDefault();
        void startPlaybackRef.current();
      }
    };
    window.addEventListener(MODE_EVENT, onMode);
    return () => window.removeEventListener(MODE_EVENT, onMode);
  }, []);

  /* Practice-mode selection from the bottom-bar button — the same
   * behaviour as MushafReader's selectPracticeMode: in-place modes
   * are handled by the listener above; Test navigates to /hifz/test;
   * Reading is already reading; Recite goes DIRECTLY to the coach
   * (2026-11-28, Issue 3): the old hop via the surah page
   * (?mode=recite → mount-effect redirect) stranded users on a
   * "reload the page" error — the coach loads its own ayah, so the
   * hop is skipped entirely. from=home so the coach's back arrow
   * returns here (Issue 2), not the Dashboard. */
  const selectPracticeMode = useCallback(
    (m: HifzMode) => {
      setModesOpen(false);
      if (requestMode(m)) return;
      if (m === 'test') {
        leavingReaderRef.current = true;
        router.push('/hifz/test');
        return;
      }
      if (m === 'reading') return; // already reading, handled in place
      if (m === 'recite') {
        leavingReaderRef.current = true;
        router.push(`/hifz/recite?surah=${lastReadSlug()}&ayah=1&from=home`);
        return;
      }
      leavingReaderRef.current = true;
      router.push(`/hifz/${lastReadSlug()}?mode=${m}`);
    },
    [router],
  );

  /* Per-column fit check (2026-11-25 third refinement): every track
   * column's zoom wrapper carries data-frame-page; one
   * ResizeObserver watches them (and the container, for resizes /
   * rotations) and fits EACH page's shrink from its own frame. The
   * shrink is derived from the frame's scrollHeight — the UNZOOMED
   * layout height (scrollHeight ignores the CSS zoom) — times that
   * page's own colScale, so the value never depends on the shrink
   * currently applied: no division by a transient shrink, no
   * oscillation, and a page's shrink is already final while it is
   * still an off-screen column, before any drag. A column is
   * skipped until its design width is measured. Verified live
   * 2026-11-25: scrollHeight
   * is stable at 1184 for page 3 across shrink changes, and the
   * formula gives the settled 0.854 — while the old check landed
   * 0.729 right after the commit and drifted to 0.854 seconds
   * later (the drop Mehran saw). */
  const runShrinkCheck = useCallback((n: number) => {
    if (layoutModeRef.current !== 'book') return;
    const main = containerRef.current;
    if (!main) return;
    const el = main.querySelector<HTMLElement>(`[data-frame-page="${n}"]`);
    if (!el) return;
    const dw = mushafDesignSpec(editionRef.current).designWidth;
    const layoutH = el.scrollHeight;
    if (layoutH <= 0) return;
    const colScale = Math.max(0.3, Math.min(1, (contentWidthRef.current - 12) / dw));
    const col = el.closest('[data-track-page]');
    const headH = col && col.children.length > 0 ? (col.children[0] as HTMLElement).offsetHeight : 0;
    const footEl = col && col.children.length > 0 ? (col.children[col.children.length - 1] as HTMLElement) : null;
    const footH = footEl ? footEl.offsetHeight : 0;
    const chrome = headH + footH + 16; // pt-2 + pb-2 on the track wrapper
    const avail = main.clientHeight - chrome;
    if (avail <= 0) return;
    const next = Math.max(0.3, Math.min(1, avail / (layoutH * colScale)));
    const cur = shrinksRef.current[n] ?? 1;
    if (Math.abs(next - cur) > 0.005) {
      shrinksRef.current = { ...shrinksRef.current, [n]: next };
      setShrinks(shrinksRef.current);
    }
  }, []);

  useEffect(() => {
    if (layoutMode !== 'book') return;
    const main = containerRef.current;
    if (!main) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const t = entry.target as HTMLElement;
        const n = Number(t.dataset.framePage);
        if (n) runShrinkCheck(n);
        else {
          // The container itself resized (rotation): re-fit all.
          main.querySelectorAll<HTMLElement>('[data-frame-page]').forEach((el) => {
            runShrinkCheck(Number(el.dataset.framePage));
          });
        }
      }
    });
    main.querySelectorAll<HTMLElement>('[data-frame-page]').forEach((el) => {
      ro.observe(el);
      runShrinkCheck(Number(el.dataset.framePage));
    });
    ro.observe(main);
    return () => ro.disconnect();
  }, [page, layoutMode, pages, runShrinkCheck]);

  // Track the content width (viewport, capped at the 760px reader
  // column) so the scale and the slide distance follow resizes /
  // rotations. The uncapped container width centres that column.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setContainerWidth(el.clientWidth);
      setContentWidth(readerColumnWidth(el.clientWidth));
      setContentHeight(el.clientHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Pre-fetch the neighbouring pages so swipes are instant.
  useEffect(() => {
    for (const n of [page - 1, page + 1]) {
      if (n >= 1 && n <= totalPages && (!pagesRef.current[n] || pagesEditionRef.current[n] !== editionRef.current)) {
        fetchPage(n).catch(() => {});
      }
    }
  }, [page, fetchPage]);

  const snapBack = useCallback(() => {
    setAnimating(true);
    setOffset(0);
    window.setTimeout(() => setAnimating(false), 200);
  }, []);

  const goToPage = useCallback(
    async (target: number, dir: 1 | -1) => {
      // A deliberate swipe turn wins over a pending restore.
      cancelRestore();
      if (busyRef.current) return;
      busyRef.current = true;
      const w = contentWidth;
      // The target column is pre-rendered (pre-fetch on page change
      // + on pointerdown), so its data is normally cached and this
      // resolves at once — the settle never waits on the network.
      // Only an uncached page waits for its fetch, and a failed
      // fetch snaps back instead of turning.
      if (!pagesRef.current[target] || pagesEditionRef.current[target] !== editionRef.current) {
        try {
          await fetchPage(target);
        } catch {
          busyRef.current = false;
          snapBack();
          return;
        }
      }
      // Settle (2026-11-25 second refinement): the track is already
      // at the finger's release point (offset = dx). Animate it the
      // short way to the snap point — next page = +w, previous = -w
      // — with a short ease-out, then commit the page and re-centre
      // the track in the same tick (no transition), so the reset is
      // invisible: the newly centred column is the page just
      // revealed. No teleport, no re-render wait, no double flash.
      setAnimating(true);
      setOffset(dir > 0 ? w : -w);
      await wait(200);
      setAnimating(false);
      setPage(target);
      setOffset(0);
      // A swipe turn leaves the jump's landing page: the pill
      // follows the visible text again (see jumpSurah).
      setJumpSurah(null);
      busyRef.current = false;
    },
    [fetchPage, snapBack, contentWidth, setJumpSurah, cancelRestore],
  );

  const jumpToPage = useCallback(
    (target: number, surahId?: number, ayah?: string | null) => {
      // A deliberate jump wins over a pending restore scroll.
      cancelRestore();
      /* A surah-targeted jump (ChapterSheet surah tap, surah search
       * result) names its surah in the pill while the reader stays
       * on the landing page — set it even when the reader is
       * already on that page (the early return below must not
       * swallow the override). Any other jump clears a stale
       * override, unless it lands back on the override's own page. */
      if (surahId != null) {
        setJumpSurah({ id: surahId, page: target });
      } else if (jumpSurahRef.current && jumpSurahRef.current.page !== target) {
        setJumpSurah(null);
      }
      if (target < 1 || target > totalPages) return;
      /* SAME-PAGE TAP (2026-11-29): the old early return swallowed
       * the jump entirely — tapping a surah while already on its
       * first page did nothing visible (113 then 114 both sit on
       * p604, so the topmost stayed 112:1 for both and reopening
       * after tapping An-Nas landed on Al-Ikhlas). An anchored jump
       * still scrolls to its ayah on the page already in view. */
      if (target === page) {
        if (ayah && isContinuous && !busyRef.current) {
          armJumpLanding(target, ayah);
          // Scroll room for a mid-page anchor (see below).
          if (target < totalPages) fetchPage(target + 1).catch(() => {});
        }
        return;
      }
      if (busyRef.current) return;
      busyRef.current = true;
      /* An anchored jump (ChapterSheet surah / Juz tap) lands its
       * first ayah at the top — the old code only committed the
       * page, so a row starting mid-page landed on the previous
       * row's tail (e.g. tapping Hud left 10:107 topmost) and the
       * wrong spot was then saved and self-reinforced. The arm runs
       * BEFORE the page commit, so the list restart skips its
       * scrollTo(0) and the landing effect owns the scroll. An
       * unanchored jump (search result, gift, bookmark) keeps the
       * old page-top behaviour. */
      if (ayah && isContinuous) armJumpLanding(target, ayah);
      /* Fetch the NEXT page alongside the target (2026-12-26): a
       * mid-page surah start cannot scroll to the top of a
       * single-page list (desired > maxScroll), so the landing
       * used to wait hidden on a second fetch — blank below, and
       * any swipe/give-up revealed the page top (previous surah's
       * tail). With target+1 already cached the landing has its
       * scroll room on the first pass. */
      if (ayah && isContinuous && target < totalPages) {
        fetchPage(target + 1).catch(() => {});
      }
      fetchPage(target)
        .then(() => {
          setAnimating(false);
          setOffset(0);
          setPage(target);
        })
        .catch(() => {})
        .finally(() => {
          busyRef.current = false;
        });
    },
    [page, fetchPage, setJumpSurah, cancelRestore, isContinuous, armJumpLanding, totalPages],
  );

  /* Swipe: pointer events (touch + mouse). Vertical gestures are
   * left to native scrolling (touch-action: pan-y). In the
   * continuous modes there is no page turn — the content scrolls.
   * Direction (Mehran, 2026-11-25): a left-to-right swipe turns
   * FORWARD (page 2, 3, …) and right-to-left comes BACK. The next
   * page sits to the left in this RTL book, so dragging rightward
   * turns forward. During the drag the track follows the finger
   * 1:1 (see onPointerMove) — the next page is already sliding
   * into view under the touch. */
  /* v1.22 fullscreen swipe (Mehran: swipe only went backward):
   * three causes — (1) continuous flow never turned on swipe,
   * (2) one-page swipe was disabled at any zoom > 1.01, which
   * includes Fit itself, (3) a forward swipe starting at the
   * left edge was cancelled as a browser back-swipe. Now: in
   * immersive, a horizontal swipe turns the page in BOTH flows
   * (left-to-right = next, right-to-left = previous) whenever
   * the page fits the width (zoom 1 and Fit included); only a
   * page zoomed WIDER than the screen keeps the drag for pan.
   * Non-immersive continuous still scrolls, unchanged. */
  const swipePageFitsWidth = () => {
    if (layoutModeRef.current !== 'text') return true;
    const spec = mushafDesignSpec(editionRef.current);
    const base =
      pageFlowRef.current === 'page'
        ? fitOnePageScale(contentWidthRef.current, contentHeightRef.current, spec.designWidth, mushafFrameHeight(spec), undefined, ONE_PAGE_RESERVE_H)
        : fitWidthScale(contentWidthRef.current, spec.designWidth);
    return spec.designWidth * base * mushafZoomRef.current <= contentWidthRef.current + 1;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (isContinuous && !immersive) return;
    if (layoutModeRef.current === 'text' && !swipePageFitsWidth()) return;
    if (busyRef.current) return;
    // A mouse drag over the page selects text (brand-yellow
    // ::selection) and the track keeps its DOM nodes alive across
    // the turn, so the selection survives the page commit and sits
    // on the new page's header. Clear any stale selection here;
    // select-none on <main> stops new ones forming.
    window.getSelection()?.removeAllRanges();
    // Pre-fetch the neighbouring pages so their track columns are
    // populated before the drag reveals them.
    for (const n of [page - 1, page + 1]) {
      if (n >= 1 && n <= totalPages && (!pagesRef.current[n] || pagesEditionRef.current[n] !== editionRef.current)) {
        fetchPage(n).catch(() => {});
      }
    }
    dragRef.current = { startX: e.clientX, startY: e.clientY, active: true, pointerId: e.pointerId, captured: false };
    // NOTE: no setPointerCapture here. Capturing on pointerdown
    // retargets the click to <main>, so buttons and tap-to-peek inside
    // the page never receive their click. Capture lazily, only once a
    // horizontal drag is established (see onPointerMove).
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (Math.abs(dy) > Math.abs(dx) * 1.2) {
      // Vertical gesture — hand it back to native scrolling.
      d.active = false;
      snapBack();
      return;
    }
    if (!immersive && d.startX < 24 && dx > 0) {
      // Left-edge drag to the right: the browser's back-swipe.
      // Let the browser have it instead of turning the page.
      // In immersive (fullscreen) the forward swipe must work
      // from the left side too, so the guard is off there.
      d.active = false;
      snapBack();
      return;
    }
    // Horizontal drag established — capture the pointer now so the
    // swipe keeps tracking even if it leaves the element.
    if (!d.captured) {
      d.captured = true;
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* already released */
      }
    }
    // Resistance at the ends of the book (rightward = forward now:
    // no previous page on page 1 when dragging left, no next page
    // on the last page when dragging right).
    let o = dx;
    if ((page === 1 && dx < 0) || (page === totalPages && dx > 0)) o = dx * 0.35;
    setOffset(o);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    d.active = false;
    const dx = e.clientX - d.startX;
    const w = contentWidth;
    const threshold = Math.max(70, w * 0.22);
    if (Math.abs(dx) > threshold) {
      // Mehran (2026-11-25): left-to-right goes to the NEXT page,
      // right-to-left comes BACK to the previous one.
      const dir = dx > 0 ? 1 : -1;
      const target = page + dir;
      if (target < 1 || target > totalPages) {
        snapBack();
        return;
      }
      if (isContinuous) {
        // Fullscreen continuous: turn from the page actually in
        // view, not the anchor page.
        setOffset(0);
        jumpToPage((visibleTextRef.current?.page ?? page) + dir);
        return;
      }
      if (pageFlowRef.current === 'page') {
        setOffset(0);
        jumpToPage(target);
        return;
      }
      void goToPage(target, dir);
    } else {
      snapBack();
    }
  };

  /* The chapter drawer was replaced in Step 6: the hamburger now
   * opens the Dashboard. Chapter navigation stays available via the
   * central top-bar pill (Step 2 ChapterSheet). */

  const meta = data.meta;

  /* The pill / header row follow what the user is actually looking
   * at: the visible surah and page in a continuous mode, the
   * anchor page otherwise — except right after a surah-targeted
   * jump (see jumpSurah above): while the reader is still on the
   * jump's landing page the pill names the surah jumped to, not
   * the previous surah whose last ayah opens that page. */
  const pillMeta =
    isContinuous && visibleText
      ? {
          surahName:
            jumpSurah && visibleText.page === jumpSurah.page
              ? surahName(jumpSurah.id)
              : surahName(visibleText.surah),
          page: visibleText.page,
          juz: visibleText.juz,
          hizb: visibleText.hizb,
        }
      : {
          surahName: jumpSurah && jumpSurah.page === page ? surahName(jumpSurah.id) : meta.surahName,
          page,
          juz: meta.juz,
          hizb: meta.hizb,
        };

  /* Layout-mode change (2026-11-25 refinement pass; Translation
   * joined the continuous modes 2026-11-26, Part 2): entering a
   * continuous mode starts the list at the anchor page; leaving one
   * lands on the page actually being read — but never interrupts a
   * live take or playback. Also resets any in-flight slide offset
   * so a mode switch can never leave the page shifted. */
  const prevLayoutModeRef = useRef<ReaderLayoutMode>('text');
  useEffect(() => {
    const prev = prevLayoutModeRef.current;
    prevLayoutModeRef.current = layoutMode;
    if (prev !== layoutMode) {
      setOffset(0);
      setAnimating(false);
      if (isContinuous) {
        // The list restarts: any pending prepend baseline belongs to
        // the old list — drop it (see pendingPrependRef).
        clearPrependState();
        setTextRange({
        start: page,
        // Anchored landing needs scroll room below a mid-page
        // surah start on the first pass (2026-12-26).
        end: pendingRestoreRef.current?.ayah ? Math.min(page + 1, totalPages) : page,
      });
        setVisibleText(null);
        // No scrollTo(0) while a restore is pending: the restore
        // landing effect positions the scroll itself, in a layout
        // effect before paint — zeroing it first (even via a 0ms
        // timeout) would paint the page top before the restore
        // lands (Class A flash, 2026-11-28).
        if (!pendingRestoreRef.current) {
          // RACE FIX (2026-11-29, S3): re-check at FIRE time, not
          // only at schedule time. The landing layout effect runs
          // before this passive effect in the same commit, so a
          // target page already in textPages lands and clears
          // pending before this check ever sees it — and the
          // timeout would then zero the scroll ~0ms after a
          // correct landing. A landing after scheduling (same
          // millisecond included — hence the sequence counter, not
          // a timestamp) suppresses the zeroing; unanchored jumps
          // (search / gift / bookmark) still rely on it.
          const landedSeq = restoreLandedSeqRef.current;
          window.setTimeout(() => {
            if (pendingRestoreRef.current) return;
            if (restoreLandedSeqRef.current !== landedSeq) return;
            containerRef.current?.scrollTo({ top: 0 });
          }, 0);
        }
      } else if (prev === 'text' || prev === 'translation') {
        const vt = visibleTextRef.current;
        if (vt && vt.page !== page && micStateRef.current === 'idle' && playStateRef.current === 'idle') {
          jumpToPage(vt.page);
        }
      }
      return;
    }
    // Same mode, but the anchor page changed — a ChapterSheet jump
    // while in a continuous mode:
    // restart the list at the new page.
    if (isContinuous) {
      // The list restarts: any pending prepend baseline belongs to
      // the old list — drop it (see pendingPrependRef).
      clearPrependState();
      setTextRange({
        start: page,
        // Anchored landing needs scroll room below a mid-page
        // surah start on the first pass (2026-12-26).
        end: pendingRestoreRef.current?.ayah ? Math.min(page + 1, totalPages) : page,
      });
      setVisibleText(null);
      // As above: no scrollTo(0) while a restore is pending — the
      // restore landing effect owns the scroll position. Same
      // fire-time race guard as the layout-change branch (S3).
      if (!pendingRestoreRef.current) {
        const landedSeq = restoreLandedSeqRef.current;
        window.setTimeout(() => {
          if (pendingRestoreRef.current) return;
          if (restoreLandedSeqRef.current !== landedSeq) return;
          containerRef.current?.scrollTo({ top: 0 });
        }, 0);
      }
    }
  }, [layoutMode, page, jumpToPage, totalPages]);

  /* One-page keyboard navigation (v1.18). */
  useEffect(() => {
    if (!isOnePage) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'ArrowRight') jumpToPage(Math.min(totalPages, pageRef.current + 1));
      else if (e.key === 'ArrowLeft') jumpToPage(Math.max(1, pageRef.current - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOnePage, jumpToPage, totalPages]);

  /* Continuous-mode scroll tracking (text + translation): the
   * topmost visible ayah sets the visible position (pill / header /
   * bookmark / mic scope), and approaching either end of the loaded
   * range extends it by one page (one fetch at a time, so the check
   * cannot cascade-load pages while data is still arriving). The
   * text ayahs carry [data-text-ayah], the translation ayah blocks
   * [data-translation-ayah]; both expose the same dataset. */
  useEffect(() => {
    if (!isContinuous) return;
    const mainEl = containerRef.current;
    if (!mainEl) return;
    let rafId = 0;
    // Only cache membership. Read positions live after zoom and resizing.
    // Discard lists on append, prepend or any recycled verse element.
    let anchors: NodeListOf<Element> | undefined;
    const anchorSelector = '[data-text-ayah], [data-translation-ayah]';
    const touchesAnchor = (node:Node) => node instanceof Element &&
      (node.matches(anchorSelector) || !!node.querySelector(anchorSelector));
    const invalidateAnchors = (records:MutationRecord[]) => {
      if (!anchors) return;
      for (const record of records) {
        if (record.type === 'attributes' ||
            Array.from(record.addedNodes).some(touchesAnchor) ||
            Array.from(record.removedNodes).some(touchesAnchor)) {
          anchors = undefined;
          return;
        }
      }
    };
    const observer = typeof MutationObserver === 'undefined' ? null :
      new MutationObserver(invalidateAnchors);
    observer?.observe(mainEl, {subtree:true, childList:true, attributes:true,
      attributeFilter:['data-text-ayah','data-translation-ayah']});
    const visibleAnchors = () => {
      if (!observer) return undefined;
      invalidateAnchors(observer.takeRecords());
      return anchors ??= mainEl.querySelectorAll('[data-text-ayah], [data-translation-ayah]');
    };
    let scheduled = false;
    const extend = (target: number) => {
      if (textExtendingRef.current) return;
      /* One range change in flight at a time — and a prepend counts
       * as in flight until its compensation has run, not just until
       * its fetch resolves. A cached fetch resolves in a microtask,
       * clearing textExtendingRef before the compensation effect
       * has run, so without this guard the scroll check fires a
       * second upward extend while scrollTop is still 0: the second
       * extend overwrites pendingPrependRef with the post-prepend
       * scrollHeight, the first prepend is never compensated for,
       * and the viewport ends up two pages above the jump target
       * (seen 2026-11-26: sheet jump to Juz 30 landed p584 instead
       * of p586 in Quran Text mode). The same guard covers the
       * downward branch: an append while a prepend is pending would
       * inflate the compensation delta the same way. */
      if (pendingPrependRef.current !== null) return;
      const range = textRangeRef.current;
      if (!range) return;
      if (target === range.end + 1 && target <= totalPages) {
        textExtendingRef.current = true;
        textRangeRef.current = { start: range.start, end: target };
        setTextRange(textRangeRef.current);
        /* Retry a failed append: the range already includes this
         * page, so swallowing the failure left a permanent hole. */
        fetchPage(target)
          .catch(() => new Promise((r) => setTimeout(r, 600)).then(() => fetchPage(target)))
          .catch(() => {})
          .finally(() => {
            textExtendingRef.current = false;
            requestAnimationFrame(() => scrollCheckRef.current?.());
          });
      } else if (target === range.start - 1 && target >= 1) {
        textExtendingRef.current = true;
        /* Insert the previous page above the viewport, arming the
         * compensation baseline at INSERTION time (not fetch time)
         * so every measurement describes the commit that moves
         * the text. */
        const insertPrepend = (settledInsert = false) => {
          const cur = textRangeRef.current;
          if (!cur || target !== cur.start - 1) {
            textExtendingRef.current = false;
            return;
          }
          pendingPrependRef.current = mainEl.scrollHeight;
          prependScrollTopAtArmRef.current = mainEl.scrollTop;
          prependSampledScrollTopRef.current = mainEl.scrollTop;
          prependBrowserAppliedRef.current = null;
          /* Held insertion already waited for a still viewport:
           * stamp last-move in the past so compensation writes in
           * the insertion commit, not 150ms later (that gap was
           * the visible jump-then-snap). */
          prependLastMoveAtRef.current = settledInsert
            ? Date.now() - 1000
            : Date.now();
          startPrependSampler();
          const anchorEl = topmostAyahIn(mainEl, visibleAnchors());
          prependAnchorRef.current =
            anchorEl && typeof anchorEl.dataset.verseKey === 'string'
              ? {
                  key: anchorEl.dataset.verseKey,
                  top:
                    anchorEl.getBoundingClientRect().top -
                    mainEl.getBoundingClientRect().top +
                    mainEl.scrollTop,
                }
              : null;
          textRangeRef.current = { start: target, end: cur.end };
          setTextRange(textRangeRef.current);
        };
        if (syncCompensation()) {
          /* Chromium compensates synchronously before paint:
           * immediate insertion, exactly the pre-V6 behaviour. */
          insertPrepend();
          fetchPage(target)
            .catch(() => {
              /* Page never arrived: release the baseline, or the
               * guard would block every further extension. */
              clearPrependState();
            })
            .finally(() => {
              textExtendingRef.current = false;
            });
        } else {
          /* WebKit/Safari/Firefox (2026-12-29 wobble fix): fetch
           * now, insert once the scroll settles so insertion +
           * compensation land in the same quiet window and the
           * reading text never jumps. Hard 3s no-progress deadline and
           * cancel-on-scroll-down release the guard — the
           * reverted V6.2 hold had neither and wedged loading. */
          const token = { target };
          heldPrependRef.current = token;
          let fetched = false;
          let fetchFailed = false;
          let armedAt = Date.now();
          let lastTop = mainEl.scrollTop;
          let lastMoveAt = armedAt;
          fetchPage(target).then(
            () => { fetched = true; },
            () => { fetchFailed = true; },
          );
          const poll = () => {
            if (heldPrependRef.current !== token) return;
            heldPrependTimerRef.current = null;
            if (fetchFailed) {
              heldPrependRef.current = null;
              textExtendingRef.current = false;
              return;
            }
            const now = Date.now();
            if (Math.abs(mainEl.scrollTop - lastTop) > 0.5) {
              /* Still travelling up: the hold is doing its job,
               * so the deadline runs from last upward progress,
               * not from arming — a long continuous drag/fling
               * must not force a mid-gesture insertion. */
              if (mainEl.scrollTop < lastTop - 0.5) armedAt = now;
              lastTop = mainEl.scrollTop;
              lastMoveAt = now;
            }
            const settled =
              !touchActiveRef.current &&
              now - lastTouchEndRef.current >= 150 &&
              now - lastMoveAt >= 150;
            const decision = prependHoldDecision({
              settled,
              fetched,
              scrollTop: mainEl.scrollTop,
              cancelAbovePx: 800,
              elapsedMs: now - armedAt,
              deadlineMs: 3000,
              touchActive: touchActiveRef.current,
              msSinceTouchEnd: now - lastTouchEndRef.current,
            });
            if (decision === 'cancel') {
              heldPrependRef.current = null;
              textExtendingRef.current = false;
              requestAnimationFrame(() => scrollCheckRef.current?.());
              return;
            }
            if (decision === 'insert') {
              heldPrependRef.current = null;
              insertPrepend(settled);
              textExtendingRef.current = false;
              return;
            }
            heldPrependTimerRef.current = window.setTimeout(poll, 80);
          };
          heldPrependTimerRef.current = window.setTimeout(poll, 80);
        }
      }
    };
    const check = () => {
      scheduled = false;
      scrollCheckRef.current = check;
      const range = textRangeRef.current;
      if (!range) return;
      const topmost = topmostAyahIn(mainEl, visibleAnchors());
      if (topmost) {
        const ds = topmost.dataset;
        const cur = {
          surah: Number(ds.surah),
          page: Number(ds.page),
          juz: Number(ds.juz),
          hizb: Number(ds.hizb ?? 1),
          ayah: typeof ds.verseKey === 'string' && ds.verseKey ? ds.verseKey : null,
        };
        if (
          visibleTextRef.current?.surah !== cur.surah ||
          visibleTextRef.current?.page !== cur.page ||
          visibleTextRef.current?.ayah !== cur.ayah
        ) {
          visibleTextRef.current = cur;
          setVisibleText(cur);
        }
        // The visible position moved — persist it (debounced;
        // skipped while a restore scroll is landing, below).
        if (!restoringRef.current) scheduleSave();
        /* Font-swap re-anchor baseline (2026-11-29 WebKit
         * follow-up, item e): keep the topmost ayah's viewport
         * position fresh on every tracked scroll, so the
         * ResizeObserver effect can tell a content shift under a
         * stationary viewport from a scroll. */
        fontAnchorRef.current = {
          key: cur.ayah ?? '',
          viewportTop:
            topmost.getBoundingClientRect().top - mainEl.getBoundingClientRect().top,
          scrollHeight: mainEl.scrollHeight,
          scrollTop: mainEl.scrollTop,
          pages: textPagesRef.current,
        };
      }
      /* No range extension during a restore (see the restore
       * effect): the list is still a single page, and a check()
       * running in the same commit as the restore would extend
       * the stale range and clobber the restored one. Extending
       * resumes once the restore scroll has landed. */
      /* v1.20 pre-render ahead: extend while less than ~2
       * viewport heights of loaded range remain below, so the
       * mount window (visible+3) is always inside the range and
       * upcoming pages render before they enter view. Still one
       * page per extend, re-checked on each range change. */
      /* Pre-V6 scroll behaviour restored 2026-12-26 on Mehran's
       * instruction: downward preload two viewports, upward
       * preload only within 400px of the range top, immediate
       * insertion on fetch. The V6 symmetric preload + held
       * insertion caused stuck/wobbling scrolling on his phone. */
      if (
        mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight <
        Math.max(1000, mainEl.clientHeight * 2)
      ) {
        if (!restoringRef.current) extend(range.end + 1);
      } else if (mainEl.scrollTop > 0 && mainEl.scrollTop < 400) {
        /* No upward extend from exactly 0: a programmatic scroll
         * to the top (layout switch, jump, restore) fires check()
         * while the list is still in flux, and the prepend then
         * captures a stale scrollHeight baseline — the compensation
         * lands a page early (seen 2026-11-26: layout switch to
         * Translation on pg 400 landed on 29:30 p399, scrollTop
         * 1982). At 0 there is nowhere further up to go, so the
         * preload simply waits for the first real scroll, when the
         * list has settled and the compensation is exact. */
        /* ... and not from the restore's own landing position: the
         * restore scrolls the saved ayah to RESTORE_TOP_PX below
         * the container top, so a page-top ayah lands at a small
         * scrollTop and the synthetic scroll after the restore
         * window would prepend the previous page — briefly showing
         * its tail (seen 2026-11-28: a Juz 30 restore showed
         * p581/77:23 for ~3s, and closing then saved the wrong page).
         * The preload can wait for a real scroll; once the user
         * scrolls, the guard lifts. "At the landing" means the user
         * has not scrolled since it — scrollTop alone cannot tell
         * that, because a font swap can move it by clamping (seen
         * 2026-11-28: a restore landed, the layout shrank, scrollTop
         * was clamped away from the landing value, and the prepend
         * fired off the drifted position). */
        const landing = restoreLandingScrollTopRef.current;
        const atLanding =
          landing !== null &&
          (Math.abs(mainEl.scrollTop - landing) <= 4 ||
            lastUserScrollRef.current <= restoreLandedAtRef.current);
        /* DIRECTION GATE (2026-11-29 first-touch fix): the upward
         * branch is a PRELOAD — the previous page is only needed
         * when the user scrolls UP toward it. The old branch fired
         * on scroll POSITION alone, so the first scroll DOWN from
         * a page-top landing (0 < scrollTop < 400) armed a prepend
         * mid-drag, and its compensation then erased the user's
         * own downward scroll. Arm only while moving up, or while
         * stationary with no gesture for ~500 ms (a settled
         * viewport — the fetch then starts with no scroll in
         * flight, and the compensation is exact even if the user
         * starts scrolling again mid-fetch). */
        const prevTop = lastCheckScrollTopRef.current;
        const scrollingDown = prevTop !== null && mainEl.scrollTop > prevTop + 4;
        const scrollingUp = prevTop !== null && mainEl.scrollTop < prevTop - 4;
        const stationary =
          prevTop !== null && Math.abs(mainEl.scrollTop - prevTop) <= 4;
        const quiet = Date.now() - lastUserScrollRef.current > 500;
        const mayPrepend =
          !scrollingDown &&
          (scrollingUp || (stationary && quiet) || prevTop === null);
        if (!restoringRef.current && !atLanding && mayPrepend)
          extend(range.start - 1);
      }
      const prevCheckTop = lastCheckScrollTopRef.current;
      if (prevCheckTop !== null && Math.abs(mainEl.scrollTop - prevCheckTop) > 24) {
        const dir = mainEl.scrollTop > prevCheckTop ? 1 : -1;
        if (dir !== scrollDirRef.current && Math.abs(mainEl.scrollTop-prevCheckTop)>32) {
          scrollDirRef.current = dir as 1 | -1;
          setScrollDir(dir as 1 | -1);
        }
      }
      lastCheckScrollTopRef.current = mainEl.scrollTop;
    };
    const onScroll = () => {
      if (programmaticScrollRef.current) {
        programmaticScrollRef.current = false;
        return;
      }
      /* Observed position (2026-11-29 jump-back fix, S2): every
       * real scroll event — gesture, momentum, or clamp — records
       * where the viewport actually is. verifyLanding used to read
       * this; it now reads the live scrollTop instead (2026-11-29
       * WebKit follow-up — this ref is stale on iOS, where scroll
       * events are deferred during momentum scrolling). The stamp
       * is kept as the last observed position. */
      lastObservedScrollTopRef.current = mainEl.scrollTop;
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(check);
    };
    // "The user scrolled" means a real gesture, tracked here — NOT
    // a scroll event. A scroll event cannot tell the user from a
    // layout shift: the browser fires a TRUSTED scroll event ~70ms
    // after every programmatic restore landing (measured live
    // 2026-11-28: trusted scroll, scrollTop unchanged, zero
    // gestures), and a font swap that clamps scrollTop fires one
    // too — so the old isTrusted signal told verifyLanding the user
    // had scrolled away exactly when the layout had shifted, and
    // the re-land was refused (29:1 stuck at 444/28:88, 20:3,
    // 78:40, 9:94 — all stuck restores on aa48300). Only wheel /
    // touch / pointer / scroll-key gestures move lastUserScrollRef,
    // so a layout shift can no longer block the verification from
    // re-landing (see verifyLanding) or unblock the upward preload
    // off the restore landing (see check()). (The follow-the-word
    // 2s gate below reads the same ref: a layout shift no longer
    // suppresses it either.)
    const markUserScroll = () => {
      /* A gesture while the reader is hidden for a landing (sheet
       * jump fetching its pages) is a swipe at a blank screen, not
       * a deliberate scroll away — stamping it cancelled the
       * landing and revealed the page top with the previous
       * surah's tail (Mehran, 2026-12-26: Al-Kahf selected, header
       * Al-Kahf, Al-Isra tail shown). Only gestures on the visible
       * reader count as the user taking the position. */
      if (restoreHidingRef.current) return;
      lastUserScrollRef.current = Date.now();
    };
    const onKeyScroll = (e: KeyboardEvent) => {
      if (
        !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)
      )
        return;
      const t = e.target as Node | null;
      if (t && (t === mainEl || mainEl.contains(t) || t === document.body || t === document.documentElement))
        markUserScroll();
    };
    /* First-touch fix (2026-11-29): track whether a touch or
     * pointer currently owns the scroll, so the prepend
     * compensation never issues its write mid-gesture and
     * verifyLanding never re-lands under a finger. touchend also
     * stamps the moment the finger left — the settle check waits
     * ~150 ms past it for the momentum tail. */
    const onTouchStart = () => {
      touchActiveRef.current = true;
      markUserScroll();
    };
    const onTouchEnd = () => {
      touchActiveRef.current = false;
      lastTouchEndRef.current = Date.now();
      markUserScroll();
    };
    const onPointerDown = () => {
      pointerDownRef.current = true;
      markUserScroll();
    };
    const onPointerUp = () => {
      pointerDownRef.current = false;
    };
    mainEl.addEventListener('scroll', onScroll, { passive: true });
    mainEl.addEventListener('wheel', markUserScroll, { passive: true });
    mainEl.addEventListener('touchstart', onTouchStart, { passive: true });
    mainEl.addEventListener('touchmove', markUserScroll, { passive: true });
    mainEl.addEventListener('touchend', onTouchEnd, { passive: true });
    mainEl.addEventListener('touchcancel', onTouchEnd, { passive: true });
    mainEl.addEventListener('pointerdown', onPointerDown);
    mainEl.addEventListener('pointerup', onPointerUp);
    mainEl.addEventListener('pointercancel', onPointerUp);
    document.addEventListener('keydown', onKeyScroll);
    check();
    return () => {
      observer?.disconnect();
      mainEl.removeEventListener('scroll', onScroll);
      mainEl.removeEventListener('wheel', markUserScroll);
      mainEl.removeEventListener('touchstart', onTouchStart);
      mainEl.removeEventListener('touchmove', markUserScroll);
      mainEl.removeEventListener('touchend', onTouchEnd);
      mainEl.removeEventListener('touchcancel', onTouchEnd);
      mainEl.removeEventListener('pointerdown', onPointerDown);
      mainEl.removeEventListener('pointerup', onPointerUp);
      mainEl.removeEventListener('pointercancel', onPointerUp);
      document.removeEventListener('keydown', onKeyScroll);
      cancelAnimationFrame(rafId);
    };
  }, [layoutMode, textRange, fetchPage, scheduleSave]);

  /* Prepending a page above the viewport must not move the text
   * the user is reading: once the new page's verses render, shift
   * the scroll position down by exactly the height they added.
   * The ref is consumed ONLY when a prepend actually landed
   * (delta > 0): the range change itself re-renders textPages with
   * the new page still unfetched, and consuming the ref on that
   * no-op run lost the shift — the viewport then stayed at the top
   * and showed the prepended page instead of the one the user was
   * on (seen 2026-11-26 in Translation mode, where a tall page
   * makes the upward branch fire first on a ChapterSheet jump).
   * A LAYOUT effect (2026-11-29 jump-back fix, S4): as a passive
   * effect this ran after paint, so for a frame the viewport
   * showed the prepended previous page — a jump up — before
   * snapping back. In the same commit as the prepend render, the
   * shift applies before paint.
   * ANCHOR-BASED (2026-11-29, mechanism hardening): the shift is
   * how far the anchor ayah captured at prepend time moved — i.e.
   * only height added ABOVE the viewport. The old scrollHeight
   * delta also swallowed height appended BELOW the viewport in
   * the same commit (the landing grow branch appends end + 1
   * without checking pendingPrependRef), which jumped the view a
   * whole page. The scrollHeight delta stays only as a fallback
   * when the anchor element cannot be found.
   * FIRST-TOUCH FIX (2026-11-29): two corrections to the 20dbd83
   * (b) formula, which subtracted ALL scrollTop movement since
   * arming as "browser-applied" — on iOS 27.2.1 that movement is
   * the user's own downward scroll during the slow prepend fetch,
   * so the compensation landed at the arm-time view and erased
   * it (jump UP by exactly the scrolled distance).
   * (1) `applied` counts ONLY browser-applied movement. The
   * browser's anchoring shift is all-or-nothing — 0 when
   * [overflow-anchor:none] is honoured (iOS 27.2.1, Safari 18+),
   * or the full inserted height H on engines that ignore the
   * property — while the user's scroll in the ≤ 1-frame window
   * since the sampler's last sample is far smaller than H/2.
   * So the jump from the sampler's last pre-insertion sample to
   * the scrollTop at insertion is classified: nearer H means the
   * browser shifted it, nearer 0 means it did not. The user's
   * scrolling — before, during, and after the fetch — is never
   * subtracted, so the shift is exactly H and the current view
   * is preserved.
   * (2) The write itself is never issued while a touch owns the
   * scroll or momentum is in flight: on iOS a programmatic
   * scrollTop write then is silently dropped or overridden by
   * the fling, and the old code cleared the refs BEFORE writing,
   * so a dropped write left the view a page up with no second
   * chance. The compensation is now held in
   * pendingCompensationRef until the scroll settles, issued via
   * scrollTo({ behavior: 'instant' }) — the WebKit path that
   * halts in-flight momentum — and verified by a read-back with
   * bounded retries. The refs are cleared only after the write
   * is verified (or the retry budget is spent). */
  useLayoutEffect(() => {
    const mainEl = containerRef.current;
    const before = pendingPrependRef.current;
    if (!mainEl || before === null) return;
    /* Whether the prepended page has actually rendered: the range
     * change re-renders textPages once with the new page still
     * unfetched, and acting on that no-op run would lose the
     * shift. Only proceed once the page's verses are in the DOM. */
    const prependedPage = textRangeRef.current?.start;
    const pageHasRendered =
      prependedPage != null && textPages.some((pg) => pg.page === prependedPage);
    if (!pageHasRendered) return;
    /* Height inserted above the viewport: how far the arm-time
     * anchor ayah moved in document coordinates (absolute — the
     * user's scrolling cannot change it). The scrollHeight delta
     * stays only as a fallback when the anchor element is gone. */
    const anchor = prependAnchorRef.current;
    let inserted = 0;
    if (anchor) {
      const el = mainEl.querySelector(
        `[data-verse-key="${anchor.key}"]`,
      ) as HTMLElement | null;
      if (el) {
        inserted =
          el.getBoundingClientRect().top -
          mainEl.getBoundingClientRect().top +
          mainEl.scrollTop -
          anchor.top;
      } else {
        /* Anchor element gone (range reset mid-prepend): fall
         * through to the scrollHeight fallback below. */
        inserted = mainEl.scrollHeight - before;
      }
    } else {
      inserted = mainEl.scrollHeight - before;
    }
    if (inserted <= 0) {
      clearPrependState();
      return;
    }
    /* Classify the browser's own anchoring shift, once, on the
     * commit that inserts the page. This layout effect runs in
     * that commit, before any post-insertion animation frame, so
     * the sampler's last sample is still pre-insertion: the jump
     * from it to the current scrollTop is the browser's shift
     * plus at most one frame of user scroll. (If the sampler
     * never ticked — a cached fetch resolving in the same frame
     * as the arm — the arm-time scrollTop is the baseline, and
     * the jump is the browser's shift exactly.) */
    if (prependBrowserAppliedRef.current === null) {
      const baseline =
        prependSampledScrollTopRef.current ?? prependScrollTopAtArmRef.current;
      const jump = baseline === null ? 0 : mainEl.scrollTop - baseline;
      prependBrowserAppliedRef.current = jump > inserted / 2 ? inserted : 0;
    }
    const applied = prependBrowserAppliedRef.current ?? 0;
    const delta = inserted - applied;
    if (delta <= 0) {
      clearPrependState();
      return;
    }
    /* A later textPages change (e.g. the landing grow branch
     * appending below) re-runs this effect with the same delta —
     * the watcher already owns the write, so do not re-arm it. */
    if (pendingCompensationRef.current) return;
    pendingCompensationRef.current = { delta, waitsLeft: 30, writesLeft: 3 };
    /* Chromium: write now, in this layout effect before paint,
     * even mid-gesture — deferring it was the upward wobble
     * (inserted page pushes text down ~616px, snap back on
     * settle). Other engines insert only once settled (held
     * insertion in extend), so this branch is already quiet
     * there; the deadline path still defers as before. */
    if (syncCompensation() || isCompensationSettled())
      attemptCompensationWrite();
    else scheduleCompensationAttempt();
  }, [textPages]);

  /* Re-anchor after a font swap (2026-11-29 WebKit follow-up,
   * item e): all Arabic fonts are font-display: swap, so on a
   * cold cache the fallback serif paints first and the swap
   * changes line heights — growth above the viewport pushes the
   * reading position down with scrollTop unchanged, a silent jump
   * UP with no scroll event and no compensation anywhere. A
   * ResizeObserver on the scroll content watches for exactly that
   * shape: scrollHeight changes while scrollTop and the loaded
   * pages do not. The existing fonts.ready hook stays
   * landing-scoped (it re-verifies the restore); this covers every
   * later swap, in any mode the user is reading in. Guards: never
   * during a restore (the landing owns the position), never within
   * 1s of a user gesture (a finger may be down with scrollTop
   * momentarily unchanged), never across a range/data change (new
   * baseline instead). Setting scrollTop cannot resize the
   * content, so the observer cannot loop. */
  useEffect(() => {
    if (!isContinuous) return;
    const mainEl = containerRef.current;
    if (!mainEl || typeof ResizeObserver === 'undefined') return;
    const content = mainEl.firstElementChild as HTMLElement | null;
    if (!content) return;
    const snapshot = () => {
      const topmost = topmostAyahIn(mainEl);
      const key =
        topmost && typeof topmost.dataset.verseKey === 'string'
          ? topmost.dataset.verseKey
          : '';
      return {
        key,
        viewportTop: topmost
          ? topmost.getBoundingClientRect().top - mainEl.getBoundingClientRect().top
          : 0,
        scrollHeight: mainEl.scrollHeight,
        scrollTop: mainEl.scrollTop,
        pages: textPagesRef.current,
      };
    };
    const ro = new ResizeObserver(() => {
      // A restore landing owns the position; the landing-scoped
      // fonts.ready hook re-verifies it instead.
      if (restoringRef.current || pendingRestoreRef.current) {
        fontAnchorRef.current = snapshot();
        return;
      }
      // A finger may be down with scrollTop momentarily unchanged;
      // never re-anchor into a live gesture.
      if (Date.now() - lastUserScrollRef.current < 1000) {
        fontAnchorRef.current = snapshot();
        return;
      }
      const snap = fontAnchorRef.current;
      const cur = snapshot();
      if (!snap || !snap.key) {
        fontAnchorRef.current = cur;
        return;
      }
      // Range or data changed: a new baseline, not a shift.
      if (snap.pages !== cur.pages) {
        fontAnchorRef.current = cur;
        return;
      }
      // No height change, or the viewport moved: new baseline.
      if (cur.scrollHeight === snap.scrollHeight || cur.scrollTop !== snap.scrollTop) {
        fontAnchorRef.current = cur;
        return;
      }
      // scrollHeight moved with scrollTop and textPages unchanged:
      // the content shifted under a stationary viewport (font
      // swap). Put the recorded topmost ayah back where it was.
      const el = mainEl.querySelector(
        `[data-verse-key="${snap.key}"]`,
      ) as HTMLElement | null;
      if (!el) {
        fontAnchorRef.current = cur;
        return;
      }
      const docTop =
        el.getBoundingClientRect().top -
        mainEl.getBoundingClientRect().top +
        mainEl.scrollTop;
      const desired = Math.max(
        0,
        Math.min(docTop - snap.viewportTop, mainEl.scrollHeight - mainEl.clientHeight),
      );
      if (Math.abs(desired - mainEl.scrollTop) > 1) mainEl.scrollTop = desired;
      // Re-measure after the shift: the recorded viewport position
      // is the intended one unless the clamp moved it.
      fontAnchorRef.current = {
        key: snap.key,
        viewportTop:
          el.getBoundingClientRect().top - mainEl.getBoundingClientRect().top,
        scrollHeight: mainEl.scrollHeight,
        scrollTop: mainEl.scrollTop,
        pages: cur.pages,
      };
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [isContinuous]);

  /* Follow the lit word in continuous modes: during Listen the
   * view follows the recitation; during a mic take it follows only
   * while the user has not scrolled themselves in the last 2 s, so
   * it never fights a deliberate scroll. Book mode needs none of
   * this — the whole page is always in view. */
  useEffect(() => {
    if (!isContinuous) return;
    const key = latestLitKeyRef.current;
    if (!key) return;
    const isPlayback = playStateRef.current === 'playing' || playStateRef.current === 'paused';
    const isTake = micStateRef.current === 'recording';
    if (!isPlayback && !isTake) return;
    if (isTake && !isPlayback && Date.now() - lastUserScrollRef.current < 2000) return;
    /* (2026-11-29 first-touch fix) During Listen playback the
     * follow scroll must not fight a live drag either: refuse
     * while a touch owns the scroll or within 1 s of the last
     * gesture (the momentum tail — no touch event fires then, so
     * the timestamp is the only signal). The next lit word
     * re-runs the effect, so following resumes once the user is
     * still; with no recent gesture the gate passes and playback
     * follows exactly as before. */
    if (
      isPlayback &&
      (touchActiveRef.current ||
        Date.now() - lastUserScrollRef.current < 1000)
    )
      return;
    // The lit word's ayah: a word can cover two engine tokens and
    // the span id only carries the first key, so the ayah is the
    // reliable anchor — the lit word is inside it.
    const [s, a] = key.split(':');
    const el = document.querySelector(`[data-verse-key="${s}:${a}"]`);
    const mainEl = containerRef.current;
    if (!el || !mainEl) return;
    const r = el.getBoundingClientRect();
    const m = mainEl.getBoundingClientRect();
    if (r.top < m.top + 80 || r.bottom > m.bottom - 24) {
      programmaticScrollRef.current = true;
      el.scrollIntoView({ block: 'center' });
    }
  }, [playingWordKey, highlightedWords, mistakeMap, layoutMode]);

  /* v1.45 mic banner placement: in the continuous (flow) reader the
   * collapsed pill lives in the reader toolbar's left corner — it
   * replaces the Listening + Play buttons while a take is live, so
   * it never floats over the Quran text. One-page and immersive
   * keep the pill in the mic dock above the footer. The same pill
   * element serves both spots; only one renders at a time. */
  const micPill = micState === 'recording' ? (
    <MicBannerPill
      monitor={monitor}
      paused={micPaused}
      active={micState === 'recording'}
      floorDbRef={floorDbRef}
      voiceDetectedRef={voiceDetectedRef}
      timerText={micTimerText}
      speaking={silero.uiState === 'speaking'}
      onPauseResume={() => void (micPaused ? resumeTake() : pauseTake())}
      onRetry={() => void retryMic()}
      onExpand={() => setMicExpanded(true)}
    />
  ) : null;
  const micPillInToolbar =
    micState === 'recording' && isContinuous && !immersive && !isOnePage;

  /* Page header row (whole-page reference): surah name left, Play +
   * Juz / Hizb right. Shared by the track columns (each column shows
   * its own page's meta) and by the continuous modes (pillMeta) —
   * in the continuous modes it renders in the fixed strip above
   * <main> (see the return JSX), so the Play button stays reachable
   * mid-page instead of scrolling away with the list.
   * Only the current column carries the fit-check ref and the Play
   * button's testid — the side columns are inert. */
  const renderHeaderRow = (
    hm: { surahName: string; juz: number; hizb: number },
    isCurrent: boolean,
    showTextSize = false,
  ) => (
    <div data-reader-tools={isOnePage ? 'single' : 'flow'} className="flex items-center justify-between gap-2 px-2 pb-1">
      {/* v1.23 (Mehran: blank space at the bottom in one-page):
          Previous/Next live in this strip's empty left side
          instead of their own 53px nav row under the page, so
          <main> — and the fitted page — grow by that row. Same
          buttons, same testids, same jumpToPage. */}
      {isOnePage && isCurrent ? (
        <span className="flex items-center gap-2">
          <button
            type="button"
            aria-label={t('reader.prevPage')} data-testid="reader-prev-page"
            disabled={page <= 1}
            onClick={() => jumpToPage(page - 1)}
            className="hit-48 flex h-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white px-2.5 text-[13px] font-semibold shadow-sm disabled:opacity-40"
            style={{ color: INK }}
          >
            {t('surah.previous')}
          </button>
          <button
            type="button"
            aria-label={t('reader.nextPage')} data-testid="reader-next-page"
            disabled={page >= totalPages}
            onClick={() => jumpToPage(page + 1)}
            className="hit-48 flex h-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white px-2.5 text-[13px] font-semibold shadow-sm disabled:opacity-40"
            style={{ color: INK }}
          >
            {t('common.next')}
          </button>
        </span>
      ) : (
        <span />
      )}
      <span className="flex items-center gap-3">
        {micPillInToolbar && isCurrent ? (
          micPill
        ) : (
          <>
        {/* v1.36 tap-to-LISTEN green on/off button: ON = tap
            anywhere on the page and the qari starts from there;
            OFF = taps never start listening. Never the mic. */}
        {isCurrent && (
          <button
            type="button"
            aria-label={t('reader.tapListen')}
            aria-pressed={tapListen}
            title={t('reader.tapListenHint')}
            data-testid="reader-tap-listen"
            data-tap-listen={tapListen ? 'on' : 'off'}
            onClick={toggleTapListen}
            className="hit-48 flex h-8 items-center justify-center gap-1.5 rounded-full border px-2.5 text-[12px] font-bold shadow-sm"
            style={
              tapListen
                ? { backgroundColor: '#15803D', borderColor: '#15803D', color: '#FFFFFF' }
                : { backgroundColor: 'var(--reader-card)', borderColor: '#D1D5DB', color: INK }
            }
          >
            <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: tapListen ? '#FFFFFF' : '#9CA3AF' }} />
            {tapListen ? t('reader.tapListenOn') : t('reader.tapListenOff')}
          </button>
        )}
        {/* Phase 7 — Listen: play this surah's recitation (Mishary
            Alafasy); the words light up green as they sound. Tap
            again to pause, tap once more to resume; a page turn
            stops it. */}
        <button
          type="button"
          aria-label={
            playState === 'playing'
              ? t('reader.pauseRecitation')
              : playState === 'paused'
                ? t('reader.resumeRecitation')
                : playState === 'loading'
                  ? t('reader.loadingRecitationAudio')
                  : t('reader.playSurahRecitation').replace('{name}', hm.surahName)
          }
          aria-pressed={playState === 'playing'}
          data-testid={isCurrent ? 'reader-play-button' : undefined}
          data-play-state={isCurrent ? playState : undefined}
          onClick={togglePlayback}
          className="hit-48 flex h-8 w-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white shadow-sm"
          style={
            playState === 'playing'
              ? { backgroundColor: '#15803D', borderColor: '#15803D' }
              : undefined
          }
        >
          {playState === 'playing' ? (
            <IconPauseSmall />
          ) : playState === 'loading' ? (
            <IconPlaySpinner />
          ) : (
            <IconPlaySmall />
          )}
        </button>
          </>
        )}
        {/* Page zoom (A− / Fit / A+) — v1.19 one Fit control;
            these scale the whole
            printed page, never a font size, so lines cannot reflow.
            Only in the Mushaf Page layout. */}
        {showTextSize && (
          <>
            <button
              type="button"
              aria-label={t('reader.zoomOut')}
              data-testid="mushaf-zoom-out"
              onClick={() => applyMushafZoom(mushafZoom / 1.25)}
              disabled={mushafZoom <= 0.5}
              className="hit-48 flex h-8 w-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white text-[15px] font-bold shadow-sm disabled:opacity-40"
              style={{ color: INK }}
            >
              A−
            </button>
            <button
              type="button"
              aria-label={t('reader.fitAria')}
              data-testid="mushaf-fit"
              onClick={fitFillWidth}
              className="hit-48 flex h-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white px-2.5 text-[13px] font-bold shadow-sm"
              style={{ color: INK }}
            >
              {t('deep.fit')}
            </button>
            <button
              type="button"
              aria-label={t('reader.zoomIn')}
              data-testid="mushaf-zoom-in"
              onClick={() => applyMushafZoom(mushafZoom * 1.25)}
              disabled={mushafZoom >= 3}
              className="hit-48 flex h-8 w-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white text-[17px] font-bold shadow-sm disabled:opacity-40"
              style={{ color: INK }}
            >
              A+
            </button>
          </>
        )}
      </span>
    </div>
  );

  /* One column of the page-turn track (2026-11-25 second
   * refinement): the header row for that page's meta, the Book page
   * content, and the page number pinned to the bottom-right by
   * mt-auto. The track is Book-only since 2026-11-26 (Part 2):
   * Translation left the track for the continuous scroll, so this
   * column always renders ReaderPage. The column's own design width
   * and scale are computed per page, so an adjacent page is already
   * laid out at full size before the drag reveals it — and its own
   * fit shrink is already final too (third refinement), so the
   * commit changes nothing. Off-screen columns are inert (their
   * buttons are not focusable or clickable) and carry
   * data-track-page so a deploy can be proven live by the
   * attribute's presence. Each column's zoom wrapper carries
   * data-frame-page so the per-page fit check can find it. */
  const renderPageColumn = (n: number, isCurrent: boolean) => {
    const pd = pagesEditionRef.current[n] === edition ? pages[n] : undefined;
    const colMeta = pd?.meta ?? data.meta;
    const dw = mushafDesignSpec(edition).designWidth;
    // Only 12px of the content width is held back (6px each side):
    // the text must occupy the full available space (2026-11-25
    // second refinement — the old 32px left a wide empty margin
    // around every page). The shrink is this page's own fit.
    const colScale = Math.max(0.3, Math.min(1, (contentWidth - 12) / dw));
    const zoom = colScale * (shrinks[n] ?? 1);
    const verses = pd?.verses ?? [];
    const tajweed = pd?.tajweed ?? {};
    return (
      <div
        data-track-page={n}
        inert={!isCurrent}
        className="flex min-h-full shrink-0 flex-col"
        style={{ width: contentWidth }}
      >
        {renderHeaderRow(colMeta, isCurrent)}
        <div data-frame-page={n} className="w-full" style={{ zoom }}>
          <ReaderPage
            key={n}
            page={n}
            verses={verses}
            tajweed={tajweed}
            edition={edition}
            tajweedOn={tajweedOn}
            hideVerses={hideVerses}
            revealedLines={revealedLinesFor(n)}
            onRevealLine={revealLineFor(n)}
            highlightedWords={highlightedForPage(n, verses)}
            mistakes={mistakesForPage(n, verses)}
            onMistakeWordClick={openMistakeTooltip}
            hideMarkers={hideMarkers}
            frequentMistakes={frequentMistakes}
            mistakeMarkingOn={mistakeMarkingOn}
            similarOn={similarOn}
            onRosetteClick={openTafsirSheet}
            onPlayFromVerse={playFromVerse}
            onPlayFromLineWord={playFromLineWord}
            onPlayWord={playWord}
          />
        </div>
        <div className="mt-auto flex justify-end px-2 pt-1">
          <span className="text-[15px]" style={{ color: INK }}>
            {n}
          </span>
        </div>
      </div>
    );
  };

  /* v1.15 fixed-layout geometry: fit scale maps the edition's design
   * width to the column; user zoom multiplies it. CSS zoom scales the
   * whole page as one object — layout inside never changes. */
  const mushafSpec = mushafDesignSpec(edition);
  /* Explicit scaled-container sizing (v1.16, lib/mushaf-zoom): the
   * inner content is exactly scaledW + gutters wide, the page sits
   * at a fixed left offset (centred only when it fits), so pan
   * reaches both horizontal edges and the full vertical extent —
   * nothing centred-oversized, nothing hidden behind chrome (the
   * scroll area is <main> between header strip and footer/banner
   * reserve). */
  const mushafBox = scaledBox(
    contentWidth,
    mushafSpec.designWidth,
    mushafFrameHeight(mushafSpec),
    mushafZoom,
    undefined,
    isOnePage
      ? fitOnePageScale(
          contentWidth,
          contentHeight,
          mushafSpec.designWidth,
          mushafFrameHeight(mushafSpec),
          undefined,
          ONE_PAGE_RESERVE_H,
        )
      : undefined,
  );
  const columnOffset = readerColumnOffset(containerWidth);
  const mushafScale = mushafBox.renderScale;
  const mushafVisualWidth = mushafBox.scaledW;
  const mushafInnerWidth = mushafBox.innerW;

  return (
    /* Root height is 100dvh ONLY — never add the 100vh height
       utility back. The 20dbd83 fallback backfired: Tailwind emits
       the 100vh rule AFTER the 100dvh rule in the served
       stylesheet, so 100vh wins over 100dvh. On iOS Chrome the
       visible viewport is ~90–100px shorter than 100vh with the
       omnibox + bottom toolbar expanded, so the 76px footer (green
       mic, Mistakes, Book button) sat below the fold — and the root
       is overflow-hidden, so it could never scroll back into view
       (2026-11-29: features gone on iPhone Chrome only; Safari /
       Android / desktop were fine). dvh is supported on every
       modern browser incl. his iOS 27.2.1; no fallback is needed.
       Class order in className does NOT decide this — only
       stylesheet order does. (Note: do not write the 100vh
       utility's class name in this comment — Tailwind scans raw
       file text, so the token alone would re-emit the rule.) */
    <div className="reader-root-safe flex w-full flex-col overflow-hidden" style={{ height: '100svh', backgroundColor: PAGE_BG, ...(immersive ? { paddingBottom: 0 } : null) }}>
      {/* Top navigation bar — raised above the chapter-sheet overlay
          while the sheet is open, so the top bar stays undimmed. */}
      {!immersive && (
      <header
        className={`reader-header-safe relative flex shrink-0 items-center gap-2 border-b border-[#E8E8E4] py-2.5 ${openModal === 'sheet' ? 'z-50' : ''}`}
        style={{ backgroundColor: PAGE_BG, paddingInline: columnOffset + 12, ...(restoreHiding ? { visibility: 'hidden' as const } : null) }}
      >
        <button
          type="button"
          aria-label={t('rb.dash.tabDashboard')}
          onClick={() => { setDashboardTab(null); setOpenModal('dashboard'); }}
          className="hit-48-40 flex h-10 w-10 shrink-0 items-center justify-center"
        >
          <IconMenu />
        </button>
        <div className="flex min-w-0 flex-1 items-center rounded-2xl border border-hairline bg-card px-3.5 py-1.5">
          <button
            type="button"
            aria-label={t('rb.list.juzSurahLists')}
            onClick={() => setOpenModal('sheet')}
            className="min-w-0 flex-1 text-start"
          >
            <p className="truncate text-[15px] font-semibold leading-tight" style={{ color: INK }}>
              {pillMeta.surahName}
            </p>
            <p className="truncate text-[12px] leading-tight" style={{ color: MUTED }}>
              {t('sheet.kindPage')} <bdi>{pillMeta.page}</bdi> · {t('shared.juz')} <bdi>{pillMeta.juz}</bdi> · {t('sheet.kindHizb')} <bdi>{pillMeta.hizb}</bdi>
            </p>
          </button>
          <button
            type="button"
            aria-label={bookmarked ? t('reader.removeBookmarkPage') : t('reader.bookmarkPage')}
            aria-pressed={bookmarked}
            onClick={toggleBookmark}
            className="hit-48-24 ml-3 shrink-0"
          >
            <IconBookmark filled={bookmarked} />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            aria-label={t('common.search')}
            onClick={openSearch}
            className="hit-48-36 flex h-9 w-9 items-center justify-center"
          >
            <IconSearch />
          </button>
          <button
            type="button"
            aria-label={t('reader.gifts')}
            onClick={() => setOpenModal('gift')}
            className="hit-48-36 flex h-9 w-9 items-center justify-center"
          >
            <IconGift />
          </button>
          <button
            type="button"
            aria-label={t('set.title')}
            onClick={() => {
              // The gear opens Settings at the main screen (no seed).
              setSettingsSeed(null);
              setSettingsStack([]);
              settingsExpectRef.current = '';
              setOpenModal('settings');
            }}
            className="hit-48-36 flex h-9 w-9 items-center justify-center"
          >
            <IconGear />
          </button>
        </div>
      </header>
      )}

      {/* WORD PLAY TIP (2026-11-27): one-time, dismissible — the
          only affordance for the new word feature. It names ONLY
          the press-and-hold word gesture; tap-to-play stays
          undiscoverable by design. */}
      {showWordTip && !immersive && (
        <div
          data-testid="word-tip"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E8E8E4] py-2"
          style={{ backgroundColor: PAGE_BG, paddingInline: columnOffset + 12, ...(restoreHiding ? { visibility: 'hidden' as const } : null) }}
        >
          <p className="text-[13px] leading-snug" style={{ color: MUTED }}>
            {t('reader.tipHoldWord')}
          </p>
          <button
            type="button"
            aria-label={t('reader.dismissTip')}
            onClick={() => setShowWordTip(false)}
            className="flex min-h-11 shrink-0 items-center px-2 text-[13px] font-semibold"
            style={{ color: INK }}
          >
            {t('reader.gotIt')}
          </button>
        </div>
      )}

      {/* PLAY REACHABLE MID-PAGE (2026-11-27): in the continuous
          modes (Quran Text, Translation) this header row — with the
          Play button — used to live at the top of the scrollable
          list inside <main>, so mid-page it scrolled off-screen and
          Play could only be reached by scrolling back up (the only
          mid-page path was bottom-bar Practice Mode → Listen). It
          now sits in this fixed strip above <main>, so the SAME Play
          button (same togglePlayback, same startPlayback that slices
          the queue from the topmost visible ayah) stays visible and
          tappable at any scroll position. Book needs none of this:
          the whole page fits the viewport, so its per-column header
          Play is always in view. The playError moves up here too,
          so a failed Play is seen mid-page instead of scrolling away
          with the list. No new button, no new player, no colour or
          copy change. */}
      {(isContinuous || isOnePage) && !immersive && (
        <div
          className="shrink-0 border-b border-[#E8E8E4] pt-2"
          style={{ backgroundColor: PAGE_BG, ...(restoreHiding ? { visibility: 'hidden' as const } : null) }}
        >
          <div style={{ width: contentWidth, marginInline: 'auto' }}>
            {renderHeaderRow(pillMeta, true, layoutMode === 'text')}
          </div>
          {playError && (
            <p role="alert" data-testid="play-error" className="px-2 pb-1 text-center text-[13px] leading-snug" style={{ color: 'var(--reader-danger)' }}>
              {playError}
            </p>
          )}
        </div>
      )}

      {/* Printed-page status (v1.18): in-flow strip OUTSIDE the
          page frame — shrinks measured <main>, never overlaps
          Quran text. */}
      {!immersive && layoutMode === 'text' && (
        <MushafStatusStrip status={pageStatus} />
      )}

      {/* Mushaf page (swipe area) */}
      <main
        ref={containerRef}
        data-restore-hidden={restoreHiding || undefined}
        style={{
          ...(restoreHiding ? { visibility: 'hidden' as const } : null),
          /* v1.12 immersive: header unmounts, so without this the
             page attaches to the very top under the status bar
             (Mehran's phone). The scroll container keeps the
             safe-area top inset as its top padding instead. */
          ...(immersive ? { paddingTop: 'var(--sat)' } : null),
        }}
        // [overflow-anchor:none] (2026-11-27): the reader compensates
        // a prepended page itself — the compensation effect shifts
        // scrollTop down by exactly the height the new page added,
        // so the ayah in view stays put. The browser's native scroll
        // anchoring (on by default) does the SAME shift again at
        // layout time, so the viewport jumped a whole extra page
        // height on every upward extension (measured live: scroll
        // up 240px after a restore landed scrollTop +1993/+2458px,
        // topmost 18:54 -> 18:61/18:65 — exactly one prepended page
        // too far). Disabling anchoring here leaves the manual
        // compensation as the single adjustment; appends below the
        // viewport never needed anchoring.
        data-mushaf-zoom={layoutMode === 'text' ? mushafZoom : undefined}
        onDoubleClick={(e) => {
          if (layoutMode !== 'text') return;
          if (Date.now() - doubleTapToggleAtRef.current < 600) return;
          suppressWordTaps(450);
          applyMushafZoom(mushafZoom > 1 ? 1 : 2, e.clientX, e.clientY);
        }}
        className={`ili-scroll relative min-h-0 flex-1 select-none overflow-y-auto [overflow-anchor:none] ${layoutMode === 'text' ? `overflow-x-auto ${immersive && mushafVisualWidth <= contentWidth + 1 ? '[touch-action:pan-y]' : '[touch-action:pan-x_pan-y]'}` : 'overflow-x-clip [touch-action:pan-y]'}`}
        onPointerDown={(e) => {
          tapDownRef.current = { t: Date.now(), x: e.clientX, y: e.clientY };
          onPointerDown(e);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => {
          onPointerUp(e);
          if (layoutMode !== 'text') return;
          const down = tapDownRef.current;
          tapDownRef.current = null;
          if (!down) return;
          const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
          if (moved > 12 || Date.now() - down.t > 300) {
            lastTapRef.current = null;
            return;
          }
          const now = Date.now();
          const last = lastTapRef.current;
          if (last && now - last.t < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 40) {
            lastTapRef.current = null;
            doubleTapToggleAtRef.current = now;
            suppressWordTaps(450);
            applyMushafZoom(mushafZoom > 1 ? 1 : 2, e.clientX, e.clientY);
          } else {
            lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
          }
        }}
        onPointerCancel={() => {
          // A cancelled pointer (browser took the gesture, call
          // came in) is not a swipe release — never turn on it.
          dragRef.current.active = false;
          snapBack();
        }}
        onPointerDownCapture={immersiveTap.onPointerDownCapture}
        onPointerUpCapture={immersiveTap.onPointerUpCapture}
        onClickCapture={immersiveTap.onClickCapture}
      >
        <div
          data-mushaf-inner={layoutMode === 'text' ? '1' : undefined}
          className={`flex min-h-full flex-col justify-start pb-2 ${isContinuous || isOnePage ? 'pt-0' : 'pt-2'} ${layoutMode === 'text' ? (isContinuous || isOnePage ? '' : 'overflow-x-clip') : 'mx-auto w-full overflow-x-clip'}`}
          style={
            layoutMode === 'text'
              ? {
                  width: mushafInnerWidth,
                  // Centre the page column in the full-width <main>
                  // (auto margins collapse to 0 when zoomed wider
                  // than the container, so pan reaches both edges;
                  // on phones inner == container, Fit edge-to-edge).
                  marginInline: 'auto',
                  // v1.19 bottom clipping: the continuous list ends
                  // with scroll room >= toolbar + banner + safe
                  // area, so the last page's bottom line always
                  // scrolls clear of the fixed chrome. One-page
                  // instead reserves its attribution height in
                  // the fit scale (ONE_PAGE_RESERVE_H).
                  ...(isContinuous
                    ? { paddingBottom: CONTINUOUS_BOTTOM_SCROLL_SPACE }
                    : null),
                }
              : { maxWidth: contentWidth }
          }
        >
          {/* Book: a three-column track [page+1, page, page-1] in a
              content-width window. The track is translated by
              -contentWidth + offset, so the current page is centred
              at rest; during a drag it follows the finger 1:1, and
              on release it settles the short way to the snap point
              (see goToPage). The wrapper clips the off-screen
              columns (overflow-x-clip above). The continuous modes
              (Text, Translation) have no track — they scroll
              natively, one flow over the loaded page range. */}
          {isContinuous ? (
            <>
              {layoutMode === 'text' ? (
                <div data-mushaf-continuous className="flex flex-col items-start">
                  {textPages.map((pg) => {
                    /* Virtualised, pre-rendered ahead (v1.20): at
                     * most 4 pages mounted — visible-1..visible+2,
                     * so the next two pages are already rendered
                     * before they enter view and the previous page
                     * stays ready scrolling back. Upcoming page
                     * data is fetched ahead by the loaded-range
                     * extension (~2 viewport heights below).
                     * Window sized by
                     * measurement: 6 mounted pages made fling frame
                     * times worse in throttled QA, 4 improved them.
                     * The rest are
                     * exact-height placeholders carrying a page
                     * anchor, so scroll height/position and visible
                     * tracking stay stable, memory stays bounded,
                     * and mounting/unmounting never shifts layout
                     * (placeholder height == mounted height). */
                    const mounted =
                      scrollDir === 1
                        ? pg.page >= visiblePage - 1 && pg.page <= visiblePage + 2
                        : pg.page >= visiblePage - 2 && pg.page <= visiblePage + 1;
                    const frameVisualH = mushafFrameHeight(mushafSpec) * mushafScale;
                    return (
                      <section
                        key={pg.page}
                        data-mushaf-page={pg.page}
                        data-mounted={mounted ? '1' : undefined}
                        className="relative flex flex-col items-start pb-3"
                        style={{ width: mushafVisualWidth, marginLeft: mushafBox.offsetX }}
                      >
                        {/* Continuous-mode page separator (v1.18):
                            unambiguous boundary between pages. */}
                        <div
                          data-page-separator={pg.page}
                          className="flex w-full items-center gap-3 px-2 py-2"
                          aria-hidden="true"
                        >
                          <span className="h-px flex-1 bg-[#D8D8D2]" />
                          <span className="text-[12px] font-semibold" style={{ color: MUTED }}>
                            {t('chapter.pageN').replace('{n}',String(pg.page))}
                          </span>
                          <span className="h-px flex-1 bg-[#D8D8D2]" />
                        </div>
                        {mounted ? (
                          <div style={{ width: mushafVisualWidth, height: frameVisualH, flexShrink: 0, overflow: 'hidden', position: 'relative' }}>
                          <div
                            data-frame-page={pg.page}
                            style={{
                              width: mushafSpec.designWidth,
                              height: mushafFrameHeight(mushafSpec),
                              // Same aspect box as the placeholder below
                              // (explicit height above stays authoritative).
                              aspectRatio: `${mushafSpec.designWidth} / ${mushafFrameHeight(mushafSpec)}`,
                              flexShrink: 0,
                              zoom: String(mushafScale),
                            } as React.CSSProperties}
                          >
                            <ReaderPage
                              page={pg.page}
                              verses={pg.verses}
                              tajweed={pg.tajweed}
                              edition={edition}
                              tajweedOn={tajweedOn}
                              hideVerses={hideVerses}
                              revealedLines={revealedLinesFor(pg.page)}
                              onRevealLine={revealLineFor(pg.page)}
                              highlightedWords={highlightedForPage(pg.page, pg.verses)}
                              mistakes={mistakesForPage(pg.page, pg.verses)}
                              onMistakeWordClick={openMistakeTooltip}
                              hideMarkers={hideMarkers}
                              frequentMistakes={frequentMistakes}
                              mistakeMarkingOn={mistakeMarkingOn}
                              similarOn={similarOn}
                              onRosetteClick={openTafsirSheet}
                              onPlayFromVerse={playFromVerse}
                              onPlayFromLineWord={playFromLineWord}
                              onPlayWord={playWord}
                              showAyahAnchors
                              onPageStatus={
                                pg.page === visiblePage ? handlePageStatus : undefined
                              }
                            />
                          </div>
                          </div>
                        ) : (
                          <div
                            data-page-placeholder={pg.page}
                            className="relative bg-white"
                            style={{
                              width: mushafVisualWidth,
                              height: frameVisualH,
                              aspectRatio: `${mushafSpec.designWidth} / ${mushafFrameHeight(mushafSpec)}`,
                              flexShrink: 0,
                              boxSizing: 'border-box',
                              // v1.21 skeleton: page-like line bands
                              // (pure CSS, no extra DOM) instead of
                              // blank white on a fast fling.
                              backgroundImage:
                                'repeating-linear-gradient(to bottom, transparent 0, transparent 34px, rgba(0,0,0,0.055) 34px, rgba(0,0,0,0.055) 46px)',
                              backgroundPosition: 'center 18px',
                              backgroundSize: '88% 100%',
                              backgroundRepeat: 'no-repeat',
                              contain: 'layout paint',
                            }}
                          >
                            <div
                              data-text-ayah
                              data-surah={pg.meta.surahId}
                              data-page={pg.page}
                              data-juz={pg.meta.juz}
                              data-hizb={pg.meta.hizb}
                              data-verse-key={pg.verses[0]?.verse_key}
                              aria-hidden="true"
                              style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
                            />
                          </div>
                        )}
                        {/* v1.22 declutter: no second page number
                            under the frame — the separator above
                            already names the page. */}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <ReaderTranslationMode
                  pages={textPages}
                  hideVerses={hideVerses}
                  revealed={revealed}
                  onReveal={reveal}
                  highlightedWords={displayHighlightedWords}
                  mistakes={mistakeMap}
                  onMistakeWordClick={openMistakeTooltip}
                  translationId={translationId}
                  onRosetteClick={openTafsirSheet}
                  script={scriptForEdition(edition)}
                  tajweedOn={tajweedOn}
                  onPlayFromVerse={playFromVerse}
                  onPlayWord={playWord}
                />
              )}
            </>
          ) : isOnePage ? (
            /* One printed page (option; continuous is default): only the current
             * page mounted, fitted whole (page + number row)
             * inside measured <main> at zoom 1; zoom > 1 pans.
             * No separators, no neighbour pages peeking. */
            <section
              key={page}
              data-mushaf-page={page}
              data-one-page="1"
              className="ili-page-turn relative flex flex-col items-start"
              style={{
                width: mushafVisualWidth,
                marginInlineStart: mushafBox.offsetX,
                /* v1.23: when the fitted page is shorter than
                   <main> (fullscreen / tall phone, width-limited),
                   auto block margins centre it — the leftover
                   blank splits top/bottom instead of pooling
                   under the page. When zoomed taller than <main>
                   the auto margins collapse to 0, so pan still
                   reaches the first and last line. */
                marginTop: 'auto',
                marginBottom: 'auto',
              }}
            >
              <div
                data-frame-page={page}
                style={{
                  width: mushafSpec.designWidth,
                  height: mushafFrameHeight(mushafSpec),
                  zoom: String(mushafScale),
                } as React.CSSProperties}
              >
                <ReaderPage
                  page={page}
                  verses={data.verses}
                  tajweed={data.tajweed}
                  edition={edition}
                  tajweedOn={tajweedOn}
                  hideVerses={hideVerses}
                  revealedLines={revealedLinesFor(page)}
                  onRevealLine={revealLineFor(page)}
                  highlightedWords={highlightedForPage(page, data.verses)}
                  mistakes={mistakesForPage(page, data.verses)}
                  onMistakeWordClick={openMistakeTooltip}
                  hideMarkers={hideMarkers}
                  frequentMistakes={frequentMistakes}
                  mistakeMarkingOn={mistakeMarkingOn}
                  similarOn={similarOn}
                  onRosetteClick={openTafsirSheet}
                  onPlayFromVerse={playFromVerse}
                  onPlayFromLineWord={playFromLineWord}
                  onPlayWord={playWord}
                  showAyahAnchors
                  onPageStatus={handlePageStatus}
                />
              </div>
              <div className="flex w-full justify-end px-2 pt-1" style={{ height: 28 }}>
                <span className="text-[15px]" style={{ color: INK }}>{page}</span>
              </div>
            </section>
          ) : (
            <>
              {playError && (
                <p role="alert" data-testid="play-error" className="px-2 pb-1 text-center text-[13px] leading-snug" style={{ color: 'var(--reader-danger)' }}>
                  {playError}
                </p>
              )}
              <div
                className="flex min-h-full flex-1"
                style={{
                  width: `${3 * contentWidth}px`,
                  transform: `translateX(${-contentWidth + offset}px)`,
                  transition: animating ? 'transform 200ms ease-out' : 'none',
                }}
              >
                {renderPageColumn(page + 1, false)}
                {renderPageColumn(page, true)}
                {renderPageColumn(page - 1, false)}
              </div>
            </>
          )}
        </div>
      </main>

      {/* v1.23: no separate one-page prev/next row — the buttons
          moved into the header strip (renderHeaderRow), reclaiming
          53px of page height. */}

      {/* Bottom control bar (v1.11, Mehran): ONE compact row —
          Mistakes, book, eye, immersive, reset and the mic all the
          same 44px size in the same row. The mic used to be a 64px
          floating button whose dock added the banner reserve a
          second time, lifting it above the row over the Quran text
          with dead space below it. */}
      {!immersive && (
      <footer
        className="reader-footer-safe relative shrink-0 border-t border-[#EDEDEA]"
        style={{ backgroundColor: PAGE_BG, height: 'calc(60px + env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="safe-area-x flex h-full items-center gap-2 px-3">
          {/* Mistakes (Phase 5): the live count for this take — "2
              Mistakes" once the checker flags words, "Mistakes"
              when there are none. Red while the count is above 0. */}
          <button
            type="button"
            aria-label={
              mistakeCount > 0
                ? `${mistakeCount} ${t('rb.common.mistakes')}`
                : t('mistakes.recent')
            }
            data-testid="mistakes-button"
            onClick={() => {
              setMistakeTooltip(null);
              setOpenModal('mistakes');
            }}
            className="flex h-11 min-w-0 items-center truncate rounded-full border-[1.5px] bg-white px-4 text-[15px] font-bold shadow-sm"
            style={{
              borderColor: mistakeCount > 0 ? 'var(--reader-danger)' : INK,
              color: mistakeCount > 0 ? 'var(--reader-danger)' : INK,
            }}
          >
            {mistakeCount > 0 ? (<><span className="ili-count">{mistakeCount}</span><span className="ili-err-label">{t('rb.common.mistakes')}</span></>) : (<span className="ili-err-label">{t('rb.common.mistakes')}</span>)}
          </button>
          <button
            type="button"
            aria-label={t('set.mushafLayoutRow')}
            onClick={() => {
              // The book button opens the full Mushaf Layout screen
              // (Settings subtree, commit E) — the Phase 1 bottom
              // sheet is retired. Back returns to the reader.
              setSettingsSeed('mushafLayout');
              setSettingsStack(['mushafLayout']);
              settingsExpectRef.current = 'mushafLayout';
              setOpenModal('settings');
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[#D1D5DB] bg-white shadow-sm"
          >
            <IconBook />
          </button>
          <button
            type="button"
            aria-label={hideVerses ? t('reader.showVerses') : t('set.hideVerses')}
            aria-pressed={hideVerses}
            onClick={toggleHideVerses}
            className="flex h-11 w-11 items-center justify-center rounded-full border shadow-sm"
            style={{
              borderColor: hideVerses ? '#15803D' : '#D1D5DB',
              backgroundColor: hideVerses ? 'var(--reader-mint)' : 'var(--reader-card)',
            }}
          >
            <IconEyeOff />
          </button>
          <button
            type="button"
            aria-label={t('reader.immersive')}
            aria-pressed={immersive}
            data-testid="immersive-button"
            onClick={() => setImmersive(true)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#D1D5DB] bg-white shadow-sm"
            style={{ color: INK }}
          >
            <IconExpand className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label={t('reader.resetMarkers')}
            title={t('reader.resetMarkers')}
            data-testid="reset-markers-button"
            disabled={isLiveMicState(micState)}
            onClick={resetMicMarkers}
            className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#D1D5DB] bg-white shadow-sm disabled:opacity-40"
          >
            <IconReset />
          </button>
          <button
            type="button"
            aria-label={
              micState === 'recording'
                ? t('coach.stopReciting')
                : micState === 'loading'
                  ? t('reader.loadingModelShort')
                  : micState === 'processing'
                    ? t('reader.processingShort')
                    : t('common.recite')
            }
            aria-pressed={micState === 'recording'}
            data-mic-state={micState}
            data-mic-supported={micSupported}
            onClick={toggleMic}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-sm ${micState === 'recording' ? 'animate-pulse text-white' : 'text-[#102E26]'}`}
            style={
              micState === 'recording'
                ? {
                    background: 'linear-gradient(145deg,#d03b47,#9b1d2e)',
                    boxShadow: '0 0 0 3px rgba(201,50,57,.15)',
                  }
                : {
                    background: 'linear-gradient(145deg,#10815f,#074d3c)',
                    boxShadow: '0 3px 7px rgba(9,59,40,.19),inset 0 0 0 1px rgba(255,255,255,.17)',
                  }
            }
          >
            {micState === 'recording' ? (
              <IconStop />
            ) : micState === 'loading' || micState === 'processing' ? (
              <IconSpinner />
            ) : (
              <IconMic />
            )}
          </button>
        </div>
        {/* Mic (Phase 2: Tilawa on-device engine). Idle = mint + mic
            icon; recording = red, gently pulsing, stop square;
            loading / processing = spinner. A floating toast above the
            button reports the state and shows the recognised words as
            they arrive.
            v1.6 repair (BUG-2): this dock is as wide as its widest
            child — the "Your take" card is ~358px, so the dock box
            spans almost the whole footer width and used to swallow
            every tap on the Mistakes button underneath it (its own
            box has no handler, so the tap simply died). The dock
            itself now passes pointer events through; only its
            interactive children re-enable them. Non-interactive
            children (the toast) stay pass-through. */}
        <div className="mic-dock-safe pointer-events-none absolute flex flex-col items-end" style={{ right: columnOffset + 12 }}>
          {/* Live waveform + level (Phase 2): real mic data from the
              take's AnalyserNode copy — never an animation. Pause /
              Resume keep the same take; Retry starts again. The banner
              is collapsed by default (a 40px pill) so it never covers
              the page; expanding shows the full live card. */}
          {micState === 'recording' && (
            micExpanded ? (
              <div className="pointer-events-auto mb-3 max-h-[45vh] w-[min(360px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-[#E5E7EB] bg-white px-3 py-2 shadow-lg">
                <MicLiveFeedback
                  monitor={monitor}
                  paused={micPaused}
                  active={micState === 'recording'}
                  floorDbRef={floorDbRef}
                  voiceDetectedRef={voiceDetectedRef}
                />
                {/* Silence hint (Phase 3): "listening / paused" from
                    Silero VAD on the same audio Tilawa hears. Hint
                    only — it never stops the take. */}
                <SileroVadIndicator state={silero.uiState} pauseCount={silero.pauseCount} />
                <StudioBar active paused={micPaused} result={lastTakeResult}
                  currentKey={V150.cursor(latestLitKeyRef.current).k} readerHint150={(level,show)=>void V150.hint(latestLitKeyRef.current,level,studioHelpRef.current,show,t)}
                  hintPos={latestLitKeyRef.current ? Math.max(0,Number(latestLitKeyRef.current.split(':')[2]||1)-1) : 0}
                  onHint={(level)=>{ const k=latestLitKeyRef.current; if(k){const [ss,aa,ww]=k.split(':').map(Number); for(let d=0;d<(level>=5?20:level===4?3:1);d++) studioHelpRef.current.add(`${ss}:${aa}:${ww+1+d}`);} return ''; }}
                  warning={micWarningText}
                  onPause={pauseTake} onResume={resumeTake}
                  hidden={hideVerses} onToggleHide={toggleHideVerses} />
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void (micPaused ? resumeTake() : pauseTake())}
                    aria-label={micPaused ? t('reader.resumeReciting') : t('reader.pauseReciting')}
                    className="h-9 flex-1 rounded-full border border-[#D1D5DB] bg-white text-[13px] font-bold"
                    style={{ color: INK }}
                  >
                    {micPaused ? t('mic.resume') : t('mic.pause')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void retryMic()}
                    aria-label={t('reader.retryTake')}
                    className="h-9 flex-1 rounded-full border border-[#D1D5DB] bg-white text-[13px] font-bold"
                    style={{ color: INK }}
                  >
                    {t('common.retry')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMicExpanded(false)}
                    aria-label={t('reader.hideMicDetails')}
                    className="hit-48-40 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#D1D5DB] bg-white"
                    style={{ color: INK }}
                  >
                    <IconChevronDown />
                  </button>
                </div>
              </div>
            ) : micPillInToolbar ? null : (
              <div className="pointer-events-auto mb-1">{micPill}</div>
            )
          )}
          {micState === 'recording' && !micExpanded && micToast === t('reader.listeningRecite') && (
            <span className="sr-only" role="status">
              {micToast}
            </span>
          )}
          {micToast &&
            (micState !== 'recording' || micExpanded || micToast !== t('reader.listeningRecite')) && (
            <div
              data-testid="mic-toast"
              className="mb-3 w-[248px] rounded-2xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-left shadow-lg"
            >
              {/* v1.7 (item 14): only the STATE headline is a live
                  region — the interim transcript below is aria-hidden
                  so TalkBack is not flooded with every recognised
                  word (the words also light up green in the text). */}
              <p role="status" className="text-[13px] font-bold" style={{ color: INK }}>
                {micToast}
              </p>
              {(interimText || spokenText) && (
                <p aria-hidden="true" dir="rtl" lang="ar" className="mt-1 text-[14px] leading-snug" style={{ color: MUTED }}>
                  {interimText || spokenText}
                </p>
              )}
              {/* B-9 (v1.7): cancel the model download while it is
                  loading; D-01/D-03 (v1.7): cancel the post-stop
                  re-check while it is refining. Either returns the
                  mic to idle without an error toast. */}
              {micState === 'loading' && (
                <button
                  type="button"
                  data-testid="mic-cancel-loading"
                  onClick={cancelLoadingMic}
                  className="pointer-events-auto mt-2 min-h-11 rounded-full border border-[#D1D5DB] bg-white px-4 text-[13px] font-bold"
                  style={{ color: INK }}
                >
                  {t('reader.cancelDownload')}
                </button>
              )}
              {micState === 'processing' && stopStage === 'refining' && (
                <button
                  type="button"
                  onClick={() => stopAbortRef.current?.abort()}
                  className="pointer-events-auto mt-2 min-h-11 rounded-full border border-[#D1D5DB] bg-white px-4 text-[13px] font-bold"
                  style={{ color: INK }}
                >
                  {t('reader.cancelRecheck')}
                </button>
              )}
            </div>
          )}
          {/* C9 (v1.7): the mic went silent or the device dropped
              mid-take — say so plainly instead of listening to
              nothing. The take keeps running; stopping and retrying
              on the built-in mic is the recovery. */}
          {micState === 'recording' && micDeviceLost && (
            <div className="mb-3 w-[248px] rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-left shadow-lg">
              <p className="text-[13px] font-bold" style={{ color: '#991B1B' }}>
                {t('reader.micDisconnected')}
              </p>
            </div>
          )}
          {micState === 'recording' && silentInput && !micDeviceLost && (
            <div className="mb-3 w-[248px] rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-left shadow-lg">
              <p className="text-[13px] font-bold" style={{ color: '#92400E' }}>
                {t('reader.noAudioReaching')}
              </p>
            </div>
          )}
          {/* B-5 (v1.7): only a user who chose Full in Settings can
              see this — its download failed, so Lite is in use. */}
          {!micToast && micState === 'idle' && engineReady && engineDowngraded && (
            <div className="mb-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-[13px] font-semibold shadow-lg" style={{ color: '#92400E' }}>
              {t('coach.liteChecker')}
            </div>
          )}
          {/* Replay the just-finished take (Phase 4 parity): the coach
              shows replay in its feedback panel for every take; the
              reader only had it buried in the Mistakes modal and the
              test-score popup, so a clean normal take had no replay
              on screen at all. Shown only on the page the take was
              recited on, never while the test-score popup (which has
              its own player) is up. Dismissible; a new take resets it. */}
          {micState === 'idle' &&
            lastTakeResult &&
            lastTakePage === page &&
            !testScore &&
            !replayDismissed &&
            (takeAudio || takeAudioNote) && (
              <div className="pointer-events-auto mb-3 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-[#E5E7EB] bg-white px-3 py-3 text-left shadow-lg">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-bold" style={{ color: INK }}>
                    {t('reader.yourTake')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setReplayDismissed(true)}
                    aria-label={t('reader.dismissReplay')}
                    className="hit-48-28 flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-bold"
                    style={{ color: MUTED }}
                  >
                    ✕
                  </button>
                </div>
                <TakeReplay
                  blob={takeAudio?.blob ?? null}
                  fileName={takeAudio?.fileName ?? 'hifz-recitation.wav'}
                  regions={regionsForWords(lastTakeResult.words, lastTakeResult.durationMs / 1000)}
                  noRecordingReason={takeAudioNote ?? undefined}
                />
                {/* v1.6 FIX 3 — obvious restart: clears the green/red
                    colouring and starts a fresh take in this tap. */}
                <button
                  type="button"
                  onClick={() => toggleMic()}
                  data-testid="reader-recite-again"
                  className="mt-3 flex min-h-11 w-full items-center justify-center rounded-full bg-[#15803D] text-[15px] font-bold text-white"
                >
                  ↻ {t('coach.reciteAgain')}
                </button>
              </div>
            )}
        </div>
      </footer>
      )}
      {/* v1.22 fullscreen edge taps (same convention as the
          single-page view): tap the left edge for the NEXT page,
          the right edge for the PREVIOUS; centre tap exits.
          Swipe works anywhere too (see onPointerDown). */}
      {immersive && !openModal && (isContinuous ? visiblePage : page) < totalPages && (
        <button
          type="button"
          aria-label={t('reader.nextPage')}
          data-immersive-edge
          data-testid="immersive-next-page"
          onClick={() => jumpToPage((isContinuous ? visiblePage : page) + 1)}
          className="fixed inset-y-0 left-0 z-40 w-12"
        />
      )}
      {immersive && !openModal && (isContinuous ? visiblePage : page) > 1 && (
        <button
          type="button"
          aria-label={t('reader.prevPage')}
          data-immersive-edge
          data-testid="immersive-prev-page"
          onClick={() => jumpToPage((isContinuous ? visiblePage : page) - 1)}
          className="fixed inset-y-0 right-0 z-40 w-12"
        />
      )}
      <ImmersiveHint show={immersive && immersiveHint} />

      {/* Practice-mode sheet (R2 fix): the 5-mode switcher, reused
          from MushafReader — same list, same selection behaviour.
          The footer above is shared by all three layouts (Quran
          Text, Translation, Book), so the button reaches every
          layout on "/". */}
      <ReaderSheet open={modesOpen} onClose={() => setModesOpen(false)} side="right" title={t('mode.practiceMode')}>
        <PracticeModeList
          onSelect={(m) => {
            setModesOpen(false);
            selectPracticeMode(m);
          }}
        />
      </ReaderSheet>

      {/* Red-word tooltip (Phase 5): a tap anywhere else closes it;
          it also closes on a new take, a page change, or when the
          take ends. The checker cannot supply the spoken word —
          Tilawa tracks, it does not transcribe — so a wrong word
          honestly says "something else", never an invented quote.
          Tashkeel (diacritic) mistakes are NOT shown here: the
          FastConformer pass that could supply spoken words is not
          wired up (see the Phase 5 report). */}
      {mistakeTooltip && (
        <>
          <button
            type="button"
            aria-label={t('reader.closeMistakeDetail')}
            data-testid="mistake-tooltip-backdrop"
            onClick={() => setMistakeTooltip(null)}
            className="fixed inset-0 z-50 cursor-default"
            style={{ backgroundColor: 'transparent' }}
          />
          <div
            role="dialog"
            aria-label={t('reader.mistakeDetail')}
            data-testid="mistake-tooltip"
            className="fixed z-50 w-[264px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-2xl border border-[#E5E7EB] bg-white px-4 py-3 text-start shadow-xl [overflow-wrap:anywhere] [overscroll-behavior:contain]"
            style={{
              left: mistakeTooltip.left,
              top: mistakeTooltip.top,
              bottom: mistakeTooltip.bottom,
              // Safe-area + banner constraints (v1.28 adoption 8):
              // anchored to the word, but never taller than the
              // space clear of the status bar / gesture bar / banner.
              maxHeight:
                mistakeTooltip.top !== undefined
                  ? `calc(100dvh - ${mistakeTooltip.top}px - env(safe-area-inset-bottom, 0px) - var(--ili-ad-banner-h, 0px) - 8px)`
                  : `calc(100dvh - ${mistakeTooltip.bottom ?? 0}px - env(safe-area-inset-top, 0px) - 8px)`,
            }}
          >
            <p
              className="text-[12px] font-bold uppercase tracking-wide"
              style={{ color: mistakeTooltip.mistake.type === 'uncertain' ? '#B45309' : '#DC2626' }}
            >
              {mistakeTooltip.mistake.type === 'wrong'
                ? t('mistakes.labelWrong')
                : mistakeTooltip.mistake.type === 'uncertain'
                  ? t('coach.uncertainLabel')
                  : t('mistakes.labelSkipped')}
            </p>
            <p dir="rtl" lang="ar" className="font-quran-madani pt-1 text-right text-[22px] leading-snug" style={{ color: INK }}>
              {mistakeTooltip.mistake.display}
            </p>
            <p className="pt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
              {mistakeTooltip.mistake.type === 'wrong'
                ? t('reader.wrongWordNote')
                : mistakeTooltip.mistake.type === 'uncertain'
                  ? t('coach.wordUncertain')
                  : t('reader.skippedWordNote')}
            </p>
            <p className="pt-1 text-[13px] leading-snug" style={{ color: INK }}>
              {surahName(mistakeTooltip.mistake.surah)} ·{' '}
              <span className="capitalize">{t('common.ayah')}</span>{' '}
              {mistakeTooltip.mistake.ayah}
            </p>
            <button
              type="button"
              data-testid="mistake-tooltip-close"
              onClick={() => setMistakeTooltip(null)}
              className="mt-2 flex min-h-12 w-full items-center rounded-xl px-3 text-start text-[15px] font-semibold text-[#6B7280] hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
            >
              {t('common.close')}
            </button>
          </div>
        </>
      )}

      {/* Test score popup (Phase 6): after a memorisation test (a
          take that started with the text hidden), the text is
          unblurred and the score shows — accuracy from the engine
          result, mistake count = word mistakes + peeks. Dismissible
          by backdrop, X, or Done; "Review mistakes" dismisses it
          and opens the Mistakes modal. It never appears for a normal
          visible take. */}
      {testScore && (
        <>
          <button
            type="button"
            aria-label={t('reader.closeTestScore')}
            data-testid="test-score-backdrop"
            onClick={() => setTestScore(null)}
            className="fixed inset-0 z-50 cursor-default"
            style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
          />
          <div
            role="dialog"
            aria-label={t('reader.testScore')}
            data-testid="test-score-popup"
            className="fixed left-1/2 top-1/2 z-50 w-[300px] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white px-6 py-6 text-center shadow-2xl"
          >
            <p className="text-[13px] font-bold uppercase tracking-wide" style={{ color: '#15803D' }}>
              {testScore.checking ? t('reader.processingRecitation') : t('test.complete')}
            </p>
            <p data-testid="test-score-accuracy" className="pt-2 text-[30px] font-bold leading-tight" style={{ color: INK }}>
              {t('test.accuracy')}: {testScore.accuracy}%
            </p>
            <p className="pt-1 text-sm" data-testid="mic-coverage" style={{color:INK}}>
              {t('mic.covered')} {testScore.reached} · {t('mic.toReview')} {testScore.unsure}
            </p>
            <p data-testid="test-score-mistakes" className="pt-1 text-[16px] font-semibold" style={{ color: testScore.mistakes > 0 ? '#DC2626' : '#15803D' }}>
              {testScore.mistakes === 0 && !testScore.checking && testScore.unsure===0 && testScore.reached>0
                ? t('test.noMistakesWellDone')
                : `${testScore.mistakes} ${testScore.mistakes === 1 ? t('test.mistake') : t('test.mistakes')}`}
            </p>
            {testScore.peeks > 0 && (
              <p className="pt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
                {t('deep.peeks').replace('{n}', String(testScore.peeks))}
              </p>
            )}
            {/* Replay the take (Phase 2): the saved WAV with Regions
                on the words to check. When there is no recording, an
                honest note replaces the player. */}
            {lastTakeResult && (
              <div className="pt-3 text-left">
                <TakeReplay
                  blob={takeAudio?.blob ?? null}
                  fileName={takeAudio?.fileName ?? 'hifz-recitation.wav'}
                  regions={regionsForWords(lastTakeResult.words, lastTakeResult.durationMs / 1000)}
                  noRecordingReason={takeAudioNote ?? undefined}
                />
              </div>
            )}
            <div className="flex gap-2 pt-5">
              <button
                type="button"
                data-testid="test-score-recite-again"
                // C2 (v1.7): disabled while a take is loading /
                // recording / processing — a tap during the trailing
                // setMic('idle') window cannot corrupt the new take.
                disabled={isLiveMicState(micState)}
                onClick={() => {
                  setTestScore(null);
                  toggleMic();
                }}
                className="h-11 flex-1 rounded-full bg-[#15803D] text-[15px] font-bold text-white disabled:opacity-50"
              >
                ↻ {t('coach.reciteAgain')}
              </button>
              {testScore.mistakes > 0 && (
                <button
                  type="button"
                  data-testid="test-score-review"
                  onClick={() => {
                    setTestScore(null);
                    setOpenModal('mistakes');
                  }}
                  className="h-11 flex-1 rounded-full border-[1.5px] border-[#111827] bg-white text-[15px] font-bold"
                  style={{ color: INK }}
                >
                  {t('reader.reviewMistakes')}
                </button>
              )}
              <button
                type="button"
                data-testid="test-score-done"
                onClick={() => setTestScore(null)}
                className="h-11 flex-1 rounded-full bg-[#15803D] text-[15px] font-bold text-white"
              >
                {t('common.done')}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Dashboard (Step 6): full-screen overlay from the hamburger;
          the back button returns to the reader. Its gear opens
          Settings; the Dashboard closes first. */}
      {modalMounted('dashboard') && (
      <ReaderDashboard
        open={openModal === 'dashboard'}
        initialTab={dashboardTab}
        onClose={() => setOpenModal(null)}
        onOpenSettings={() => {
          // Dashboard → Settings always starts at main (no seed).
          setSettingsSeed(null);
          setSettingsStack([]);
          settingsExpectRef.current = '';
          setOpenModal('settings');
        }}
        onTabChange={setDashboardTab}
        onOpenReader={pushReaderEntry}
        onTestYourself={() => {
          leavingReaderRef.current = true;
          setOpenModal(null);
          router.push('/hifz/test');
        }}
      />
      )}

      {/* Search screen (Step 3): full-screen overlay. A result jumps
          the reader straight to its page — an ayah result lands
          ANCHORED on the ayah (jumpToPage's third argument), never
          on the top of the page. The overlay's back arrow is
          closeSearch (router.back() when this session pushed a search
          entry, else close + strip the param); a result tap pushes
          the search entry and then the jumped entry (see
          UnifiedSearch), so browser Back re-opens the overlay with
          the results. initialQuery is the ?search= restore query —
          the overlay re-runs it on Back/Forward/direct load. */}
      {modalMounted('search') && (
      <ReaderSearch
        open={openModal === 'search'}
        onClose={closeSearch}
        initialQuery={searchRestoreQuery}
        onSelectPage={(p, surahId, ayah) => {
          setOpenModal(null);
          jumpToPage(p, surahId, ayah);
        }}
        edition={edition}
        currentSurahId={surahsOnMushafPageForEdition(visiblePage, edition)[0] ?? 1}
      />
      )}

      {/* Welcome / gift overlay (Step 4): closing returns to the
          reader exactly as it was — same mushaf page, scroll
          position and state (v1.14 fix: the old onClose jumped to
          Page 1, losing the reading position). Never auto-shows. */}
      {modalMounted('gift') && (
      <ReaderGift
        open={openModal === 'gift'}
        onClose={() => setOpenModal(null)}
      />
      )}

      {/* Settings page (Step 5): full-screen overlay; the back
          button returns to the reader. TEST YOURSELF navigates to the
          dedicated test page (/hifz/test); the Mushaf Layout row opens
          the layout sheet. */}
      {modalMounted('settings') && (
      <ReaderSettings
        open={openModal === 'settings'}
        onClose={() => {
          setOpenModal(null);
          setSettingsSeed(null);
        }}
        onTestYourself={() => {
          leavingReaderRef.current = true;
          setOpenModal(null);
          router.push('/hifz/test');
        }}
        initialScreen={settingsSeed}
        onStackChange={handleSettingsStackChange}
        restoreStack={settingsRestore}
        hideVerses={hideVerses}
        onToggleHideVerses={toggleHideVerses}
        detectMistakes={detectMistakes}
        onToggleDetectMistakes={toggleDetectMistakes}
        hideMarkers={hideMarkers}
        onToggleHideMarkers={toggleHideMarkers}
        mistakeMarkingOn={mistakeMarkingOn}
        onToggleMistakeMarking={toggleMistakeMarking}
        similarOn={similarOn}
        onToggleSimilar={toggleSimilar}
        tajweedOn={tajweedOn}
        onToggleTajweed={toggleTajweed}
        playSpeed={playSpeed}
        onPlaySpeedChange={changePlaySpeed}
        translationId={translationId}
        onSelectTranslation={selectTranslation}
        tafsirId={tafsirId}
        onSelectTafsir={selectTafsir}
        layoutMode={layoutMode}
        onSelectLayout={selectLayoutMode}
        pageFlow={pageFlow}
        onSelectPageFlow={selectPageFlow}
        edition={edition}
        onSelectEdition={selectEdition}
        linesPerPage={linesPerPageForEdition(edition)}
        onSelectLines={selectLines}
        page={visiblePage}
        pageVerses={pages[visiblePage]?.verses ?? null}
        script={scriptForEdition(edition)}
        saveAudio={saveAudio}
        onToggleSaveAudio={toggleSaveAudio}
      />
      )}

      {/* Chapter / Juz selection bottom sheet (Step 2) */}
      {modalMounted('sheet') && (
      <ChapterSheet
        open={openModal === 'sheet'}
        onClose={() => setOpenModal(null)}
        currentSurahId={surahsOnMushafPageForEdition(visiblePage, edition)[0] ?? 1}
        onSelectSurah={(id) => {
          pushReaderEntry();
          // Anchor the jump on the surah's first ayah: the surah
          // starts mid-page (e.g. Hud opens below 10:107 on p221),
          // and a page-only jump lands on the previous surah's tail.
          jumpToPage(surahFirstPageForEdition(edition)[id] ?? 1, id, `${id}:1`);
        }}
        onSelectPage={(p, juz) => {
          pushReaderEntry();
          if (juz != null) {
            // A Juz tap anchors on the Juz's first ayah
            // (segments[0] — e.g. Juz 4 opens at 3:93): the Juz
            // starts mid-page, so a page-only jump lands on the
            // previous Juz's tail. A bookmark tap passes no Juz and
            // keeps the old page-top jump.
            const seg = JUZ_PAGES[juz - 1]?.segments[0];
            jumpToPage(p, undefined, seg ? `${seg.surahId}:${seg.fromAyah}` : null);
          } else {
            jumpToPage(p);
          }
        }}
        edition={edition}
        initialTab={sheetTab}
        onTabChange={setSheetTab}
      />
      )}

      {/* The Mushaf Layout bottom sheet (Phase 1) and the standalone
          Mushaf Type overlay (fourth refinement) are retired in
          commit E: both live in the Settings stack now — the book
          button opens Settings seeded at the Mushaf Layout screen,
          and the Mushaf Type screen is one stack push deeper. */}

      {/* Tafsir sheet: tapping an ayah number opens the dedicated
          Read / Compare / Saved view (TafsirCompare) for that verse.
          The reader stays mounted beneath the overlay, so closing
          returns to the exact mushaf position/zoom/mode/edition;
          Back closes the sheet first (closeTopReaderLayer above). */}
      {tafsirSheet && (
        <TafsirCompare
          key={tafsirSheet}
          verseKey={tafsirSheet}
          initialTafsirId={tafsirId}
          mode={tafsirMode}
          onModeChange={setTafsirMode}
          translationId={translationId}
          onClose={() => setTafsirSheet(null)}
          onSelectTafsir={selectTafsir}
        />
      )}

      {/* Mistakes modal (Phase 5): the current take's real mistakes
          — no mock data. */}
      {modalMounted('mistakes') && (
      <ReaderMistakes
        open={openModal === 'mistakes'}
        onClose={() => setOpenModal(null)}
        mistakes={mistakesList}
        hasRecited={hasRecited}
        recording={micState === 'recording'}
        takeAudio={takeAudio}
        takeRegions={
          lastTakeResult ? regionsForWords(lastTakeResult.words, lastTakeResult.durationMs / 1000) : []
        }
        takeAudioNote={takeAudioNote}
      />
      )}
    </div>
  );
}
