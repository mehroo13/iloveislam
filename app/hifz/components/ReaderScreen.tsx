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
// → mistakes modal (mock data), Book → Mushaf Layout sheet (Book /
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

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  surahFirstPageForEdition,
  surahsOnMushafPageForEdition,
} from '../lib/mushaf-surah-pages';
import { JUZ_PAGES } from '../juz';
import type { ReaderPageData } from '../lib/reader-page';
import ReaderPage from './ReaderPage';
import ChapterSheet from './ChapterSheet';
import ReaderSearch from './ReaderSearch';
import ReaderGift from './ReaderGift';
import ReaderSettings, { type SettingsScreenId } from './ReaderSettings';
import ReaderDashboard from './ReaderDashboard';
import type { ReaderLayoutMode } from '../lib/layout-mode';
import {
  editionFromSettings,
  scriptForEdition,
  totalPagesForEdition,
  type MushafEditionId,
} from '../lib/mushaf-edition';
import { getScriptPref, setScriptPref } from '../lib/script';
import ReaderMistakes from './ReaderMistakes';
import { ReaderTranslationMode, ReaderContinuousText, TEXT_SIZE_MIN, TEXT_SIZE_MAX, TEXT_SIZE_STEP } from './ReaderAltViews';
import { loadBookmarks, saveBookmarks } from '../lib/bookmarks';
import { migrateToIdb } from '../lib/store';
import { audioDisplayKeys, readerWordKey } from '../lib/reader-words';
import { splitWords, type RefWord } from '../lib/alignment';
import { tokenIndexOfSpoken } from '../lib/word-numbering';
import { MIN_READER_SESSION_MS, saveReaderSession, surahName } from '../lib/reader-sessions';
import { newCoachSessionId } from '../lib/session-records';
import { AdaptiveVad } from '../lib/vad';
import { MicMonitor } from '../lib/mic-monitor';
import { encodeWavPcm16 } from '../lib/pcm-wav';
import { micProblemForError, MIC_LOAD_ERROR, MIC_START_ERROR, micProblemMessage } from '../lib/mic-permission';
import { saveSessionAudio } from '../lib/store';
import { recordingFileName, type SharedRecording } from './ShareAudio';
import MicLiveFeedback from './MicLiveFeedback';
import MicBannerPill, { IconChevronDown } from './MicBannerPill';
import MicDevicePicker from './MicDevicePicker';
import { Attribution } from './HifzShared';
import SileroVadIndicator, { useSileroVadTake } from './SileroVadIndicator';
import TakeReplay, { regionsForWords } from './TakeReplay';
import { useSyncUiPrefs, useT } from '../lib/i18n';
import { MODE_EVENT, lastReadSlug, requestMode, saveMode, type HifzMode } from '../lib/mode';
import { PracticeModeList, ReaderSheet } from './MushafReader';
import { DEFAULT_RECITER_ID, DEFAULT_TRANSLATION_ID, addMistake, loadMistakes, loadSettings, saveMistakes, saveSettings } from '../progress';
import { READER_POS_KEY, readReaderSavedPos, writeReaderSavedPos, type ReaderSavedPos } from '../lib/reader-position';
import { readListenSpeed, writeListenSpeed } from '../lib/listen-speed';
import { type PeekInfo, type ReaderMistake, loadFrequentMistakeKeys } from '../lib/reader-mistakes';
import { playDroppedFeedback, playMistakeFeedback, playSessionFeedback } from '../lib/sounds';
import TafsirBlock from './TafsirBlock';
import { TAFSIR_KEY } from './AyahClient';
import {
  loadEngine,
  engineSupport,
  engineWarmupState,
  mergeSessionResults,
  prepareMicrophoneStandalone,
  releaseEngine,
  stageLabel,
  warmWebModule,
  type EngineLoadProgress,
  type ExpectedAyah,
  type PreparedMicCapture,
  type RecitationEngine,
  type RecitationSession,
  type SessionResult,
  type StartSessionOptions,
  type WordEvent,
} from '../lib/tilawa';
import type { MushafVerse } from '../lib/fetch';
import { API, AUDIO_BASE, KHATTAB_TRANSLATION_ID, TAFSIR_ID, tafsirName } from '../../quran/lib';

/* ---------------------------------------------------------------- */
/*  Reader mic (Phase 2): Tilawa on-device engine. The same engine   */
/*  and the same mic preparation the coach uses — prepare the mic     */
/*  synchronously inside the tap (2026-11-22 fix: an AudioContext    */
/*  created after `await getUserMedia`, outside the gesture, stays    */
/*  suspended on mobile), one shared stream, no audio upload. The    */
/*  engine is loaded on demand (dynamic import inside loadEngine,    */
/*  lite 25 MB tier) and cached by the Cache API after the first      */
/*  download. Tilawa is a tracker, not a transcriber: the             */
/*  "transcript" is the sequence of expected words it locked onto.    */
/* ---------------------------------------------------------------- */

/** Reference text for one take: the current page's ayahs. A Tilawa
 * session covers a single surah, so a page spanning two surahs uses
 * the first surah on the page. Ayah-end ornaments (char_type 'end')
 * are not spoken words and are left out of the expected text. */
function pageExpected(verses: MushafVerse[]): {
  surah: number;
  fromAyah: number;
  toAyah: number;
  ayahs: ExpectedAyah[];
} | null {
  const bySurah = new Map<number, { ayah: number; text: string }[]>();
  for (const v of verses) {
    const [s, a] = v.verse_key.split(':').map(Number);
    if (!Number.isFinite(s) || !Number.isFinite(a)) continue;
    const text = v.words
      .filter((w) => w.char_type_name !== 'end')
      .map((w) => w.text_uthmani ?? '')
      .join(' ')
      .trim();
    if (!text) continue;
    const list = bySurah.get(s) ?? [];
    list.push({ ayah: a, text });
    bySurah.set(s, list);
  }
  const first = [...bySurah.entries()][0];
  if (!first) return null;
  const [surah, ayahs] = first;
  return {
    surah,
    fromAyah: ayahs[0].ayah,
    toAyah: ayahs[ayahs.length - 1].ayah,
    ayahs: ayahs.map((a) => ({ surah, ayah: a.ayah, text: a.text })),
  };
}

/** Mic button state: idle → loading (model download / permission
 * prompt) → recording → processing → idle. Loading and processing
 * both show the spinner; the toast says which. */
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
const RESTORE_TOP_PX = 14;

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
function topmostAyahIn(mainEl: HTMLElement): HTMLElement | null {
  const top = mainEl.getBoundingClientRect().top;
  const els = mainEl.querySelectorAll('[data-text-ayah], [data-translation-ayah]');
  for (const e of els) {
    const r = (e as HTMLElement).getBoundingClientRect();
    if (r.bottom > top + TOPMOST_PX) return e as HTMLElement;
  }
  return null;
}

function IconStop() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" fill="#FFFFFF" />
    </svg>
  );
}
function IconSpinner() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 animate-spin" aria-hidden="true">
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
function IconGift() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true">
      <rect x="3.5" y="9.5" width="17" height="11" rx="1" fill="#FACC15" />
      <rect x="2.5" y="6.5" width="19" height="4" rx="1" fill="#FDE047" />
      <rect x="10.8" y="6.5" width="2.4" height="14" fill="#EF4444" />
      <path d="M12 6.5C10 3.5 6.5 3.5 6.5 5.5 6.5 7 9 7 12 6.5ZM12 6.5C14 3.5 17.5 3.5 17.5 5.5 17.5 7 15 7 12 6.5Z" fill="#EF4444" />
    </svg>
  );
}
function IconGear() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true">
      <g style={{ fill: INK }}>
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
          <rect key={a} x="11" y="1.5" width="2" height="4.5" rx="1" transform={`rotate(${a} 12 12)`} />
        ))}
        <circle cx="12" cy="12" r="6.5" />
        <circle cx="12" cy="12" r="2.6" fill="#FFFFFF" />
      </g>
    </svg>
  );
}
function IconBookmark({ filled }: { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
      <path
        d="M6.5 3.5h11V21L12 16.5 6.5 21V3.5Z"
        fill={filled ? '#16A34A' : '#9CA3AF'}
        stroke={filled ? '#16A34A' : 'none'}
        strokeLinejoin="round"
      />
    </svg>
  );
}
function IconMic() {
  return (
    <svg viewBox="0 0 24 24" className="h-8 w-8" aria-hidden="true">
      <rect x="9.5" y="2.5" width="5" height="11" rx="2.5" fill="#FFFFFF" />
      <path d="M6 11.5c0 3.6 2.7 6 6 6s6-2.4 6-6" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 17.5V21" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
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
      <path d="M8 5.5v13l11-6.5-11-6.5Z" fill="#16A34A" />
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
      <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(22,163,74,0.3)" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="#16A34A" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* ---------------------------------------------------------------- */
/*  Screen                                                             */
/* ---------------------------------------------------------------- */

export default function ReaderScreen({ initial }: { initial: ReaderPageData }) {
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
  const [designWidths, setDesignWidths] = useState<Record<number, number>>({});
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
   * Default is Quran Text (2026-11-26, Part 3): a fresh user lands
   * on the resizable flowing text; a stored choice still wins. */
  const [layoutMode, setLayoutMode] = useState<ReaderLayoutMode>('text');
  /** Book swipes page by page; Text and Translation both scroll as
   *  one continuous vertical flow over the loaded page range
   *  (2026-11-26, Part 2: Translation joins Text here). Every
   *  `layoutMode === 'text'` gate below goes through this flag, so
   *  the two continuous modes share range-loading, visible-page
   *  tracking, the pill/bookmark/mic scope and the no-swipe rule. */
  const isContinuous = layoutMode === 'text' || layoutMode === 'translation';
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
      const cached = ed === edition ? pagesRef.current[n] : undefined;
      if (cached) return cached;
      const res = await fetch(`/api/quran/reader-page/${n}?edition=${ed}`);
      if (!res.ok) throw new Error(`reader page ${n}: ${res.status}`);
      const d = (await res.json()) as ReaderPageData;
      setPages((p) => ({ ...p, [n]: d }));
      return d;
    },
    [edition],
  );
  const [tajweedOn, setTajweedOn] = useState(true);
  /** Whether the coach saves session recordings on this device
   *  (Settings → Data Usage → "Save audio data"). The coach reads
   *  the settings document when a session ends; the state here only
   *  feeds the toggle's displayed value. */
  const [saveAudio, setSaveAudio] = useState(true);
  /** Which screen Settings opens on: the gear opens main (null);
   *  the book button seeds the Mushaf Layout screen. */
  const [settingsSeed, setSettingsSeed] = useState<SettingsScreenId | null>(null);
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
        setOpenModal('dashboard');
        if ('serviceWorker' in navigator && !navigator.serviceWorker.controller) {
          window.sessionStorage.setItem(DASHBOARD_INTENT_KEY, '1');
        }
        q.delete('dashboard');
        const rest = q.toString();
        window.history.replaceState(null, '', rest ? `/?${rest}` : '/');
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
    setOpenModal('search');
    if (typeof window !== 'undefined' &&
        !new URLSearchParams(window.location.search).has('search')) {
      searchEntryPushedRef.current = true;
      void router.push('/?search', { scroll: false });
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
      window.history.replaceState(null, '', '/');
    }
  }, [router]);
  /* Settings subtree: the reader's translation + tafsir (Settings →
   * Translations / Tafsir). Defaults equal the reader's behaviour
   * before the screens existed (Khattab; Ibn Kathir Abridged). */
  const [translationId, setTranslationId] = useState(DEFAULT_TRANSLATION_ID);
  const [tafsirId, setTafsirId] = useState(TAFSIR_ID);
  /** The verse whose tafsir sheet is open (tapped ayah number), or null. */
  const [tafsirSheet, setTafsirSheet] = useState<string | null>(null);
  const selectTranslation = useCallback((id: number) => {
    setTranslationId(id);
    try {
      saveSettings({ ...loadSettings(), translationId: id });
    } catch {
      /* storage unavailable — the choice applies this session */
    }
    // Prime the offline cache for the surah on screen: the service
    // worker caches /api/quran responses for 7 days, so the first
    // open of a surah with this translation saves it for offline
    // reading. Khattab comes from its own route, not the proxy.
    // (`page` is the anchor page — visiblePage is derived later in
    // this component, so the prime uses the anchor's surah.)
    try {
      const surah = surahsOnMushafPageForEdition(page, edition)[0];
      if (surah) {
        if (id === KHATTAB_TRANSLATION_ID) void fetch(`/api/quran/khattab/${surah}`);
        else void fetch(`${API}/verses/by_chapter/${surah}?fields=text_uthmani&translations=${id}&per_page=all`);
      }
    } catch {
      /* cache priming must never break the selection */
    }
  }, [page]);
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
      if (id === edition) return;
      // A deliberate edition switch wins over a pending restore.
      cancelRestore();
      const target = Math.min(page, totalPagesForEdition(id));
      void fetchPage(target, id)
        .then(() => {
          setEdition(id);
          if (target !== page) setPage(target);
          // The stored jump target belongs to the old edition's
          // layout (surah first pages differ per edition).
          setJumpSurah(null);
          setPages((p) => ({ [target]: p[target] }));
          setDesignWidths({});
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
            saveSettings({ ...loadSettings(), mushafEdition: id });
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
  const [textSize, setTextSize] = useState(1.6);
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
      if (d) out.push({ page: p, verses: d.verses, meta: d.meta, tajweed: d.tajweed });
    }
    return out;
  }, [textRange, pages]);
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
      // Book layout removed (2026-11-28): only Quran Text and
      // Translation remain. A stored 'book' falls back to Quran Text.
      if (v === 'text' || v === 'translation') setLayoutMode(v);
      else if (v === 'book') {
        try {
          window.localStorage.setItem('ili_reader_layout_v1', 'text');
        } catch {
          /* storage unavailable — the 'text' default stands */
        }
      }
      const s = Number(window.localStorage.getItem('ili_reader_text_size_v1'));
      if (Number.isFinite(s) && s >= 1.2 && s <= 2.2) setTextSize(s);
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
  const [restoreHiding, setRestoreHiding] = useState(false);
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
      const continuous = layout === 'text' || layout === 'translation';
      const vt = visibleTextRef.current;
      const page = continuous ? vt?.page ?? pageRef.current : pageRef.current;
      const ed = editionRef.current;
      const pos: ReaderSavedPos = {
        page: Math.min(totalPagesForEdition(ed), Math.max(1, page)),
        mode: layout === 'book' ? 'page' : 'continuous',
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
    // An explicit mode in the URL (a recite/test landing) owns the
    // position — do not restore over it, and do not save over the
    // stored spot from this session (see savePosition).
    if (q?.get('mode')) {
      restoreSkippedRef.current = true;
      return;
    }
    const qPage = Number(q?.get('page') ?? '');
    const explicitPage =
      Number.isInteger(qPage) && qPage >= 1 && qPage <= 610 ? qPage : null;
    const saved = explicitPage === null ? readReaderSavedPos() : null;
    // No stored spot and no deep link: a fresh user stays on
    // Al-Fatihah / page 1, exactly as before.
    if (explicitPage === null && !saved) return;
    // Resolve the edition first: the saved one when present (the
    // page number belongs to it), else the settings doc's.
    let ed: MushafEditionId = 'madani-1405';
    try {
      ed = editionFromSettings(loadSettings(), getScriptPref());
    } catch {
      /* default stands */
    }
    if (saved?.edition) ed = saved.edition;
    const total = totalPagesForEdition(ed);
    const target = Math.min(total, Math.max(1, explicitPage ?? saved!.page));
    const layout: ReaderLayoutMode =
      // Book layout removed (2026-11-28): a spot saved by an old Book
      // session (layout 'book') or by MushafReader (mode 'page') now
      // lands in Quran Text, not in a dead layout.
      saved?.layout ?? (saved?.mode === 'page' ? 'text' : null) ??
      (() => {
        try {
          const v = window.localStorage.getItem('ili_reader_layout_v1');
          if (v === 'text' || v === 'translation') return v;
        } catch {
          /* default stands */
        }
        return 'text' as ReaderLayoutMode;
      })();
    const ayah = explicitPage === null ? saved?.ayah ?? null : null;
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
    if (layout !== 'book') {
      // Arm the restore: hide the reader until the landing scroll
      // has put the saved ayah in place (see restoreHiding), and
      // reset the landing/verification bookkeeping.
      lastRestoreRef.current = { page: target, ayah };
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
    setJumpSurah(null);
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
          if (pendingRestoreRef.current === pending) cancelRestore();
        }, 8000);
      }
      if (Date.now() - pending.since > 8000) cancelRestore();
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
        const desired = Math.max(0, top - RESTORE_TOP_PX);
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
              if (pendingRestoreRef.current === pending) cancelRestore();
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
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  // Settings subtree (commit F): Hide Verses is a persisted setting
  // — restore the saved choice on mount. Test flows still flip it
  // in-session only (leaving a take turns it off); only the Settings
  // toggle writes the document.
  useEffect(() => {
    try {
      setHideVerses(loadSettings().hideVerses ?? false);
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
  const designWidthsRef = useRef(designWidths);
  designWidthsRef.current = designWidths;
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
    setLayoutMode(m);
    try {
      window.localStorage.setItem('ili_reader_layout_v1', m);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const changeTextSize = useCallback((n: number) => {
    setTextSize(n);
    try {
      window.localStorage.setItem('ili_reader_text_size_v1', String(n));
    } catch {
      /* storage unavailable */
    }
  }, []);
  const toggleBookmark = useCallback(() => {
    const list = loadBookmarks();
    const exists = list.some((b) => b.kind === 'page' && b.page === visiblePage);
    saveBookmarks(
      exists
        ? list.filter((b) => !(b.kind === 'page' && b.page === visiblePage))
        : [...list, { kind: 'page', page: visiblePage, addedAt: Date.now() }],
    );
    setBookmarked(!exists);
  }, [visiblePage]);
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
  const revealedLinesFor = useCallback(
    (n: number) => {
      const out = new Set<number>();
      const prefix = `L${n}:`;
      for (const k of revealed) {
        if (k.startsWith(prefix)) {
          const v = Number(k.slice(prefix.length));
          if (Number.isFinite(v)) out.add(v);
        }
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
    const W = 264;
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
   * Job 1 — 'ready' means a take starts fast). Drives the quiet
   * "Ready to recite" line under the mic button. */
  const [engineReady, setEngineReady] = useState(false);
  /** Last engine-load progress (stage / % / fromCache) for the
   * staged loading toast (mic round 2, Job 1). */
  const [engineLoadProgress, setEngineLoadProgress] = useState<EngineLoadProgress | null>(null);
  const [spokenText, setSpokenText] = useState('');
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
    () => [...mistakeMap.values()].filter((m) => m.type !== 'uncertain').length,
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
  } | null>(null);
  const [micToast, setMicToast] = useState<string | null>(null);
  /** True while the take is paused (adapter context suspended). */
  const [micPaused, setMicPaused] = useState(false);
  /** Collapsed mic banner (default) vs the full live card. Reset to
   *  collapsed on every take start (startMic) — never persisted. */
  const [micExpanded, setMicExpanded] = useState(false);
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
  /** Mushaf page the last finished take was recited on — the replay
   * card below only shows while the reader is still on that page, so
   * a page turn never offers a stale take's audio. */
  const [lastTakePage, setLastTakePage] = useState<number | null>(null);
  /** The replay card was dismissed (reset by the next take's startMic). */
  const [replayDismissed, setReplayDismissed] = useState(false);
  const engineRef = useRef<RecitationEngine | null>(null);
  const engineStateRef = useRef<'idle' | 'loading' | 'ready' | 'failed' | 'unsupported'>('idle');
  const enginePromiseRef = useRef<Promise<RecitationEngine | null> | null>(null);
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

  const clearLiveMonitor = useCallback(() => {
    try {
      monitorRef.current?.destroy();
    } catch {
      /* already destroyed */
    }
    monitorRef.current = null;
    setMonitor(null);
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
      return {
      surah: expected.surah,
      fromAyah: sessionFromAyah,
      toAyah: expected.toAyah,
      expected: sessionAyahs,
      // The ayah he is actually on (computed above); the adapter
      // floors the start anchor at the ayah BEFORE this one, so a lock
      // onto the passage head can never become the anchor (H1).
      // With the truncated passage the floor ayah IS the passage head.
      startAyah,
      onWord: (e: WordEvent) => {
        // Display key (TOKEN) for the span; `e.word` stays the REF
        // number everywhere else in this handler (word-numbering
        // fix, 2026-11-30).
        const key = displayKeyForRef(e.surah, e.ayah, e.word);
        if (e.status === 'correct') {
          // Light the word up green (Phase 3). The tracker re-emits a
          // word on every locked position event, so dedupe by key.
          // Also the follow-the-word scroll's latest lit word.
          latestLitKeyRef.current = key;
          setHighlightedWords((prev) => {
            if (prev.has(key)) return prev;
            const next = new Set(prev);
            next.add(key);
            return next;
          });
          // A self-correction: the checker resolved its flag, so the
          // word is no longer a mistake (Phase 5). Phase 1: an
          // 'uncertain' word is NOT cleared back to green — the
          // adapter keeps it uncertain at stop, so the live lights
          // must agree (the adapter no longer emits 'correct' for
          // such a word; this guard is the second half of that rule).
          setMistakeMap((prev) => {
            if (!prev.has(key) || prev.get(key)?.type === 'uncertain') return prev;
            const next = new Map(prev);
            next.delete(key);
            return next;
          });
          const seen = micWordsRef.current;
          if (seen.has(key)) return;
          seen.set(key, e.display);
          const text = [...seen.values()].join(' ');
          // The recognised Arabic, in the console for debugging.
          console.log('[reader-mic] recognised:', e.display);
          setSpokenText(text);
          setInterimText(text);
        } else if ((e.status === 'wrong' || e.status === 'missed') && detectMistakesRef.current) {
          // Narrowed to 'wrong' | 'missed' by the branch — captured
          // here, because property narrowing does not survive into
          // the setState closure below.
          // Settings → Recitation → "Detect mistakes" off: this whole
          // branch is skipped — the word keeps whatever green it had
          // (follow-along only), no red flag, no mistake entry.
          const mistakeType: 'wrong' | 'missed' = e.status;
          // The checker flagged this word — it was not said correctly,
          // so drop any green it had and paint it red (Phase 5). The
          // Mistakes button count updates live from this map.
          setHighlightedWords((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
          setMistakeMap((prev) => {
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
          if (!mistakeSoundKeysRef.current.has(key)) {
            mistakeSoundKeysRef.current.add(key);
            playMistakeFeedback();
          }
        } else if (e.status === 'uncertain' && detectMistakesRef.current) {
          // Phase 1 (mic upgrade): the checker flagged this word and
          // then doubted it — neutral, never a definite mistake. Drop
          // any green it had and paint it AMBER (highlight-amber), so
          // the live lights agree with the final result; no mistake
          // sound, no entry in the saved mistake log (see stopMic).
          // Detection-off skips this branch like the red one above.
          setHighlightedWords((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
          setMistakeMap((prev) => {
            const next = new Map(prev);
            next.set(key, {
              key,
              surah: e.surah,
              ayah: e.ayah,
              word: e.word,
              display: e.display,
              type: 'uncertain',
            });
            return next;
          });
        }
        // 'not-reached' is never emitted live — ignore.
      },
      onLevel: (db: number) => {
        micLevelRef.current += 1;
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
        setMicToast(holding ? 'Finding your place…' : 'Listening... Recite now.');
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
    [displayKeyForRef],
  );

  /** onLevel callbacks this take (capture-health watchdog). */
  const micLevelRef = useRef(0);
  const micTimerRef = useRef<number | null>(null);
  const micWatchdogRef = useRef<number | null>(null);

  const setMic = useCallback((s: MicState) => {
    micStateRef.current = s;
    setMicState(s);
  }, []);

  /**
   * Toast for a mic failure (Phase 2 state machine, lib/mic-permission):
   * Phase 4 — the wording is the shared one-wording copy, so the
   * reader names the same failure the same way as the coach and the
   * diagnostics engine test. Only the "unknown" case keeps the
   * reader's own two-part form (message + next step).
   */
  const micToastFor = useCallback((err: unknown) => {
    // Mic round 2, capture job: always show the next step with the
    // message — the old code showed the next step only for 'unknown',
    // so a denied / not-found / in-use failure left the user with a
    // bare failure and no way forward.
    const { problem, nextStep } = micProblemForError(err);
    setMicToast(`${micProblemMessage(problem)} ${nextStep}`);
  }, []);

  /** Load the engine on demand (lite 25 MB tier, as the coach uses —
   * measured identical scores to the 68 MB full tier). One in-flight
   * load is shared by every caller. */
  const ensureEngine = useCallback(async (): Promise<RecitationEngine | null> => {
    if (engineRef.current) return engineRef.current;
    if (enginePromiseRef.current) return enginePromiseRef.current;
    if (!engineSupport().supported) {
      engineStateRef.current = 'unsupported';
      setMicSupported(false);
      return null;
    }
    engineStateRef.current = 'loading';
    // Last load stage, for the failure log below — the onProgress
    // closure writes it, so the catch reads the stage the load
    // actually died at (same pattern as the coach, 2026-12-01).
    let lastStage: string | null = null;
    const p = loadEngine({
      tier: 'lite',
      onProgress: (prog) => {
        lastStage = prog.stage;
        setEngineLoadProgress(prog);
        // Honest staged status (mic round 2, Job 1): while a tap is
        // waiting on the load, the toast names the stage + % + cache
        // source instead of a generic "loading the model".
        if (micStateRef.current === 'loading') {
          setMicToast(
            `${stageLabel(prog.stage)}… ${Math.round(prog.fraction * 100)}%${prog.fromCache ? ' — loaded from this device' : ''}`,
          );
        }
      },
    })
      .then((eng) => {
        engineRef.current = eng;
        engineStateRef.current = 'ready';
        setEngineReady(true);
        engineLoadErrorRef.current = null;
        return eng;
      })
      .catch((err: unknown) => {
        // Phase 1 (mic upgrade): the old code discarded `err` entirely,
        // so a model/CDN failure in the reader was undiagnosable. Log
        // the real error with its stage, and keep it for the toast.
        const stage = lastStage ?? 'unknown';
        const detail =
          err instanceof Error
            ? `${err.name}: ${err.message}`
            : `stage=${stage} ${String(err)}`;
        console.error('[ReaderScreen] engine load failed', { stage, error: err });
        engineLoadErrorRef.current = `Load failed at stage "${stage}": ${detail}`;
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
    void warmWebModule();
    let started = false;
    const kick = () => {
      if (started) return;
      started = true;
      void ensureEngine();
    };
    window.addEventListener('pointerdown', kick, { once: true });
    let idleId: number | undefined;
    let timer: number | undefined;
    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(() => kick(), { timeout: 8000 });
    } else {
      timer = window.setTimeout(kick, 3000);
    }
    return () => {
      window.removeEventListener('pointerdown', kick);
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [ensureEngine]);

  /* Unmount: stop any live take, release the engine refcount. The
   * model stays in the Cache API for the next visit, and the shared
   * engine itself lives until pagehide (mic round 2, Job 1) so the
   * next screen starts warm — releaseEngine() only drops the ref. */
  useEffect(() => {
    return () => {
      if (micTimerRef.current !== null) window.clearTimeout(micTimerRef.current);
      if (micWatchdogRef.current !== null) window.clearTimeout(micWatchdogRef.current);
      if (reanchorIntervalRef.current !== null) window.clearInterval(reanchorIntervalRef.current);
      const s = sessionRef.current;
      sessionRef.current = null;
      if (s) void s.abort();
      engineRef.current = null;
      releaseEngine();
    };
  }, []);

  const stopMic = useCallback(
    async (why: 'user' | 'dead') => {
      const session = sessionRef.current;
      if (!session) return;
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
      setMicToast('Processing recitation...');
      // The live panel ends with the take; the adapter's stop() drains
      // the take recording from the worklet tap below.
      clearLiveMonitor();
      setMicPaused(false);
      let result: SessionResult | null = null;
      /** Id of the persisted take audio, when one is saved (Phase 2)
       * — rides on the saved session record below. */
      let takeAudioId: string | undefined;
      try {
        result = await session.stop();
      } catch {
        result = null;
      }
      sessionRef.current = null;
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
      lastLockedAyahRef.current = null;
      trackerHoldingRef.current = false;
      holdSinceWallRef.current = 0;
      currentSegmentSurahRef.current = null;
      if (result) {
        // Final transcript, in passage order: the words the tracker
        // confirmed as correctly recited.
        const heard = result.words
          .filter((w) => w.status === 'correct')
          .map((w) => w.display)
          .join(' ');
        if (heard) {
          setSpokenText(heard);
          setInterimText('');
          console.log('[reader-mic] transcript:', heard);
        }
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
          if ((w.status === 'wrong' || w.status === 'missed' || w.status === 'uncertain') && detectMistakesRef.current) {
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
              type: m.type === 'wrong' ? 'incorrect' : 'missed',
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
              const willSaveSession = result.micHeardAudio && result.durationMs >= MIN_READER_SESSION_MS;
              if (saveAudio === true && willSaveSession) {
                const id = newCoachSessionId();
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
              setTakeAudioNote('Recording is off — turn on “Save session audio on this device” in Settings to replay your takes.');
            }
          } else {
            setTakeAudio(null);
            setTakeAudioNote('No audio was captured for this take, so there is nothing to replay.');
          }
        } catch {
          /* recording unavailable — the take still counts */
          setTakeAudio(null);
          setTakeAudioNote('No audio was captured for this take, so there is nothing to replay.');
        }
      }
      if (why === 'dead') {
        // Capture never delivered a frame (e.g. a suspended
        // AudioContext from an out-of-gesture prepare on first use):
        // leave the message up so the user can read it — the retry tap
        // runs in-gesture with the engine already loaded.
        testTakeRef.current = false;
        setMic('idle');
        setMicToast("Microphone isn't sending audio — please tap the mic and try again.");
        micTimerRef.current = window.setTimeout(() => setMicToast(null), 4000);
        return;
      }
      // Phase 4: a finished take is a practice session — save it
      // (date, surah, duration, real accuracy, mistake list) to the
      // coach session store. A dead capture saves nothing; a take
      // too short or with no audio heard does not count either.
      if (result && micSessionMetaRef.current) {
        const meta = micSessionMetaRef.current;
        micSessionMetaRef.current = null;
        const mistakeWords = result.words
          .filter((w) => w.status === 'wrong' || w.status === 'missed')
          .map((w) => w.display);
        // Phase 6: peeks count as mistakes, so they join the saved
        // record's count and word list.
        const peekLabels = [...peekMapRef.current.values()].map((m) => `Peek: Ayah ${m.ayah}`);
        const saved = saveReaderSession({
          surah: meta.surah,
          fromAyah: meta.fromAyah,
          toAyah: meta.toAyah,
          durationMs: result.durationMs,
          correct: result.correctCount,
          reached: result.reachedCount,
          missed: result.missedCount,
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
        testTakeRef.current &&
        hideVersesRef.current &&
        result.micHeardAudio &&
        result.durationMs >= MIN_READER_SESSION_MS
      ) {
        // Detection off: the score counts peeks only — the engine's
        // word flags were never shown, so they must not count either.
        const wordMistakes = detectMistakesRef.current
          ? result.words.filter((w) => w.status === 'wrong' || w.status === 'missed').length
          : 0;
        const peekCount = peekMapRef.current.size;
        const accuracy = result.reachedCount > 0 ? (result.correctCount / result.reachedCount) * 100 : 0;
        setHideVerses(false);
        setTestScore({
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
      const showUnclear = result && result.unclear && result.micHeardAudio;
      if (showUnclear) {
        // One wording for the "could not follow" verdict, shared with
        // the coach (i18n `coach.unclear`, Phase 1).
        setMicToast(t('coach.unclear'));
      }
      micTimerRef.current = window.setTimeout(() => {
        setMic('idle');
        setMicToast(null);
      }, showUnclear ? 4000 : 1200);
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
    const mainEl = isContinuous ? containerRef.current : null;
    if (mainEl) {
      const mainRect = mainEl.getBoundingClientRect();
      const vhTop = mainRect.top;
      const vhBottom = mainRect.bottom;
      const visible = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        return r.bottom > vhTop && r.top < vhBottom;
      };
      // (a) Last jump/restore target, if still visible (tap only).
      const target = includeJumpTarget ? lastRestoreRef.current?.ayah : undefined;
      if (target) {
        const el = mainEl.querySelector(`[data-verse-key="${target}"]`);
        if (el && visible(el)) {
          const [s, a] = target.split(':').map(Number);
          if (Number.isFinite(s) && Number.isFinite(a)) return { surah: s, ayah: a };
        }
      }
      // (b) Max scroll + a later surah visible below the topmost.
      const maxScroll = Math.max(0, mainEl.scrollHeight - mainEl.clientHeight);
      if (mainEl.scrollTop >= maxScroll - 4) {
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
    async (reason: 'moved' | 'surah-boundary') => {
      if (restartInFlightRef.current) return;
      if (micStateRef.current !== 'recording') return;
      const session = sessionRef.current;
      const prepared = preparedCaptureRef.current;
      const engine = engineRef.current;
      if (!session || !prepared || !engine) return;
      if (session.paused || session.segmentEnded) return;
      restartInFlightRef.current = true;
      try {
        // Mic round 2, Job 2 (114:1 fix): the restart passage is
        // built from the topmost ayah's surah AT RESTART TIME, not
        // from memoised `activeExpected` — a cross-surah move (113 →
        // 114 on page 604) used to restart with the old surah's
        // passage (findIndex -1 silently kept it whole) and the new
        // surah could never be scored.
        let expected = activeExpected;
        if (!expected) return;
        const startAyah = micStartAyah(false) ?? { surah: expected.surah, ayah: expected.fromAyah };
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
        const startPos = expected.ayahs.findIndex(
          (a) => a.surah === startAyah.surah && a.ayah === startAyah.ayah,
        );
        const sessionAyahs = startPos > 0 ? expected.ayahs.slice(startPos - 1) : expected.ayahs;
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
          toAyah: expected.toAyah,
        };
        currentSegmentSurahRef.current = expected.surah;
        // New segment listens first (no audio gap), then the old one
        // ends. skipTapBufferFeed: the tap already fed this audio to
        // the previous segment — re-feeding would double-hear it.
        const newSession = engine.startSession(buildReaderSessionOpts(sessionAyahs, startAyah, expected));
        sessionRef.current = newSession;
        await newSession.startMic(prepared, { skipTapBufferFeed: true });
        const segResult = await session.endSegment();
        segmentResultsRef.current.push(segResult);
        lastLockedAyahRef.current = null;
        lastLockedWallRef.current = Date.now();
        trackerHoldingRef.current = false;
        holdSinceWallRef.current = 0;
        lastRestartWallRef.current = Date.now();
        setMicToast('Listening... Recite now.');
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
        await stopMic('user');
      } finally {
        restartInFlightRef.current = false;
      }
    },
    [activeExpected, buildReaderSessionOpts, expectedForSurah, micStartAyah, stopMic],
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
    if (!start) return;
    const { surah: s, ayah: a } = start;
    const meta = micSessionMetaRef.current;
    if (!meta) return;
    if (currentSegmentSurahRef.current === null) return;
    if (s !== currentSegmentSurahRef.current) {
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
    const holdingMs = trackerHoldingRef.current && holdSinceWallRef.current > 0
      ? Date.now() - holdSinceWallRef.current
      : 0;
    if (moved >= 2 && holdingMs >= 3000) {
      void restartTake('moved');
    }
  }, [restartTake, micStartAyah]);

  const startMic = useCallback(async () => {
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
      setMicToast('Stop the audio playback first, then recite.');
      micTimerRef.current = window.setTimeout(() => setMicToast(null), 4000);
      return;
    }
    // MIC PREPARE — H5 (2026-11-27): prepare SYNCHRONOUSLY in this tap,
    // BEFORE any await. `prepareMicrophoneStandalone()` needs only the
    // web module (warmed at mount — no model download), so the
    // AudioContext is created + resumed and getUserMedia starts while
    // the gesture is fresh, even on a cold first tap when the 25 MB
    // model still has to download. The old order awaited ensureEngine()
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
    }
    // The engine must be ready before the session can start (not
    // before the mic is prepared — see above).
    if (engineStateRef.current !== 'ready') {
      setMic('loading');
      setMicToast('Loading the recitation model… (about 25 MB, first time only)');
      const eng = await ensureEngine();
      if (!eng) {
        prepared?.release();
        setMic('idle');
        if (engineStateRef.current === 'unsupported') {
          setMicToast(micProblemMessage('unsupported'));
        } else {
          // Phase 4: one wording for the load failure, shared with
          // the coach (MIC_LOAD_ERROR) — stage + real error in parens.
          const detail = engineLoadErrorRef.current;
          setMicToast(
            detail ? `${MIC_LOAD_ERROR} (${detail})` : MIC_LOAD_ERROR,
          );
        }
        return;
      }
    }
    const engine = engineRef.current;
    if (!engine) {
      prepared?.release();
      setMic('idle');
      setMicToast(MIC_LOAD_ERROR);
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
    setMicToast('Preparing recognition engine…');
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
      prepared.release();
      setMic('idle');
      setMicToast('Nothing to recite on this page.');
      return;
    }
    micWordsRef.current = new Map();
    // The ayah he is actually on (micStartAyah: visible jump target,
    // then the max-scroll tail surah, then the live topmost ayah;
    // Book mode: the page's first ayah, i.e. the passage head). The
    // adapter floors the start anchor at the ayah BEFORE this one, so
    // a lock onto the passage head can never become the anchor (H1).
    const startAyah = micStartAyah(true) ?? { surah: expected.surah, ayah: expected.fromAyah };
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
    const startPos = expected.ayahs.findIndex(
      (a) => a.surah === startAyah.surah && a.ayah === startAyah.ayah,
    );
    const sessionAyahs = startPos > 0 ? expected.ayahs.slice(startPos - 1) : expected.ayahs;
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
      toAyah: expected.toAyah,
    };
    currentSegmentSurahRef.current = expected.surah;
    setSpokenText('');
    setInterimText('');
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
    preparedCaptureRef.current = prepared;
    setMicToast('Preparing recognition engine…');
    await new Promise((r) => setTimeout(r, 0));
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
      setMicToast(MIC_START_ERROR);
      return;
    }
    sessionRef.current = session;
    try {
      // listen() takes ownership of `prepared` — on failure it
      // releases the capture itself, so do NOT release it here.
      await session.startMic(prepared);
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
    setMic('recording');
    setMicToast('Listening... Recite now.');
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
      const live = new MicMonitor(stream, prepared.context);
      monitorRef.current = live;
      setMonitor(live);
    } catch {
      monitorRef.current = null;
      setMonitor(null);
    }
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
  }, [ensureEngine, setMic, stopMic, activeExpected, displayKeyForRef, buildReaderSessionOpts, checkReanchor, expectedForSurah, micStartAyah]);

  const toggleMic = useCallback(() => {
    if (micStateRef.current === 'recording') {
      void stopMic('user');
      return;
    }
    if (micStateRef.current === 'loading' || micStateRef.current === 'processing') return;
    void startMic();
  }, [startMic, stopMic]);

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
    void startMic();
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
  /** Generation counter: a newer start/stop invalidates in-flight
   *  fetches and play() promises, so a stale one cannot restart
   *  audio after the user stopped it. */
  const playRunRef = useRef(0);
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
    playQueueRef.current = [];
    playCurrentRef.current = null;
    wordStopRef.current = null;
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
      stopPlayback();
      return;
    }
    playCurrentRef.current = item;
    playingWordKeyRef.current = null;
    setPlayingWordKey(null);
    audio.src = `${AUDIO_BASE}${item.url}`;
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
            showPlayError('Audio was blocked — please tap Play again.');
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
    const pageVerses = (pagesRef.current[playPage]?.verses ?? []).filter((v) =>
      v.verse_key.startsWith(`${filterSurah}:`),
    );
    const items: PlayItem[] = [];
    // The reciter is the one picked in Settings → Reciters
    // (settings doc `reciterId`, default 7 Alafasy).
    const reciterId = loadSettings().reciterId ?? DEFAULT_RECITER_ID;
    if (pageVerses.length > 0) {
      const res = await fetch(
        `/api/quran/verses/by_chapter/${filterSurah}?fields=text_uthmani&audio=${reciterId}&per_page=all`,
      );
      if (!res.ok) throw new Error(`by_chapter ${filterSurah}: ${res.status}`);
      const d = (await res.json()) as {
        verses?: { verse_key: string; audio?: { url?: string; segments?: AudioSegment[] } }[];
      };
      const audioByKey = new Map<string, { url: string; segments: AudioSegment[] }>();
      for (const v of d.verses ?? []) {
        if (v.audio?.url) audioByKey.set(v.verse_key, { url: v.audio.url, segments: v.audio.segments ?? [] });
      }
      for (const v of pageVerses) {
        const [s, a] = v.verse_key.split(':').map(Number);
        const au = audioByKey.get(v.verse_key);
        if (!au) continue;
        items.push({ key: v.verse_key, surah: s, ayah: a, url: au.url, segments: au.segments, segKeys: audioDisplayKeys(v) });
      }
    } else {
      // The displayed page's data is not in the cache (a tap that
      // landed during a jump / edition switch): best effort on the
      // old Madani-page fetch, with the same segment→key mapping
      // built from the fetched words. This can still misroute on
      // a non-1405 edition — the page data is the only
      // edition-correct source — but it beats playing nothing.
      const res = await fetch(
        `/api/quran/verses/by_page/${playPage}?words=true&word_fields=text_uthmani,text_indopak,line_number,page_number,position,char_type_name&fields=text_uthmani&audio=${reciterId}`,
      );
      if (!res.ok) throw new Error(`by_page ${playPage}: ${res.status}`);
      const d = (await res.json()) as {
        verses?: {
          verse_key: string;
          audio?: { url?: string; segments?: AudioSegment[] };
          words?: { text_uthmani?: string; char_type_name?: string }[];
        }[];
      };
      for (const v of d.verses ?? []) {
        const [s, a] = v.verse_key.split(':').map(Number);
        if (s !== filterSurah || !v.audio?.url) continue;
        items.push({ key: v.verse_key, surah: s, ayah: a, url: v.audio.url, segments: v.audio.segments ?? [], segKeys: audioDisplayKeys(v) });
      }
    }
    return items;
  }, []);

  // TAP TO PLAY (2026-11-27, Design B): `fromVerseKey` / `fromPage`
  // start the recitation at the ayah the user tapped, in any of the
  // three layouts — no green button first. The tapped ayah's surah
  // is the queue filter (a page can hold two surahs; the visible
  // surah would be the wrong filter for the second one) and its
  // page is the fetched page (in the continuous modes the tapped
  // ayah can sit on a loaded page other than the topmost one).
  // With no arguments the behaviour is exactly the old one: green
  // Play / Practice Mode → Listen start at the topmost visible
  // ayah of the visible page's first surah.
  const startPlayback = useCallback(async (fromVerseKey?: string, fromPage?: number) => {
    if (micStateRef.current !== 'idle') {
      showPlayError('Stop reciting first, then play the audio.');
      return;
    }
    // Listening is not testing: unhide the words so the follow-along
    // is visible instead of a blurred page.
    if (hideVersesRef.current) setHideVerses(false);
    setPlay('loading');
    setPlayError(null);
    const run = playRunRef.current + 1;
    playRunRef.current = run;
    wordStopRef.current = null;
    // The passage the reader is on — the visible surah in
    // a continuous mode, else the page's ayahs, first surah only
    // (same scope as a mic take). A tap overrides both: the tapped
    // ayah's surah filters the queue, its page is the fetched page.
    const expected = activeExpected;
    if (!expected) {
      setPlay('idle');
      showPlayError('Nothing to play on this page.');
      return;
    }
    const fromSurah = fromVerseKey ? Number(fromVerseKey.split(':')[0]) : undefined;
    const fromAyah = fromVerseKey ? Number(fromVerseKey.split(':')[1]) : undefined;
    const filterSurah = fromSurah ?? expected.surah;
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
      showPlayError('No audio for this page yet.');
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
      const startIdx = items.findIndex((it) => it.ayah >= fromAyah);
      if (startIdx > 0) items = items.slice(startIdx);
    } else {
      const vt = visibleTextRef.current;
      if (vt?.ayah) {
        const [vs, va] = vt.ayah.split(':').map(Number);
        if (vs === expected.surah) {
          const startIdx = items.findIndex((it) => it.ayah >= va);
          if (startIdx > 0) items = items.slice(startIdx);
        }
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
          showPlayError('Audio was blocked — please tap Play again.');
        });
      return;
    }
    if (st === 'loading') return;
    void startPlayback();
  }, [setPlay, showPlayError, startPlayback]);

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
    (verseKey: string, pageNo: number) => {
      if (micStateRef.current !== 'idle') return;
      void startPlayback(verseKey, pageNo);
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
   *  SEGMENT LOOKUP: `keys` are the display word's engine keys
   *  (usually one; two when a pause mark rides inside the word).
   *  A segment's 1-based position is a RAW-word ordinal, not an
   *  engine index — so the lookup goes through the item's segKeys
   *  map (audioDisplayKeys, the 1b054b8 fix), taking the FIRST
   *  segment whose key is one of the word's keys. For a merged
   *  word that is the base word's segment, never the pause mark's.
   *  A live mic take owns the audio, so a hold mid-take is ignored
   *  silently, like an ayah tap mid-take. */
  const playWord = useCallback(
    async (verseKey: string, pageNo: number, keys: string[]) => {
      if (micStateRef.current !== 'idle') return;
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
        showPlayError('No audio for this word yet.');
        return;
      }
      // First segment sounding one of this display word's keys.
      const segIdx = item.segments.findIndex((seg) => keys.includes(item.segKeys[seg[1] - 1] ?? ''));
      if (segIdx === -1) {
        setPlay('idle');
        showPlayError("Couldn't play that word — try tapping the ayah instead.");
        return;
      }
      const seg = item.segments[segIdx];
      const startMs = seg[2];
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
      audio.src = `${AUDIO_BASE}${item.url}`;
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
              showPlayError('Audio was blocked — please press and hold the word again.');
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
    const onPlay = () => startLoop();
    const onPause = () => stopLoop();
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
        audio.src = `${AUDIO_BASE}${item.url}`;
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

  /* A page change ends the take: the session's reference text is the
   * old page's ayahs. It also stops Listen (Phase 7). */
  useEffect(() => {
    if (sessionRef.current) void stopMic('user');
    stopPlayback();
    setHighlightedWords(new Set()); // the new page starts unhighlighted
    setMistakeMap(new Map()); // and with no red words
    setMistakeTooltip(null);
    setTestScore(null); // and with no score popup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, stopPlayback]);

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
        router.push('/hifz/test');
        return;
      }
      if (m === 'reading') return; // already reading, handled in place
      if (m === 'recite') {
        router.push(`/hifz/recite?surah=${lastReadSlug()}&ayah=1&from=home`);
        return;
      }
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
   * skipped until its design width is measured (designWidths[n]
   * set): an unmeasured column would fit from the 970 default and
   * lock in a wrong shrink. Verified live 2026-11-25: scrollHeight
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
    const dw = designWidthsRef.current[n];
    if (dw === undefined) return;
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

  // Track the content width (viewport, capped at phone width) so the
  // scale and the slide distance follow resizes / rotations.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setContentWidth(Math.min(el.clientWidth, 520));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Pre-fetch the neighbouring pages so swipes are instant.
  useEffect(() => {
    for (const n of [page - 1, page + 1]) {
      if (n >= 1 && n <= totalPages && !pagesRef.current[n]) {
        fetchPage(n).catch(() => {});
      }
    }
  }, [page, fetchPage]);

  const handleMeasure = useCallback((p: number) => {
    return (maxNatural: number) => {
      // Snap to 4px: the measurer's sub-pixel readings otherwise
      // wobble dw by ±1px, scale/zoom follow, the measure effect
      // re-runs on the zoom change, and React hits max update depth.
      // The +16 is the frame's side padding (px-2, 8px each side):
      // it must match ReaderPage's frame padding, or the frame is
      // sized wider than its text and the filler over-stretches.
      const dw = Math.max(480, Math.min(970, Math.round((maxNatural * 1.04 + 16) / 4) * 4));
      setDesignWidths((d) => (d[p] === dw ? d : { ...d, [p]: dw }));
    };
  }, []);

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
      if (!pagesRef.current[target]) {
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
        if (ayah && isContinuous && !busyRef.current) armJumpLanding(target, ayah);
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
    [page, fetchPage, setJumpSurah, cancelRestore, isContinuous, armJumpLanding],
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
  const onPointerDown = (e: React.PointerEvent) => {
    if (isContinuous) return;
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
      if (n >= 1 && n <= totalPages && !pagesRef.current[n]) {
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
    if (d.startX < 24 && dx > 0) {
      // Left-edge drag to the right: the browser's back-swipe.
      // Let the browser have it instead of turning the page.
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
        setTextRange({ start: page, end: page });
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
    // (or the gift's return to Page 1) while in a continuous mode:
    // restart the list at the new page.
    if (isContinuous) {
      // The list restarts: any pending prepend baseline belongs to
      // the old list — drop it (see pendingPrependRef).
      clearPrependState();
      setTextRange({ start: page, end: page });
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
  }, [layoutMode, page, jumpToPage]);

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
        fetchPage(target)
          .catch(() => {})
          .finally(() => {
            textExtendingRef.current = false;
          });
      } else if (target === range.start - 1 && target >= 1) {
        textExtendingRef.current = true;
        pendingPrependRef.current = mainEl.scrollHeight;
        /* Capture scrollTop at arm time (2026-11-29 WebKit
         * follow-up): the compensation subtracts movement the
         * browser already applied (see the compensation effect). */
        prependScrollTopAtArmRef.current = mainEl.scrollTop;
        /* Prepend sampler baseline (2026-11-29 first-touch fix):
         * the sampler keeps a ≤ 1-frame-old live scrollTop while
         * the prepend is pending, so the compensation effect can
         * tell browser-applied movement apart from the user's own
         * scrolling (scroll events cannot — iOS defers them during
         * momentum). */
        prependSampledScrollTopRef.current = mainEl.scrollTop;
        prependBrowserAppliedRef.current = null;
        prependLastMoveAtRef.current = Date.now();
        startPrependSampler();
        /* Capture the compensation anchor (2026-11-29): the topmost
         * ayah now, with its document offset. The compensation
         * measures how far this element moved, so only height
         * added above the viewport is compensated for. */
        const anchorEl = topmostAyahIn(mainEl);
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
        textRangeRef.current = { start: target, end: range.end };
        setTextRange(textRangeRef.current);
        fetchPage(target)
          .catch(() => {
            /* The prepended page never arrived: release the
             * compensation baseline, or the guard above would block
             * every further extension for the rest of the session
             * (the ref is otherwise only cleared when a prepend
             * actually lands). */
            clearPrependState();
          })
          .finally(() => {
            textExtendingRef.current = false;
          });
      }
    };
    const check = () => {
      scheduled = false;
      const range = textRangeRef.current;
      if (!range) return;
      const topmost = topmostAyahIn(mainEl);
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
      if (mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight < 1000) {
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
    if (isCompensationSettled()) attemptCompensationWrite();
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
  }, [playingWordKey, highlightedWords, layoutMode]);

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
    <div className="flex items-center justify-between px-2 pb-1">
      <span className="text-[15px] font-medium" style={{ color: INK }}>
        {hm.surahName}
      </span>
      <span className="flex items-center gap-2">
        {/* Phase 7 — Listen: play this surah's recitation (Mishary
            Alafasy); the words light up green as they sound. Tap
            again to pause, tap once more to resume; a page turn
            stops it. */}
        <button
          type="button"
          aria-label={
            playState === 'playing'
              ? 'Pause recitation'
              : playState === 'paused'
                ? 'Resume recitation'
                : playState === 'loading'
                  ? 'Loading recitation audio'
                  : `Play ${hm.surahName} recitation`
          }
          aria-pressed={playState === 'playing'}
          data-testid={isCurrent ? 'reader-play-button' : undefined}
          data-play-state={isCurrent ? playState : undefined}
          onClick={togglePlayback}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white shadow-sm"
          style={
            playState === 'playing'
              ? { backgroundColor: '#16A34A', borderColor: '#16A34A' }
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
        {/* Text size (A− / A+) — moved here from the top of the
            scrollable text flow (2026-11-28): it sits in the fixed
            strip beside Play, so it stays visible while scrolling.
            Only in the Quran Text layout — Translation has no text
            size, and the Book columns share this row. No label:
            everyone knows what A− / A+ means. */}
        {showTextSize && (
          <>
            <button
              type="button"
              aria-label="Smaller text"
              onClick={() => changeTextSize(Math.max(TEXT_SIZE_MIN, +(textSize - TEXT_SIZE_STEP).toFixed(1)))}
              disabled={textSize <= TEXT_SIZE_MIN}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white text-[15px] font-bold shadow-sm disabled:opacity-40"
              style={{ color: INK }}
            >
              A−
            </button>
            <button
              type="button"
              aria-label="Larger text"
              onClick={() => changeTextSize(Math.min(TEXT_SIZE_MAX, +(textSize + TEXT_SIZE_STEP).toFixed(1)))}
              disabled={textSize >= TEXT_SIZE_MAX}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white text-[17px] font-bold shadow-sm disabled:opacity-40"
              style={{ color: INK }}
            >
              A+
            </button>
          </>
        )}
        <span className="flex items-center gap-2 text-[15px]" style={{ color: INK }}>
          <span>Juz {hm.juz}</span>
          <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
            <circle cx="6" cy="6" r="4.5" fill="none" style={{ stroke: INK }} strokeWidth="1.2" />
            <circle cx="6" cy="6" r="1.4" style={{ fill: INK }} />
          </svg>
          <span>Hizb {hm.hizb}</span>
        </span>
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
    const pd = pages[n];
    const colMeta = pd?.meta ?? data.meta;
    const dw = designWidths[n] ?? 970;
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
            script={scriptForEdition(edition)}
            tajweedOn={tajweedOn}
            designWidth={dw}
            onMeasure={handleMeasure(n)}
            zoom={zoom}
            hideVerses={hideVerses}
            revealedLines={revealedLinesFor(n)}
            onRevealLine={(ln, info) => reveal(`L${n}:${ln}`, info)}
            highlightedWords={displayHighlightedWords}
            mistakes={mistakeMap}
            onMistakeWordClick={openMistakeTooltip}
            hideMarkers={hideMarkers}
            frequentMistakes={frequentMistakes}
            mistakeMarkingOn={mistakeMarkingOn}
            similarOn={similarOn}
            onRosetteClick={(verseKey) => setTafsirSheet(verseKey)}
            onPlayFromVerse={playFromVerse}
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
    <div className="flex h-dvh w-full flex-col overflow-hidden" style={{ backgroundColor: PAGE_BG }}>
      {/* Top navigation bar — raised above the chapter-sheet overlay
          while the sheet is open, so the top bar stays undimmed. */}
      <header
        className={`relative flex shrink-0 items-center gap-2 border-b border-[#E8E8E4] px-3 py-2.5 ${openModal === 'sheet' ? 'z-50' : ''}`}
        style={{ backgroundColor: PAGE_BG, ...(restoreHiding ? { visibility: 'hidden' as const } : null) }}
      >
        <button
          type="button"
          aria-label="Dashboard"
          onClick={() => setOpenModal('dashboard')}
          className="flex h-10 w-10 shrink-0 items-center justify-center"
        >
          <IconMenu />
        </button>
        <div className="flex min-w-0 flex-1 items-center rounded-[12px] border border-[#D1D5DB] bg-white px-3.5 py-1.5">
          <button
            type="button"
            aria-label={t('rb.list.juzSurahLists')}
            onClick={() => setOpenModal('sheet')}
            className="min-w-0 flex-1 text-left"
          >
            <p className="truncate text-[15px] font-bold leading-tight" style={{ color: INK }}>
              {pillMeta.surahName}
            </p>
            <p className="truncate text-[11.5px] leading-tight" style={{ color: MUTED }}>
              Page {pillMeta.page} | Juz {pillMeta.juz} | Hizb {pillMeta.hizb}
            </p>
          </button>
          <button
            type="button"
            aria-label={bookmarked ? 'Remove bookmark for this page' : 'Bookmark this page'}
            aria-pressed={bookmarked}
            onClick={toggleBookmark}
            className="ml-2 shrink-0"
          >
            <IconBookmark filled={bookmarked} />
          </button>
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="Search"
            onClick={openSearch}
            className="flex h-9 w-9 items-center justify-center"
          >
            <IconSearch />
          </button>
          <button
            type="button"
            aria-label="Gifts"
            onClick={() => setOpenModal('gift')}
            className="flex h-9 w-9 items-center justify-center"
          >
            <IconGift />
          </button>
          <button
            type="button"
            aria-label="Settings"
            onClick={() => {
              // The gear opens Settings at the main screen (no seed).
              setSettingsSeed(null);
              setOpenModal('settings');
            }}
            className="flex h-9 w-9 items-center justify-center"
          >
            <IconGear />
          </button>
        </div>
      </header>

      {/* WORD PLAY TIP (2026-11-27): one-time, dismissible — the
          only affordance for the new word feature. It names ONLY
          the press-and-hold word gesture; tap-to-play stays
          undiscoverable by design. */}
      {showWordTip && (
        <div
          data-testid="word-tip"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E8E8E4] px-3 py-2"
          style={{ backgroundColor: PAGE_BG, ...(restoreHiding ? { visibility: 'hidden' as const } : null) }}
        >
          <p className="text-[13px] leading-snug" style={{ color: MUTED }}>
            Tip: press and hold any word to hear just that word.
          </p>
          <button
            type="button"
            aria-label="Dismiss tip"
            onClick={() => setShowWordTip(false)}
            className="shrink-0 text-[13px] font-semibold"
            style={{ color: INK }}
          >
            Got it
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
      {isContinuous && (
        <div
          className="shrink-0 border-b border-[#E8E8E4] pt-2"
          style={{ backgroundColor: PAGE_BG, ...(restoreHiding ? { visibility: 'hidden' as const } : null) }}
        >
          {renderHeaderRow(pillMeta, true, layoutMode === 'text')}
          {playError && (
            <p role="alert" data-testid="play-error" className="px-2 pb-1 text-center text-[13px] leading-snug" style={{ color: '#DC2626' }}>
              {playError}
            </p>
          )}
        </div>
      )}

      {/* Mushaf page (swipe area) */}
      <main
        ref={containerRef}
        data-restore-hidden={restoreHiding || undefined}
        style={restoreHiding ? { visibility: 'hidden' } : undefined}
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
        className="relative min-h-0 flex-1 select-none overflow-y-auto [touch-action:pan-y] [overflow-anchor:none]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className={`mx-auto flex min-h-full w-full max-w-[520px] flex-col justify-start overflow-x-clip pb-2 ${isContinuous ? 'pt-0' : 'pt-2'}`}>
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
                <ReaderContinuousText
                  pages={textPages}
                  textSize={textSize}
                  highlightedWords={displayHighlightedWords}
                  mistakes={mistakeMap}
                  onMistakeWordClick={openMistakeTooltip}
                  hideVerses={hideVerses}
                  revealed={revealed}
                  onReveal={reveal}
                  script={scriptForEdition(edition)}
                  tajweedOn={tajweedOn}
                  onPlayFromVerse={playFromVerse}
                  onPlayWord={playWord}
                />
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
                  onRosetteClick={(verseKey) => setTafsirSheet(verseKey)}
                  script={scriptForEdition(edition)}
                  tajweedOn={tajweedOn}
                  onPlayFromVerse={playFromVerse}
                  onPlayWord={playWord}
                />
              )}
            </>
          ) : (
            <>
              {playError && (
                <p role="alert" data-testid="play-error" className="px-2 pb-1 text-center text-[13px] leading-snug" style={{ color: '#DC2626' }}>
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
          {/* Attribution (scoping correction, 2026-12-02): the reader
              home never rendered ATTRIBUTION — the Coach and surah /
              ayah pages do, via this same shared component. The
              reader is a full-screen shell and the 76px control bar
              below has no room for a text line, so the footer sits
              here at the foot of the scrollable page area: just below
              the page in Book, at the end of the loaded range in the
              continuous layouts. Same string everywhere. */}
          <Attribution reciterName="Mishary Alafasy" />
        </div>
      </main>

      {/* Bottom control bar */}
      <footer
        className="relative shrink-0 border-t border-[#EDEDEA]"
        style={{ backgroundColor: PAGE_BG, height: 76 }}
      >
        <div className="flex h-full items-center gap-2.5 px-4">
          {/* Mistakes (Phase 5): the live count for this take — "2
              Mistakes" once the checker flags words, "Mistakes"
              when there are none. Red while the count is above 0. */}
          <button
            type="button"
            aria-label={
              mistakeCount > 0
                ? `${mistakeCount} mistake${mistakeCount === 1 ? '' : 's'} this session`
                : 'Recent mistakes'
            }
            data-testid="mistakes-button"
            onClick={() => {
              setMistakeTooltip(null);
              setOpenModal('mistakes');
            }}
            className="flex h-11 items-center rounded-full border-[1.5px] bg-white px-5 text-[15px] font-bold shadow-sm"
            style={{
              borderColor: mistakeCount > 0 ? '#DC2626' : INK,
              color: mistakeCount > 0 ? '#DC2626' : INK,
            }}
          >
            {mistakeCount > 0 ? `${mistakeCount} Mistake${mistakeCount === 1 ? '' : 's'}` : 'Mistakes'}
          </button>
          <button
            type="button"
            aria-label="Mushaf Layout"
            onClick={() => {
              // The book button opens the full Mushaf Layout screen
              // (Settings subtree, commit E) — the Phase 1 bottom
              // sheet is retired. Back returns to the reader.
              setSettingsSeed('mushafLayout');
              setOpenModal('settings');
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[#D1D5DB] bg-white shadow-sm"
          >
            <IconBook />
          </button>
          <button
            type="button"
            aria-label={hideVerses ? 'Show verses' : 'Hide verses'}
            aria-pressed={hideVerses}
            onClick={toggleHideVerses}
            className="flex h-11 w-11 items-center justify-center rounded-full border shadow-sm"
            style={{
              borderColor: hideVerses ? '#16A34A' : '#D1D5DB',
              backgroundColor: hideVerses ? 'var(--reader-mint)' : 'var(--reader-card)',
            }}
          >
            <IconEyeOff />
          </button>
        </div>
        {/* Mic (Phase 2: Tilawa on-device engine). Idle = mint + mic
            icon; recording = red, gently pulsing, stop square;
            loading / processing = spinner. A floating toast above the
            button reports the state and shows the recognised words as
            they arrive. */}
        <div className="absolute bottom-3 right-4 flex flex-col items-end">
          {/* Live waveform + level (Phase 2): real mic data from the
              take's AnalyserNode copy — never an animation. Pause /
              Resume keep the same take; Retry starts again. The banner
              is collapsed by default (a 40px pill) so it never covers
              the page; expanding shows the full live card. */}
          {micState === 'recording' && (
            micExpanded ? (
              <div className="mb-3 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-[#E5E7EB] bg-white px-3 py-2 shadow-lg">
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
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void (micPaused ? resumeTake() : pauseTake())}
                    aria-label={micPaused ? 'Resume reciting' : 'Pause reciting'}
                    className="h-9 flex-1 rounded-full border border-[#D1D5DB] bg-white text-[13px] font-bold"
                    style={{ color: INK }}
                  >
                    {micPaused ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void retryMic()}
                    aria-label="Retry this take"
                    className="h-9 flex-1 rounded-full border border-[#D1D5DB] bg-white text-[13px] font-bold"
                    style={{ color: INK }}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => setMicExpanded(false)}
                    aria-label="Hide mic details"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#D1D5DB] bg-white"
                    style={{ color: INK }}
                  >
                    <IconChevronDown />
                  </button>
                </div>
              </div>
            ) : (
              <div className="mb-3">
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
              </div>
            )
          )}
          {micToast && (
            <div
              role="status"
              data-testid="mic-toast"
              className="mb-3 w-[248px] rounded-2xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-left shadow-lg"
            >
              <p className="text-[13px] font-bold" style={{ color: INK }}>
                {micToast}
              </p>
              {(interimText || spokenText) && (
                <p dir="rtl" lang="ar" className="mt-1 text-[14px] leading-snug" style={{ color: MUTED }}>
                  {interimText || spokenText}
                </p>
              )}
            </div>
          )}
          {/* Mic round 2, Job 1: quiet "Ready to recite" state once
              the engine is warmed — the mic button alone used to be
              the only signal. Silent: no toast, just this line. */}
          {!micToast && micState === 'idle' && engineReady && (
            <div className="mb-3 rounded-2xl border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-semibold shadow-lg" style={{ color: MUTED }}>
              Ready to recite
            </div>
          )}
          {/* Mic round 2, capture job: optional mic picker (renders
              nothing on a single-mic phone). Idle only, so a take is
              never disturbed. */}
          {micState === 'idle' && (
            <MicDevicePicker className="mb-3 flex flex-col items-center gap-1 text-xs" />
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
              <div className="mb-3 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-[#E5E7EB] bg-white px-3 py-3 text-left shadow-lg">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-bold" style={{ color: INK }}>
                    Your take
                  </p>
                  <button
                    type="button"
                    onClick={() => setReplayDismissed(true)}
                    aria-label="Dismiss replay"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-bold"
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
              </div>
            )}
          <button
            type="button"
            aria-label={
              micState === 'recording'
                ? 'Stop reciting'
                : micState === 'loading'
                  ? 'Loading recitation model'
                  : micState === 'processing'
                    ? 'Processing recitation'
                    : 'Recite'
            }
            aria-pressed={micState === 'recording'}
            data-mic-state={micState}
            data-mic-supported={micSupported}
            onClick={toggleMic}
            className={`flex h-16 w-16 items-center justify-center rounded-full ${micState === 'recording' ? 'animate-pulse' : ''}`}
            style={
              micState === 'recording'
                ? {
                    background:
                      'radial-gradient(circle at 50% 42%, #FCA5A5 0%, #F87171 48%, #DC2626 100%)',
                    boxShadow: '0 0 26px 7px rgba(220, 38, 38, 0.45), 0 4px 14px rgba(0,0,0,0.12)',
                  }
                : {
                    background:
                      'radial-gradient(circle at 50% 42%, #C9F7D4 0%, #7BE3A8 48%, #34D399 100%)',
                    boxShadow: '0 0 26px 7px rgba(52, 211, 153, 0.45), 0 4px 14px rgba(0,0,0,0.12)',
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
      </footer>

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
            aria-label="Close mistake detail"
            data-testid="mistake-tooltip-backdrop"
            onClick={() => setMistakeTooltip(null)}
            className="fixed inset-0 z-50 cursor-default"
            style={{ backgroundColor: 'transparent' }}
          />
          <div
            role="dialog"
            aria-label="Mistake detail"
            data-testid="mistake-tooltip"
            className="fixed z-50 w-[264px] rounded-2xl border border-[#E5E7EB] bg-white px-4 py-3 text-left shadow-xl"
            style={{ left: mistakeTooltip.left, top: mistakeTooltip.top, bottom: mistakeTooltip.bottom }}
          >
            <p
              className="text-[12px] font-bold uppercase tracking-wide"
              style={{ color: mistakeTooltip.mistake.type === 'uncertain' ? '#B45309' : '#DC2626' }}
            >
              {mistakeTooltip.mistake.type === 'wrong'
                ? 'Wrong word'
                : mistakeTooltip.mistake.type === 'uncertain'
                  ? t('coach.uncertainLabel')
                  : 'Skipped word'}
            </p>
            <p dir="rtl" lang="ar" className="font-quran-madani pt-1 text-right text-[22px] leading-snug" style={{ color: INK }}>
              {mistakeTooltip.mistake.display}
            </p>
            <p className="pt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
              {mistakeTooltip.mistake.type === 'wrong'
                ? 'You said something else here — the checker could not tell exactly what was said.'
                : mistakeTooltip.mistake.type === 'uncertain'
                  ? t('coach.wordUncertain')
                  : 'You skipped this word.'}
            </p>
            <p className="pt-1 text-[13px] leading-snug" style={{ color: INK }}>
              {surahName(mistakeTooltip.mistake.surah)} · Ayah {mistakeTooltip.mistake.ayah}
            </p>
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
            aria-label="Close test score"
            data-testid="test-score-backdrop"
            onClick={() => setTestScore(null)}
            className="fixed inset-0 z-50 cursor-default"
            style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
          />
          <div
            role="dialog"
            aria-label="Test score"
            data-testid="test-score-popup"
            className="fixed left-1/2 top-1/2 z-50 w-[300px] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white px-6 py-6 text-center shadow-2xl"
          >
            <p className="text-[13px] font-bold uppercase tracking-wide" style={{ color: '#16A34A' }}>
              Test complete
            </p>
            <p data-testid="test-score-accuracy" className="pt-2 text-[30px] font-bold leading-tight" style={{ color: INK }}>
              Accuracy: {testScore.accuracy}%
            </p>
            <p data-testid="test-score-mistakes" className="pt-1 text-[16px] font-semibold" style={{ color: testScore.mistakes > 0 ? '#DC2626' : '#16A34A' }}>
              {testScore.mistakes === 0
                ? 'No mistakes — well done!'
                : `${testScore.mistakes} Mistake${testScore.mistakes === 1 ? '' : 's'}`}
            </p>
            {testScore.peeks > 0 && (
              <p className="pt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
                Including {testScore.peeks} peek{testScore.peeks === 1 ? '' : 's'} — you looked at the text{' '}
                {testScore.peeks === 1 ? 'once' : `${testScore.peeks} times`}.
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
                  Review mistakes
                </button>
              )}
              <button
                type="button"
                data-testid="test-score-done"
                onClick={() => setTestScore(null)}
                className="h-11 flex-1 rounded-full bg-[#16A34A] text-[15px] font-bold text-white"
              >
                Done
              </button>
            </div>
          </div>
        </>
      )}

      {/* Dashboard (Step 6): full-screen overlay from the hamburger;
          the back button returns to the reader. Its gear opens
          Settings; the Dashboard closes first. */}
      <ReaderDashboard
        open={openModal === 'dashboard'}
        onClose={() => setOpenModal(null)}
        onOpenSettings={() => {
          // Dashboard → Settings always starts at main (no seed).
          setSettingsSeed(null);
          setOpenModal('settings');
        }}
        onTestYourself={() => {
          setOpenModal(null);
          router.push('/hifz/test');
        }}
      />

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

      {/* Welcome / gift overlay (Step 4): closing returns to the
          reader on Page 1, Al-Fatihah. Never auto-shows on load. */}
      <ReaderGift
        open={openModal === 'gift'}
        onClose={() => {
          setOpenModal(null);
          if (page !== 1) jumpToPage(1);
        }}
      />

      {/* Settings page (Step 5): full-screen overlay; the back
          button returns to the reader. TEST YOURSELF navigates to the
          dedicated test page (/hifz/test); the Mushaf Layout row opens
          the layout sheet. */}
      <ReaderSettings
        open={openModal === 'settings'}
        onClose={() => {
          setOpenModal(null);
          setSettingsSeed(null);
        }}
        onTestYourself={() => {
          setOpenModal(null);
          router.push('/hifz/test');
        }}
        initialScreen={settingsSeed}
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
        edition={edition}
        onSelectEdition={selectEdition}
        page={visiblePage}
        pageVerses={pages[visiblePage]?.verses ?? null}
        script={scriptForEdition(edition)}
        saveAudio={saveAudio}
        onToggleSaveAudio={toggleSaveAudio}
      />

      {/* Chapter / Juz selection bottom sheet (Step 2) */}
      <ChapterSheet
        open={openModal === 'sheet'}
        onClose={() => setOpenModal(null)}
        currentSurahId={surahsOnMushafPageForEdition(visiblePage, edition)[0] ?? 1}
        onSelectSurah={(id) => {
          setOpenModal(null);
          // Anchor the jump on the surah's first ayah: the surah
          // starts mid-page (e.g. Hud opens below 10:107 on p221),
          // and a page-only jump lands on the previous surah's tail.
          jumpToPage(surahFirstPageForEdition(edition)[id] ?? 1, id, `${id}:1`);
        }}
        onSelectPage={(p, juz) => {
          setOpenModal(null);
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
      />

      {/* The Mushaf Layout bottom sheet (Phase 1) and the standalone
          Mushaf Type overlay (fourth refinement) are retired in
          commit E: both live in the Settings stack now — the book
          button opens Settings seeded at the Mushaf Layout screen,
          and the Mushaf Type screen is one stack push deeper. */}

      {/* Tafsir sheet (Settings subtree): tapping an ayah number in
          the reader opens this bottom sheet with that verse's tafsir
          from the selected tafsir (Settings → Tafsir). TafsirBlock
          is mounted here for one verse at a time, on a tap — not as
          a per-ayah list in another view, which is what its header
          note warns against. */}
      {tafsirSheet && (
        <div
          className="absolute inset-0 z-[80] flex items-end justify-center bg-black/40"
          role="presentation"
          onClick={() => setTafsirSheet(null)}
        >
          <div
            className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label={`Tafsir for ${tafsirSheet}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-bold" style={{ color: INK }}>
                  Tafsir — {tafsirSheet}
                </h2>
                <p className="mt-0.5 text-[13px]" style={{ color: MUTED }}>
                  {tafsirName(tafsirId)} — change it in Settings → Tafsir.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close tafsir"
                onClick={() => setTafsirSheet(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#D1D5DB] bg-white text-[16px] font-bold"
                style={{ color: INK }}
              >
                ×
              </button>
            </div>
            <div className="mt-4">
              <TafsirBlock key={`${tafsirSheet}:${tafsirId}`} verseKey={tafsirSheet} tafsirId={tafsirId} />
            </div>
          </div>
        </div>
      )}

      {/* Mistakes modal (Phase 5): the current take's real mistakes
          — no mock data. */}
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
    </div>
  );
}
