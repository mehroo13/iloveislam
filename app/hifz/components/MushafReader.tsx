// app/hifz/components/MushafReader.tsx — the Mushaf reader (Part 2, §4–6).
//
// All 604 Madani pages in ONE vertically scrollable reader, plus a
// one-page-at-a-time mode. Replaces the old per-page scale + "load the
// next two pages" approach, which only scrolled the current page.
//
// HOW IT WORKS
// - Data: the selected original print's own page/line layout
//   (Madani 1405/1421/1441 or Indo-Pak, all 15 lines). Madani 1405
//   reads Quran.com verses/by_page through the same-origin proxy
//   (/api/quran/...); every other print reads the edition-aware
//   reader-page route, which regroups the words onto that print's
//   pages/lines from its real layout map. Every word carries its
//   line_number, so page and line divisions are the printed
//   mushaf's — nothing is re-divided. Listen audio merges in per
//   ayah from the Madani pages holding the same ayahs.
// - Rendering: one <MushafPageFrame> per page, mounted only for pages
//   near the viewport (current ±2); every other page is a placeholder
//   div with its measured (or estimated) height, so the scrollbar and
//   scroll position stay stable across all 604 pages without mounting
//   604 heavy frames. Fetched page data is cached in memory and evicted
//   once it is far behind/ahead, so long sessions stay light.
// - Zoom: ONE zoom level for the whole reader, persisted in
//   localStorage. The content column is scaled with CSS `zoom`
//   (fitScale × zoom); zooming never re-flows text, never resets when
//   the page changes, and scrolling keeps working while zoomed. Under
//   CSS `zoom`, offsetHeight / ResizeObserver report UNSCALED layout
//   heights (verified in headless Chrome 2026-11-22), so placeholders
//   use measured heights directly and a zoom change re-anchors the
//   scroll position by the scale ratio.
// - Position: the current page + offset fraction is saved (throttled)
//   to localStorage and restored on the next visit; the URL carries
//   ?page= (replaceState while scrolling, pushState for jumps / page
//   mode) so back/forward and deep links land on the right page.
//   Scroll sync uses history.replaceState, NOT router.replace — the
//   router reset the window scroll to 0 ~400ms after every restore
//   (measured live 2026-11-22), which wiped "pick up where you left
//   off". On a reload the saved position wins over a stale ?page=.
// - Slots use `justify-content: safe center`: the 970px frame centres
//   when it fits and left-aligns (scrollable right) when zoomed past
//   the viewport, so no part of a page is ever unreachable on the left.
// - Listen (word-by-word follow-along): the floating mode switcher's
//   Listen entry plays in place — the selected reciter's continuous
//   ayah audio, page after page, with each word highlighted in the
//   mushaf page from Quran.com `audio.segments` timings. See the Listen
//   engine (after jumpToPage).
// - Tap-a-line translation: with the layer on (settings sheet, off by
//   default), tapping a mushaf line shows its translation — and
//   transliteration (resource 57) when on — in a panel; the page
//   itself is never altered.
'use client';

import type { LineTapInfo } from '../lib/line-tap';
import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import MushafPageFrame from './MushafPageFrame';
import MushafStatusStrip from './MushafStatusStrip';
import type { MushafPageStatus } from './MushafFixedPage';
import { readPageFlow, writePageFlow } from '../lib/page-flow';
import {
  documentIsRtl,
  fillWidthUserZoom,
  fitOnePageScale,
  scrollLeftFor,
} from '../lib/mushaf-zoom';
import { mushafDesignSpec, mushafFrameHeight } from '../lib/mushaf-fixed-layout';
import { fetchReaderPageCached } from '../lib/reader-page-cache';
import { getSurahById } from '../surahs';
import { getScriptPref, setScriptPref, type QuranScript } from '../lib/script';
import {
  MUSHAF_EDITIONS,
  editionFromSettings,
  linesPerPageForEdition,
  normalizeMushafEditionId,
  scriptForEdition,
  totalPagesForEdition,
  type MushafEditionId,
} from '../lib/mushaf-edition';
import {
  juzFirstPageForEdition,
  surahsOnMushafPageForEdition,
} from '../lib/mushaf-surah-pages';
import {
  convertEditionPage,
  editionPageForVerse,
} from '../lib/mushaf-page-ranges';
import { useT } from '../lib/i18n';
import { readListenSpeed } from '../lib/listen-speed';
import { IconExpand, ImmersiveHint, useImmersive } from './Immersive';
import { loadMistakes, loadProgress, saveProgress, markAttempt, loadSettings, saveSettings } from '../progress';
import { loadBookmarks, saveBookmarks } from '../lib/bookmarks';
import { normalizeArabic } from '../lib/alignment';
import { MODE_EVENT, ayahKeyForRevealedWord, lastReadSlug, requestMode, saveListenPosition, saveMode, type HifzMode } from '../lib/mode';
import { AUDIO_BASE, RECITERS, TRANSLATIONS, stripHtml, translationLangDir, translationLangTag } from '../../quran/lib';
import SurahList from './SurahList';
import { PracticeModeList, ReaderSheet } from './ReaderSheet';
import { useModalBackHandler } from './HifzShared';

export { PracticeModeList, ReaderSheet } from './ReaderSheet';
import type { MushafVerse } from '../lib/fetch';

const PAGE_QUERY_BASE =
  'words=true&word_fields=text_uthmani,text_indopak,line_number,page_number,position,char_type_name&fields=text_uthmani';
/** The page query, with the reciter: `audio=<reciterId>` makes the
 *  by_page endpoint return each verse's `audio.url` plus
 *  `audio.segments` — per-word timings inside the reciter's continuous
 *  ayah audio (see the Listen engine below). */
const pageQuery = (reciterId: number) => `${PAGE_QUERY_BASE}&audio=${reciterId}`;

/** One Quran.com audio segment: [wordIndex0, wordPosition1, startMs,
 *  endMs] — the timings of one word inside its ayah's audio. Verified
 *  live 2026-11-23: every reciter returns one segment per word, in
 *  word order (2:255: 50 segments for 50 words, reciters 2, 3, 7, 12). */
type AudioSegment = [number, number, number, number];
/** MushafVerse plus the reciter audio the by_page endpoint returns when
 *  `audio=<reciterId>` is requested. `audio` is NOT in the shared
 *  MushafVerse type (lib/fetch.ts is outside this worker's files), so
 *  the extension lives here and the fetch casts to it. */
interface MushafVerseWithAudio extends MushafVerse {
  audio?: { url?: string; segments?: AudioSegment[] };
}
/** One playable verse in the Listen queue. */
interface ListenItem {
  key: string;
  url: string;
  segments: AudioSegment[];
  page: number;
}
const MIN_ZOOM = 0.5; // zoom-out below the base scale stays available
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;
/* v1.15 fixed-layout: every page of an edition has the SAME
 * unscaled frame height (linesPerPage slots + padding), so
 * placeholders are exact — no estimate, no scroll compensation
 * for height changes. The value is per edition (see spec below). */

/** Unscaled gap (px) between pages in the continuous list. */
const SLOT_GAP = 24;
/** Pages mounted around the current page (continuous mode):
 *  two ahead pre-rendered, two behind kept ready — bounded
 *  window. Fetch window below runs further ahead still. */
const RENDER_BEHIND = 2;
const RENDER_AHEAD = 2;
/** Pages fetched around the current page. */
const FETCH_BEHIND = 2;
const FETCH_AHEAD = 4;
/** Fetched page data is evicted once it is further than this from the
 *  current page (re-fetch is cheap — the proxy caches for 24h). */
const CACHE_RADIUS = 40;
const FETCH_CONCURRENCY = 3;

const POS_KEY = 'ili_mushaf_reader_pos_v1';

type Mode = 'continuous' | 'page';
interface SavedPos {
  page: number;
  mode: Mode;
  zoom: number;
  frac: number;
  /** Print the page number belongs to. A
   *  position saved before editions existed here has none and is
   *  read as the current edition's page, as before. */
  edition?: MushafEditionId;
}

function clampPage(n: number, totalPages: number): number {
  return Math.min(totalPages, Math.max(1, Math.round(n) || 1));
}

/** Juz number for a page of an edition (largest juz whose first
 *  page in that print is <= it). */
function juzForPage(page: number, edition: MushafEditionId): number {
  const first = juzFirstPageForEdition(edition);
  let juz = 1;
  for (let n = 1; n <= 30; n++) {
    if ((first[n] ?? Infinity) <= page) juz = n;
  }
  return juz;
}

function readSavedPos(): SavedPos | null {
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<SavedPos>;
    if (typeof p.page !== 'number') return null;
    return {
      page: Math.max(1, Math.round(p.page) || 1),
      mode: p.mode === 'page' ? 'page' : 'continuous',
      zoom: typeof p.zoom === 'number' ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, p.zoom)) : 1,
      frac: typeof p.frac === 'number' ? Math.min(1, Math.max(0, p.frac)) : 0,
      edition: normalizeMushafEditionId(p.edition) ?? undefined,
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Reader chrome (Tarteel-clean) — shared with MushafPageView.       */
/*  Top bar: hamburger | centre location pill | bookmark / search /   */
/*  settings. Bottom bar: Mistakes pill, bookmarks, hide toggle,      */
/*  practice-mode picker and the big green mic orb. No gift icon       */
/*  (that was a Premium affordance) and no Tarteel logo, name,         */
/*  artwork or exact text.                                             */
/* ------------------------------------------------------------------ */

function IconMenu({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}
function IconBookmark({ className, filled }: { className?: string; filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 3h12v18l-6-4.5L6 21V3z" />
    </svg>
  );
}
function IconSearch({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}
function IconGear({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.89a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87c.26.6.85 1 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" />
    </svg>
  );
}
function IconBook({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z" />
      <path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
    </svg>
  );
}
function IconEyeOff({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M17.94 17.94A10.6 10.6 0 0 1 12 19c-7 0-10-7-10-7a17.6 17.6 0 0 1 4.06-4.94M9.9 4.24A9.5 9.5 0 0 1 12 4c7 0 10 7 10 7a17.7 17.7 0 0 1-2.16 3.19M14.12 14.12A3 3 0 1 1 9.88 9.88" />
      <path d="M2 2l20 20" />
    </svg>
  );
}
function IconMic({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 1 0-7 0v6A3.5 3.5 0 0 0 12 15z" />
      <path d="M19 11.5a7 7 0 0 1-14 0H3.5a8.5 8.5 0 0 0 7.3 8.4V22h2.4v-2.1a8.5 8.5 0 0 0 7.3-8.4H19z" />
    </svg>
  );
}
function IconClose({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function MushafTopBar({
  title,
  subtitle,
  bookmarked,
  bookmarkAria,
  onToggleBookmark,
  onOpenNav,
  onOpenSettings,
  backHref,
  onImmersive,
}: {
  /** Surah name on the current page (or "Mushaf"). */
  title: string;
  /** "Page N | Juz N" — Hizb is omitted: no hizb dataset exists in the
   *  repo, and the number must not be invented. */
  subtitle: string;
  bookmarked: boolean;
  bookmarkAria: string;
  onToggleBookmark: () => void;
  onOpenNav: () => void;
  onOpenSettings: () => void;
  /** Single-page view: back chevron in place of the hamburger
      (the centre pill still opens the chapter list), so the screen
      carries one header bar, not a back row plus a top bar. */
  backHref?: string;
  /** v1.11 immersive reading (page only). */
  onImmersive?: () => void;
}) {
  const t = useT();
  return (
    <div className="flex items-center gap-1.5 px-2 py-2 sm:gap-2 sm:px-3">
      {backHref ? (
        <Link
          href={backHref}
          aria-label={t('rb.search.goBack')}
          className="press inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-hairline bg-card text-ink"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 rtl:-scale-x-100" aria-hidden="true">
            <path d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
        </Link>
      ) : (
        <button
          type="button"
          onClick={onOpenNav}
          aria-label={t('rb.list.juzSurahLists')}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
        >
          <IconMenu className="h-6 w-6" />
        </button>
      )}
      <button
        type="button"
        onClick={onOpenNav}
        aria-label={t('rb.list.juzSurahLists')}
        className="min-w-0 flex-1 rounded-xl bg-[#F3F4F6] px-3 py-1.5 text-center hover:bg-[#EDEEF0]"
      >
        <span className="block truncate text-sm font-bold leading-tight text-[#111827]">{title}</span>
        <span className="block truncate text-xs leading-tight text-[#6B7280]">{subtitle}</span>
      </button>
      <button
        type="button"
        onClick={onToggleBookmark}
        aria-pressed={bookmarked}
        aria-label={bookmarkAria}
        className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full hover:bg-[#F3F4F6] ${
          bookmarked ? 'text-[#FFB800]' : 'text-[#111827]'
        }`}
      >
        <IconBookmark className="h-6 w-6" filled={bookmarked} />
      </button>
      <Link
        href="/hifz/search"
        aria-label={t('common.search')}
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
      >
        <IconSearch className="h-6 w-6" />
      </Link>
      {onImmersive && (
        <button
          type="button"
          onClick={onImmersive}
          aria-label={t('reader.immersive')}
          data-testid="immersive-button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
        >
          <IconExpand className="h-5 w-5" />
        </button>
      )}
      <button
        type="button"
        onClick={onOpenSettings}
        aria-label={t('reader.readerSettings')}
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
      >
        <IconGear className="h-6 w-6" />
      </button>
    </div>
  );
}

export function MushafBottomBar({
  hideActive,
  onToggleHide,
  onMic,
  onSelectMode,
}: {
  hideActive: boolean;
  onToggleHide: () => void;
  /** Starts Recite mode (mic tap = Recite, as in the reference). */
  onMic: () => void;
  /** Practice-mode picker (Reading / Recite / Listen / Memorise / Test). */
  onSelectMode?: (m: HifzMode) => void;
}) {
  const t = useT();
  const [modesOpen, setModesOpen] = useState(false);
  return (
    <div className="safe-bottom-4 pointer-events-none fixed inset-x-0 z-40">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 sm:px-4">
        <div className="pointer-events-auto flex items-center gap-2">
          <Link
            href="/hifz/mistakes"
            className="inline-flex min-h-11 min-w-0 items-center truncate rounded-full bg-white px-3.5 py-2 text-sm font-bold text-[#111827] shadow-md ring-1 ring-[#E8EAED] hover:bg-[#F3F4F6]"
          >{t('rb.common.mistakes')}</Link>
          <Link
            href="/hifz/bookmarks"
            aria-label={t('rb.list.tabBookmarks')}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white text-[#111827] shadow-md ring-1 ring-[#E8EAED] hover:bg-[#F3F4F6]"
          >
            <IconBook className="h-5 w-5" />
          </Link>
          <button
            type="button"
            onClick={onToggleHide}
            aria-pressed={hideActive}
            aria-label={hideActive ? t('reader.showVerses') : t('reader.hideWords')}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full shadow-md ring-1 ring-[#E8EAED] hover:bg-[#F3F4F6] ${
              hideActive ? 'bg-[#102E26] text-white' : 'bg-white text-[#111827]'
            }`}
          >
            <IconEyeOff className="h-5 w-5" />
          </button>
          {onSelectMode && (
            <button
              type="button"
              onClick={() => setModesOpen(true)}
              aria-label={t('mode.practiceMode')}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white text-[#111827] shadow-md ring-1 ring-[#E8EAED] hover:bg-[#F3F4F6]"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-5 w-5" aria-hidden="true">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onMic}
          aria-label={t('rb.dash.reciteCoach')}
          className="mic-btn pointer-events-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-md ring-1 ring-[#E8EAED] transition-transform hover:scale-105 active:scale-95"
        >
          <IconMic className="h-6 w-6" />
        </button>
      </div>
      {onSelectMode && (
        <ReaderSheet open={modesOpen} onClose={() => setModesOpen(false)} side="right" title={t('mode.practiceMode')}>
          <PracticeModeList
            onSelect={(m) => {
              setModesOpen(false);
              onSelectMode(m);
            }}
          />
        </ReaderSheet>
      )}
    </div>
  );
}


/* ------------------------------------------------------------------ */
/*  One slot in the list: a mounted frame, or a sized placeholder.     */
/* ------------------------------------------------------------------ */

const ReaderSlot = memo(function ReaderSlot({
  page,
  verses,
  failed,
  height,
  script,
  edition,
  compactText,
  hidden,
  revealed,
  frequentMistakes,
  mistakeMarkingOn,
  tajweedOn,
  activeWord,
  onLineTap,
  registerSlot,
  onRetry,
  onPageStatus,
}: {
  page: number;
  verses: MushafVerse[] | undefined;
  failed: boolean;
  edition: MushafEditionId;
  /** Measured unscaled height, or undefined while unmeasured. */
  height: number | undefined;
  script: QuranScript;
  compactText: boolean;
  hidden: boolean;
  revealed: number;
  frequentMistakes: ReadonlySet<string>;
  mistakeMarkingOn: boolean;
  tajweedOn: boolean;
  /** Word-by-word Listen highlight for this page (null elsewhere). */
  activeWord: { verseKey: string; wordIndex: number } | null;
  /** Tap-a-line translation layer (undefined when the layer is off). */
  onLineTap?: (info: LineTapInfo) => void;
  registerSlot: (n: number, el: HTMLDivElement | null) => void;
  onRetry: (n: number) => void;
  onPageStatus?: (status: MushafPageStatus | null) => void;
}) {
  const t = useT();
  // Stable per page: an inline ref would be re-invoked (null, then el)
  // on every parent re-render, churning the ResizeObserver.
  const ref = useCallback((el: HTMLDivElement | null) => registerSlot(page, el), [page, registerSlot]);
  // v1.35 scroll stability: the slot box is EXACTLY the edition's
  // frame height in every state (mounted / placeholder / failed), so
  // mounting, unmounting or a background load can never move the
  // pages around it. Dimensions come from the edition spec, never a
  // hardcoded height; the column zoom scales the whole box.
  const spec = mushafDesignSpec(edition);
  const frameH = mushafFrameHeight(spec);
  return (
    <div
      ref={ref}
      data-page={page}
      // safe center: the 970px frame centres when it fits and
      // left-aligns (scrollable right) when zoomed past the viewport.
      className="ili-mushaf-slot flex"
      style={{ justifyContent: 'safe center', marginBottom: SLOT_GAP, height: frameH }}
    >
      <div style={{ width: spec.designWidth, height: frameH, flexShrink: 0 }}>
        {verses ? (
          <MushafPageFrame
            page={page}
            verses={verses}
            script={script}
            edition={edition}
            compactText={compactText}
            hidden={hidden}
            revealed={revealed}
            frequentMistakes={frequentMistakes}
            mistakeMarkingOn={mistakeMarkingOn}
            tajweedOn={tajweedOn}
            activeWord={activeWord}
            onLineTap={onLineTap}
            onPageStatus={onPageStatus}
          />
        ) : failed ? (
          // Failed state keeps the exact frame height too (v1.35: it
          // used to collapse to content height, shifting every page
          // below it and the scroll anchor with it).
          <div
            data-page-placeholder={page}
            className="ili-mushaf-placeholder flex flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-[#FFB800] bg-[#F4F5F7] p-6 text-center shadow-sm"
            style={{ height: frameH, boxSizing: 'border-box' }}
          >
            <p className="text-sm font-semibold text-[#111827]">{t('reader.pageFailed').replace('{page}', String(page))}</p>
            <p className="mt-1 text-xs text-[#6B7280]">{t('reader.checkConnection')}</p>
            <button
              type="button"
              onClick={() => onRetry(page)}
              className="mt-3 min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white"
            >
              {t('reader.retryPage').replace('{page}', String(page))}
            </button>
          </div>
        ) : (
          // Placeholder: keeps the scrollbar and every page below it in
          // place until the real page mounts. Height is the edition's
          // exact frame height (== mounted height, from the spec and
          // the column zoom scale) — never a measured/estimated value
          // that could differ from the mounted page by a few px and
          // shift the anchor on swap. `height` (measured) is retained
          // in props for the spacer maths but no longer sizes this box.
          <div
            data-page-placeholder={page}
            data-measured-height={height}
            style={{
              height: frameH,
              aspectRatio: `${spec.designWidth} / ${frameH}`,
              boxSizing: 'border-box',
              contain: 'layout paint',
            }}
            className="ili-mushaf-placeholder overflow-hidden rounded-2xl border border-[#E8EAED] bg-white p-6 shadow-sm"
            aria-label={t('reader.loadingAria').replace('{page}', String(page))}
          >
            <div className="mx-auto h-4 w-32 animate-pulse rounded bg-[#E8EAED]" />
            <div className="mx-auto mt-6 space-y-4">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-8 animate-pulse rounded bg-[#E8EAED]/70" />
              ))}
            </div>
            <p className="mt-6 text-center text-xs text-[#6B7280]">{t('reader.loadingPage').replace('{page}', String(page)).replace('{total}', String(totalPagesForEdition(edition)))}</p>
          </div>
        )}
      </div>
    </div>
  );
});


function MushafReaderInner() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<Mode>('continuous');
  const [pageStatus, setPageStatus] = useState<MushafPageStatus | null>(null);
  const [zoom, setZoom] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pages, setPages] = useState<Map<number, MushafVerseWithAudio[]>>(() => new Map());
  const [failed, setFailed] = useState<Set<number>>(() => new Set());
  const [heights, setHeights] = useState<Map<number, number>>(() => new Map());
  const [fitScale, setFitScale] = useState(1);
  const [toolbarH, setToolbarH] = useState(60);
  const [navOpen, setNavOpen] = useState(false);
  const { immersive, setImmersive, hint: immersiveHint, tapHandlers: immersiveTap } = useImmersive();
  /* v1.12 immersive jump fix (Mehran's phone, 2026-12-14: "the
     screen is attached top ... it went to top"). Three faults:
     1. The spacer collapsed to 0, so at the top of the document
        (scrollY ~0, where scrollBy(-h) clamps) the page landed at
        pt-4 under the status bar. The spacer now collapses only
        to the safe-area top inset, so the page sits properly
        below the status bar in immersive too.
     2. Exit (tap / Escape, inside useImmersive) bypassed the old
        toggleImmersive scroll compensation entirely, so exiting
        jumped by the full toolbar height. Compensation now runs
        in a layout effect on ANY immersive change, before paint.
     3. Chrome scroll anchoring could apply its own adjustment for
        the spacer change on top of the manual one (double shift);
        the root opts out with overflow-anchor:none below, like
        ReaderScreen's scroller already does.
     At scrollY 0 the document top is the anchor both ways (no
     scroll shift -- the page simply sits below bar / inset);
     mid-scroll, scroll shifts by the spacer delta so the ayah in
     view stays exactly put. */
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const prevSpacerHRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const h = spacerRef.current?.offsetHeight ?? 0;
    const prev = prevSpacerHRef.current;
    prevSpacerHRef.current = h;
    if (prev === null || h === prev) return;
    if (window.scrollY > 0) {
      window.scrollTo({ top: Math.max(0, window.scrollY + (h - prev)), behavior: 'auto' });
    }
  }, [immersive, toolbarH]);
  // System Back leaves immersive first, instead of leaving the
  // Mushaf screen altogether (v1.12 bug sweep).
  useModalBackHandler(immersive, () => {
    setImmersive(false);
    return true;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Reader view state (same preferences as the single-page view).
  // Edition: one of the original four 15-line prints, each with
  // its real page/line layout. The script follows the edition, exactly
  // as in the landing reader; the stored choice is the shared
  // `mushafEdition` setting, so Mushaf Type / Settings / here agree.
  const [edition, setEdition] = useState<MushafEditionId>('madani-1405');
  const editionRef = useRef<MushafEditionId>('madani-1405');
  const totalPages = totalPagesForEdition(edition);
  const totalPagesRef = useRef(totalPages);
  const script = scriptForEdition(edition);
  const [compactText, setCompactText] = useState(false);
  const [hideVerses, setHideVerses] = useState(false);
  const [revealedMap, setRevealedMap] = useState<Record<number, number>>({});
  const [peekCount, setPeekCount] = useState(0);
  // Stage 5 (§6): bookmark the current Mushaf page. One list, shared with
  // the bookmarks page — toggling here adds/removes the same entry there.
  const [pageBookmarked, setPageBookmarked] = useState(false);
  useEffect(() => {
    try {
      setPageBookmarked(
        loadBookmarks().some((b) => b.kind === 'page' && b.page === currentPage),
      );
    } catch {
      setPageBookmarked(false);
    }
  }, [currentPage]);
  // Hide Verses is a persisted setting (audit M8): restore the saved
  // choice on mount so the blur survives a reload, like the reader's
  // own Hide button. Mode switches (memorise/reading below) still
  // flip it in-session only.
  useEffect(() => {
    try {
      setHideVerses(loadSettings().hideVerses ?? false);
    } catch {
      /* default stands */
    }
  }, []);
  const togglePageBookmark = useCallback(() => {
    try {
      const list = loadBookmarks();
      const exists = list.some((b) => b.kind === 'page' && b.page === currentPage);
      const next = exists
        ? list.filter((b) => !(b.kind === 'page' && b.page === currentPage))
        : [...list, { kind: 'page' as const, page: currentPage, addedAt: Date.now() }];
      saveBookmarks(next);
      setPageBookmarked(!exists);
    } catch {
      /* storage unavailable — the button just doesn't persist */
    }
  }, [currentPage]);
  // Peek recording (Stage 4): one peek per ayah per page-view, recorded
  // as help-needed (markAttempt 'peek' — streak reset + revision queue).
  const peekedAyahsRef = useRef<Set<string>>(new Set());
  const recordPeek = useCallback((surah: number, ayah: number) => {
    const key = `${surah}:${ayah}`;
    if (peekedAyahsRef.current.has(key)) return;
    peekedAyahsRef.current.add(key);
    try {
      saveProgress(markAttempt(loadProgress(), surah, ayah, 'peek'));
    } catch {
      /* storage unavailable — the reveal still works */
    }
  }, []);
  const recordPeekForPage = useCallback(
    (pageVerses: MushafVerse[] | undefined, revealedIdx: number) => {
      if (!pageVerses) return;
      const hit = ayahKeyForRevealedWord(pageVerses, script, revealedIdx);
      if (hit) recordPeek(hit.surah, hit.ayah);
    },
    [recordPeek, script],
  );
  const recordPeekRestForPage = useCallback(
    (pageVerses: MushafVerse[] | undefined) => {
      if (!pageVerses) return;
      for (const v of pageVerses) {
        const [s, a] = v.verse_key.split(':').map(Number);
        if (Number.isInteger(s) && Number.isInteger(a)) recordPeek(s, a);
      }
    },
    [recordPeek],
  );

  /* Floating mode switcher (Stage 4): Memorise hides the words here,
     Reading shows them again, and Listen now plays in place too (the
     Listen engine below) — only Recite / Test navigate away, exactly
     as the switcher did. Switching mode stops Listen first (Stage 3
     contract: never abandon playing audio invisibly). */
  useEffect(() => {
    const onMode = (e: Event) => {
      const m = (e as CustomEvent<{ mode: HifzMode }>).detail?.mode;
      if (m === 'memorise') {
        e.preventDefault();
        stopListenRef.current();
        setHideVerses(true);
        setRevealedMap({});
        setPeekCount(0);
        saveMode('memorise');
      } else if (m === 'reading') {
        e.preventDefault();
        stopListenRef.current();
        setHideVerses(false);
        setRevealedMap({});
        setPeekCount(0);
        saveMode('reading');
      } else if (m === 'listen') {
        e.preventDefault();
        startListenRef.current();
      }
    };
    window.addEventListener(MODE_EVENT, onMode);
    return () => window.removeEventListener(MODE_EVENT, onMode);
  }, []);
  const [frequentMistakes, setFrequentMistakes] = useState<ReadonlySet<string>>(() => new Set());
  const [mistakeMarkingOn, setMistakeMarkingOn] = useState(true);
  // Tajweed colours (display only): the existing "Show Tajweed colours"
  // setting, previously applied only on the surah reader — now also here.
  const [tajweedOn, setTajweedOn] = useState(false);
  // Listen (word-by-word follow-along in the reader): the selected
  // reciter's continuous ayah audio, with per-word timings from
  // Quran.com `audio.segments` driving the in-page highlight.
  const [reciterId, setReciterId] = useState(7);
  const reciterIdRef = useRef(7);
  const [listenActive, setListenActive] = useState(false);
  const [listenPaused, setListenPaused] = useState(false);
  const [listenAyah, setListenAyah] = useState<string | null>(null);
  const [listenPage, setListenPage] = useState(0);
  // v1.35: manual scroll during Listen is respected — a user gesture
  // turns follow off (page advances no longer yank the viewport
  // back); tapping the sounding-ayah label in the Listen bar turns
  // it back on and returns to the ayah. Reset on start/stop.
  const [listenFollow, setListenFollow] = useState(true);
  const listenFollowRef = useRef(true);
  const [listenNote, setListenNote] = useState('');
  const [activeWord, setActiveWord] = useState<{ verseKey: string; wordIndex: number } | null>(null);
  // Tap-a-line translation layer (off by default): the translation is
  // the shared settings translation (the same 104 the surah reader
  // uses); transliteration is Quran.com resource 57, fetched alongside
  // it. Nothing is rendered into the mushaf page — the translation
  // appears in a panel below the reader instead.
  const [mushafTranslationId, setMushafTranslationId] = useState(20);
  const mushafTranslationIdRef = useRef(20);
  const [tapTransOn, setTapTransOn] = useState(false);
  const [showTranslit, setShowTranslit] = useState(false);
  const showTranslitRef = useRef(false);
  const [transPanel, setTransPanel] = useState<{ verses: { key: string; arabic: string }[] } | null>(null);
  const [transData, setTransData] = useState<
    Map<string, { translation: string; transliteration: string; failed: boolean }>
  >(() => new Map());
  const toggleTajweed = useCallback(() => {
    setTajweedOn((prev) => {
      const next = !prev;
      try {
        saveSettings({ ...loadSettings(), tajweedColors: next });
      } catch {
        /* storage unavailable — the toggle still applies this session */
      }
      return next;
    });
  }, []);

  // (Jump-to-page/surah/juz/ayah used to live in the chapter sheet;
  // the sheet is lists-only now — see the chapter sheet below.)

  // Refs (mirrors for handlers that must not re-subscribe).
  const pagesRef = useRef(pages);
  const failedRef = useRef(failed);
  const heightsRef = useRef(heights);
  // Listen engine refs (see the engine after jumpToPage): the queue,
  // the run (current page + a page being waited on), the verse now
  // sounding (for segment lookup on timeupdate), the last highlighted
  // word (so timeupdate only re-renders when the word changes), and
  // the mode-handler handoffs (the MODE_EVENT listener is registered
  // once, before the engine functions exist).
  const listenAudioRef = useRef<HTMLAudioElement | null>(null);
  const listenQueueRef = useRef<ListenItem[]>([]);
  const listenRunRef = useRef<{ page: number; waitingPage: number | null } | null>(null);
  const listenCurrentRef = useRef<{ key: string; segments: AudioSegment[] } | null>(null);
  const activeWordRef = useRef<{ verseKey: string; wordIndex: number } | null>(null);
  const stopListenRef = useRef<() => void>(() => {});
  const startListenRef = useRef<() => void>(() => {});
  const playListenVerseRef = useRef<() => void>(() => {});
  // Translation-panel cache, keyed "verseKey:translationIds".
  const transCacheRef = useRef(new Map<string, { translation: string; transliteration: string }>());
  const fetchingRef = useRef<Set<number>>(new Set());
  const slotEls = useRef<Map<number, HTMLDivElement>>(new Map());
  const cumRef = useRef<number[]>([]);
  const scaleRef = useRef(1);
  const fitScaleRef = useRef(1);
  const zoomRef = useRef(1);
  const currentPageRef = useRef(1);
  const modeRef = useRef<Mode>('continuous');
  const toolbarHRef = useRef(60);
  const pendingScrollRef = useRef<{ page: number; frac: number } | null>(null);
  // True from mount until the restore scroll has landed and the layout
  // has settled — while true, scroll events must not save/sync, or a
  // stray event at scrollY 0 overwrites the saved spot with page 1.
  const restoringRef = useRef(false);
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Raw stored position as it was when this session mounted, and the
  // raw string this session last wrote (see savePosition). The pagehide
  // guard uses them to tell a spot this session owns from one written
  // mid-session by something else (another tab, an external write).
  const storedAtMountRef = useRef<string | null>(null);
  const lastSavedRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const urlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = useRef(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const scale = fitScale * zoom;

  /* ------------------------- initial state ------------------------ */
  useEffect(() => {
    try {
      storedAtMountRef.current = window.localStorage.getItem(POS_KEY);
    } catch {
      storedAtMountRef.current = null;
    }
    const saved = readSavedPos();
    const qPage = Number(searchParams.get('page'));
    const qMode = searchParams.get('mode');
    // The print being read (shared mushafEdition setting). A saved
    // page from a different print converts by ayah, so switching
    // lines-per-page in Settings never lands a surah away.
    let ed: MushafEditionId = 'madani-1405';
    try {
      ed = editionFromSettings(loadSettings(), getScriptPref());
    } catch {
      /* default stands */
    }
    editionRef.current = ed;
    setEdition(ed);
    totalPagesRef.current = totalPagesForEdition(ed);
    const savedPage =
      saved && saved.edition && saved.edition !== ed
        ? convertEditionPage(saved.edition, saved.page, ed)
        : saved?.page;
    const savedFrac =
      saved && saved.edition && saved.edition !== ed ? 0 : saved?.frac ?? 0;
    // On a RELOAD the URL's ?page= is stale: it reflects the last
    // scroll sync (400ms debounce, and never on pagehide), while the
    // saved position is written on pagehide too — so the saved spot is
    // fresher. Prefer it on reload; a fresh navigation (deep link)
    // still honours ?page=.
    const navEntry = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    const isReload = navEntry?.type === 'reload';
    const fromUrl =
      Number.isInteger(qPage) && qPage >= 1 && qPage <= totalPagesForEdition(ed);
    const page = clampPage(
      isReload && saved ? savedPage ?? 1 : fromUrl ? qPage : savedPage ?? 1,
      totalPagesForEdition(ed),
    );
    // Page flow (v1.19): continuous is the default. Priority is a
    // deep-link ?mode=, then the EXPLICIT stored preference
    // (written only when the user picks a flow), then the
    // continuous default. The saved position's mode is NOT used:
    // it was recorded automatically from whatever flow was active
    // (v1.18's one-page default included), so honouring it would
    // perpetuate a default the user never chose.
    const nextMode: Mode =
      !isReload && (qMode === 'page' || qMode === 'continuous')
        ? qMode
        : readPageFlow();
    const nextZoom = saved?.zoom ?? 1;
    setMode(nextMode);
    modeRef.current = nextMode;
    setZoom(nextZoom);
    zoomRef.current = nextZoom;
    setCurrentPage(page);
    currentPageRef.current = page;
    // A deep link lands at the top of its page; a restore keeps the
    // saved offset within the page.
    pendingScrollRef.current = { page, frac: fromUrl && !isReload ? 0 : savedFrac };
    restoringRef.current = true;
    try {
      if (searchParams.get('memorize') === '1') setHideVerses(true);
      const raw = localStorage.getItem('ili_hifz_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          mushafLines?: number;
          highlightMistakes?: boolean;
          tajweedColors?: boolean;
        };
        if (parsed.mushafLines === 16) setCompactText(true);
        if (parsed.highlightMistakes === false) setMistakeMarkingOn(false);
        if (parsed.tajweedColors === true) setTajweedOn(true);
      }
      // Listen + translation layer: the shared reciter / translation
      // settings (same source the surah reader uses), plus the reader's
      // own tap-layer toggles (off by default).
      const s = loadSettings();
      setReciterId(s.reciterId);
      reciterIdRef.current = s.reciterId;
      setMushafTranslationId(s.translationId);
      mushafTranslationIdRef.current = s.translationId;
      if (window.localStorage.getItem('ili_mushaf_tap_trans_v1') === '1') setTapTransOn(true);
      if (window.localStorage.getItem('ili_mushaf_show_translit_v1') === '1') {
        setShowTranslit(true);
        showTranslitRef.current = true;
      }
    } catch {
      /* defaults */
    }
    setMounted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------------- mistake-history marking -------------------- */
  useEffect(() => {
    if (!mounted) return;
    try {
      if (!mistakeMarkingOn) return;
      const counts = new Map<string, number>();
      for (const m of loadMistakes()) {
        const word = normalizeArabic(m.expected || m.word || '');
        if (!word || typeof m.surah !== 'number' || typeof m.ayah !== 'number') continue;
        const key = `${m.surah}:${m.ayah}:${word}`;
        counts.set(key, (counts.get(key) ?? 0) + Math.max(1, m.attempts || 1));
      }
      const frequent = new Set<string>();
      for (const [key, total] of counts) {
        if (total >= 2) frequent.add(key);
      }
      setFrequentMistakes(frequent);
    } catch {
      /* no marking */
    }
  }, [mounted, mistakeMarkingOn]);

  /* ------------------------- measurements ------------------------- */
  // Fit scale: the edition's fixed design width scaled to container width (v1.15).
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const cs = getComputedStyle(el);
      const w =
        el.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0');
      if (w > 0) {
        const spec = mushafDesignSpec(editionRef.current);
        let next = Math.min(1, w / spec.designWidth);
        if (modeRef.current === 'page') {
          // One-page fit (v1.18): measured viewport height minus
          // toolbar, bottom bar and the adaptive banner reserve.
          const banner =
            parseFloat(
              getComputedStyle(document.documentElement).getPropertyValue(
                '--ili-ad-banner-h',
              ) || '0',
            ) || 0;
          const availH =
            window.innerHeight - toolbarHRef.current - 76 - banner;
          next = Math.min(
            1,
            fitOnePageScale(w, availH, spec.designWidth, mushafFrameHeight(spec)),
          );
        }
        fitScaleRef.current = next;
        setFitScale((prev) => (Math.abs(prev - next) < 0.001 ? prev : next));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted, edition, mode, toolbarH]);

  // Keep the ayah in view when the FIT scale changes (rotation,
  // rotation or banner reserve landing): content height
  // scales by next/prev around the spacer, so scroll follows by
  // the same ratio. Zoom changes do not touch fitScale (applyZoom
  // anchors those itself), and the restore window is excluded —
  // the pending-scroll restore owns the position then.
  const prevFitScaleRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const prev = prevFitScaleRef.current;
    prevFitScaleRef.current = fitScale;
    if (prev === null || prev === fitScale || prev <= 0) return;
    if (!mounted || restoringRef.current || window.scrollY <= 0) return;
    const anchor = spacerRef.current?.offsetHeight ?? toolbarHRef.current;
    window.scrollTo({
      top: anchor + (window.scrollY - anchor) * (fitScale / prev),
      behavior: 'auto',
    });
  }, [fitScale, mounted]);

  // Toolbar height (the fixed toolbar wraps on narrow screens) — the
  // content spacer below it follows this value.
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const h = el.offsetHeight;
      if (h > 0) {
        toolbarHRef.current = h;
        setToolbarH((prev) => (prev === h ? prev : h));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted, navOpen, settingsOpen, immersive]);

  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  // Cumulative unscaled page offsets (for the current-page estimate).
  // cum[n] = unscaled offset of the top of page n from the content top.
  useEffect(() => {
    const cum: number[] = new Array(totalPages + 2).fill(0);
    for (let n = 2; n <= totalPages + 1; n++) {
      cum[n] = cum[n - 1] + (heightsRef.current.get(n - 1) ?? mushafFrameHeight(mushafDesignSpec(editionRef.current))) + SLOT_GAP;
    }
    cumRef.current = cum;
  }, [heights, totalPages]);

  /* ------------------ slot height observation --------------------- */
  // One ResizeObserver for all slots. A slot's contentRect height is its
  // UNSCALED layout height (verified: `zoom` does not change it), which
  // is exactly what placeholders need. When a page above the viewport
  // mounts with a real height different from its placeholder estimate,
  // the scroll position is adjusted by the difference so the page under
  // the reader's eyes does not move.
  const slotObserverRef = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      // v1.35: batch the whole callback — reads first, then ONE
      // net scroll compensation and ONE state write. The old code
      // scrollBy'd per entry, so a burst of intermediate heights
      // (the perf-transition tween) made the viewport chase each
      // one and visibly reverse. Slot height is the edition's exact
      // frame height in every state now, so a measurement within
      // 2px of it is recorded AS the exact height and never
      // compensates or re-renders.
      const exactH = mushafFrameHeight(mushafDesignSpec(editionRef.current));
      let changed = false;
      let compensate = 0;
      const aboveFold = (spacerRef.current?.offsetHeight ?? toolbarHRef.current) + 4;
      for (const entry of entries) {
        const n = Number((entry.target as HTMLElement).dataset.page);
        if (!n) continue;
        const measured = entry.contentRect.height;
        if (measured <= 0) continue;
        const h = Math.abs(measured - exactH) < 2 ? exactH : measured;
        const old = heightsRef.current.get(n);
        if (old !== undefined && Math.abs(old - h) < 1) continue;
        heightsRef.current.set(n, h);
        changed = true;
        if (old !== undefined && Math.abs(old - h) >= 2) {
          const rect = (entry.target as HTMLElement).getBoundingClientRect();
          if (rect.bottom < aboveFold) compensate += (h - old) * scaleRef.current;
        }
      }
      if (compensate !== 0) window.scrollBy(0, compensate);
      if (changed) setHeights(new Map(heightsRef.current));
    });
    slotObserverRef.current = observer;
    // Observe any slots already registered.
    slotEls.current.forEach((el) => observer.observe(el));
    return () => {
      observer.disconnect();
      slotObserverRef.current = null;
    };
  }, [mounted]);

  const registerSlot = useCallback((n: number, el: HTMLDivElement | null) => {
    if (el) {
      slotEls.current.set(n, el);
      slotObserverRef.current?.observe(el);
    } else {
      const prev = slotEls.current.get(n);
      if (prev) slotObserverRef.current?.unobserve(prev);
      slotEls.current.delete(n);
    }
  }, []);

  /* ------------------------- data fetching ------------------------ */
  const fetchPage = useCallback(async (n: number): Promise<void> => {
    if (pagesRef.current.has(n) || fetchingRef.current.has(n)) return;
    fetchingRef.current.add(n);
    const ed = editionRef.current;
    try {
      let verses: MushafVerseWithAudio[];
      if (ed === 'madani-1405') {
        const res = await fetch(`https://www.iloveislam.life/api/quran/verses/by_page/${n}?${pageQuery(reciterIdRef.current)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        verses = (data?.verses ?? []) as MushafVerseWithAudio[];
      } else {
        // Other prints: the edition-aware reader-page route regroups
        // the words onto this print's own pages/lines. It carries no
        // audio, so Listen's per-ayah audio + word timings merge in
        // from the 1-2 Madani pages holding the same ayahs (audio is
        // per ayah, identical in every print).
        // v1.15 offline page cache: previously read pages render
        // with no network (audio merge below is best-effort).
        const data = await fetchReaderPageCached(n, ed);
        verses = (data?.verses ?? []) as MushafVerseWithAudio[];
        const first = verses[0]?.verse_key;
        const last = verses[verses.length - 1]?.verse_key;
        if (first && last) {
          const v1From = editionPageForVerse('madani-1405', first);
          const v1To = editionPageForVerse('madani-1405', last);
          const audioByKey = new Map<string, MushafVerseWithAudio['audio']>();
          for (let vp = v1From; vp <= v1To; vp++) {
            try {
              const ares = await fetch(
                `https://www.iloveislam.life/api/quran/verses/by_page/${vp}?${pageQuery(reciterIdRef.current)}`,
              );
              if (!ares.ok) continue;
              const adata = await ares.json();
              for (const av of (adata?.verses ?? []) as MushafVerseWithAudio[]) {
                if (av.audio?.url) audioByKey.set(av.verse_key, av.audio);
              }
            } catch {
              /* offline: cached page still renders, without Listen audio */
            }
          }
          for (const v of verses) {
            const audio = audioByKey.get(v.verse_key);
            if (audio) v.audio = audio;
          }
        }
      }
      // The print changed while fetching: this page belongs to the
      // old layout — never cache it under the new print's numbers.
      if (editionRef.current !== ed) return;
      const next = new Map(pagesRef.current);
      next.set(n, verses);
      // Evict data far from the current page — long sessions stay light.
      const cur = currentPageRef.current;
      for (const key of [...next.keys()]) {
        if (Math.abs(key - cur) > CACHE_RADIUS) next.delete(key);
      }
      pagesRef.current = next;
      setPages(next);
    } catch {
      const nextFailed = new Set(failedRef.current);
      nextFailed.add(n);
      failedRef.current = nextFailed;
      setFailed(nextFailed);
    } finally {
      fetchingRef.current.delete(n);
    }
  }, []);

  const pumpFetches = useCallback(() => {
    const cur = currentPageRef.current;
    const lo = Math.max(1, cur - FETCH_BEHIND);
    const hi = Math.min(totalPagesRef.current, cur + FETCH_AHEAD);
    const wanted: number[] = [];
    for (let n = lo; n <= hi; n++) wanted.push(n);
    wanted.sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur));
    let started = 0;
    for (const n of wanted) {
      if (started >= FETCH_CONCURRENCY) break;
      if (pagesRef.current.has(n) || fetchingRef.current.has(n) || failedRef.current.has(n)) continue;
      started++;
      void fetchPage(n);
    }
  }, [fetchPage]);

  useEffect(() => {
    if (!mounted) return;
    pumpFetches();
  }, [mounted, currentPage, mode, pumpFetches]);

  const retryPage = useCallback(
    (n: number) => {
      const nextFailed = new Set(failedRef.current);
      nextFailed.delete(n);
      failedRef.current = nextFailed;
      setFailed(nextFailed);
      void fetchPage(n);
    },
    [fetchPage],
  );

  /* ----------------- reciter / translation settings ---------------- */
  // Changing the reciter drops every cached page: the segments belong
  // to the reciter, so each page must refetch with the new reciter's
  // audio + timings. Listen stops first (its queue holds the old
  // reciter's clips).
  const changeReciter = useCallback(
    (id: number) => {
      stopListenRef.current();
      setReciterId(id);
      reciterIdRef.current = id;
      try {
        saveSettings({ ...loadSettings(), reciterId: id });
      } catch {
        /* storage unavailable — the picker still applies this session */
      }
      pagesRef.current = new Map();
      setPages(new Map());
      failedRef.current = new Set();
      setFailed(new Set());
      fetchingRef.current = new Set();
      pumpFetches();
    },
    [pumpFetches],
  );

  // The Mushaf translation is the shared settings translation (the
  // same 104 the surah reader uses) — one source of truth.
  const changeTranslation = useCallback((id: number) => {
    setMushafTranslationId(id);
    mushafTranslationIdRef.current = id;
    try {
      saveSettings({ ...loadSettings(), translationId: id });
    } catch {
      /* storage unavailable — the picker still applies this session */
    }
  }, []);

  const toggleTapTrans = useCallback(() => {
    setTapTransOn((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('ili_mushaf_tap_trans_v1', next ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
      if (!next) setTransPanel(null);
      return next;
    });
  }, []);

  const toggleTranslit = useCallback(() => {
    setShowTranslit((prev) => {
      const next = !prev;
      showTranslitRef.current = next;
      try {
        window.localStorage.setItem('ili_mushaf_show_translit_v1', next ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  /* --------------------- position save / restore ------------------ */
  const savePosition = useCallback(() => {
    try {
      const el = slotEls.current.get(currentPageRef.current);
      let frac = 0;
      if (el) {
        const r = el.getBoundingClientRect();
        const h = r.height;
        if (h > 0) frac = Math.min(1, Math.max(0, ((spacerRef.current?.offsetHeight ?? toolbarHRef.current) - r.top) / h));
      }
      const raw = JSON.stringify({ page: currentPageRef.current, mode: modeRef.current, zoom: zoomRef.current, frac, edition: editionRef.current });
      window.localStorage.setItem(POS_KEY, raw);
      lastSavedRef.current = raw;
    } catch {
      /* storage unavailable */
    }
  }, []);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(savePosition, 800);
  }, [savePosition]);

  const syncUrl = useCallback((push: boolean) => {
    if (urlTimerRef.current) clearTimeout(urlTimerRef.current);
    urlTimerRef.current = setTimeout(() => {
      const url = `/hifz/mushaf?page=${currentPageRef.current}&mode=${modeRef.current}`;
      if (push) {
        router.push(url, { scroll: false });
      } else {
        // Scroll sync must NOT go through the router: router.replace
        // resets the window scroll to 0 (measured live 2026-11-22 —
        // the replace lands ~400ms after the restore scroll and yanks
        // it back to page 1). history.replaceState only rewrites the
        // address bar, so the scroll position is untouched.
        // But a pending scroll-sync must NEVER rewrite the URL after
        // the user has navigated away: a drawer link's router.push
        // lands first, and this timer firing 400ms later would
        // replaceState the URL back to /hifz/mushaf — the App Router
        // then abandons the in-flight navigation (measured live
        // 2026-11-28: a Juz 29 tap's pushState was reverted 423ms
        // later and the drawer closed without navigating). Only
        // rewrite the URL while we are still on this page.
        if (window.location.pathname === '/hifz/mushaf') {
          window.history.replaceState(null, '', url);
        }
      }
    }, 400);
  }, [router]);

  /* Mushaf edition change: convert the current page
   * by ayah into the new print, drop every cached page/height (they
   * belong to the old layout), persist the shared mushafEdition
   * setting + script pref, and land at the top of the converted
   * page under the restore guard. */
  const changeEdition = useCallback(
    (id: MushafEditionId) => {
      if (id === editionRef.current) return;
      stopListenRef.current();
      const target = convertEditionPage(
        editionRef.current,
        currentPageRef.current,
        id,
      );
      editionRef.current = id;
      setEdition(id);
      totalPagesRef.current = totalPagesForEdition(id);
      pagesRef.current = new Map();
      setPages(new Map());
      failedRef.current = new Set();
      setFailed(new Set());
      // In-flight fetches belong to the old print and discard on
      // completion (edition guard in fetchPage); clear their markers
      // so the new print's pages fetch at once instead of waiting
      // for a page change to re-pump.
      fetchingRef.current = new Set();
      heightsRef.current = new Map();
      setHeights(new Map());
      currentPageRef.current = target;
      setCurrentPage(target);
      setRevealedMap({});
      setPeekCount(0);
      pendingScrollRef.current = { page: target, frac: 0 };
      restoringRef.current = true;
      try {
        saveSettings({ ...loadSettings(), mushafEdition: id, mushafLinesPerPage: linesPerPageForEdition(id) });
        setScriptPref(scriptForEdition(id));
      } catch {
        /* storage unavailable — the choice applies this session */
      }
      scheduleSave();
      syncUrl(false);
      pumpFetches();
    },
    [pumpFetches, scheduleSave, syncUrl],
  );

  // Save on page hide (the reliable moment before the tab goes away).
  // But never clobber a stored spot this session doesn't own: if the
  // stored value changed after mount to something this session never
  // wrote (another tab, or an external write), it is fresher than this
  // session's page — leave it alone. Without this, a session that
  // never moved (e.g. opened at page 1) wipes a newer stored position
  // on unload, and the next visit restarts at page 1.
  useEffect(() => {
    const onHide = () => {
      try {
        const cur = window.localStorage.getItem(POS_KEY);
        if (
          cur !== null &&
          cur !== storedAtMountRef.current &&
          cur !== lastSavedRef.current
        ) {
          return;
        }
      } catch {
        /* fall through and save */
      }
      savePosition();
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      // A pending debounced save must not fire after unmount: the
      // navigation target (a surah/Juz page) owns the position from
      // here on, and a stale reader save would overwrite its write
      // (2026-11-28 resume fix).
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [savePosition]);

  /* ---------------------- current-page tracking ------------------- */
  // Binary search over slot rects (tops are monotonic): ~10 rect reads
  // per scroll frame instead of 604.
  const deriveCurrentPage = useCallback((): number | null => {
    const probeY = (spacerRef.current?.offsetHeight ?? toolbarHRef.current) + window.innerHeight * 0.25;
    const getTop = (n: number): number | null => {
      const el = slotEls.current.get(n);
      if (!el) return null;
      return el.getBoundingClientRect().top;
    };
    // If the current page still contains the probe point, it stays.
    const curTop = getTop(currentPageRef.current);
    const curEl = slotEls.current.get(currentPageRef.current);
    if (curTop !== null && curEl) {
      const bottom = curTop + curEl.getBoundingClientRect().height;
      if (curTop <= probeY && bottom > probeY) return currentPageRef.current;
    }
    let lo = 1;
    let hi = totalPagesRef.current;
    let best = currentPageRef.current;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const top = getTop(mid);
      if (top === null) {
        // Slot not registered (should not happen — all 604 render) —
        // fall back to the cumulative estimate.
        const cum = cumRef.current;
        const origin = slotEls.current.get(1)
          ? slotEls.current.get(1)!.getBoundingClientRect().top + window.scrollY
          : contentRef.current
            ? contentRef.current.getBoundingClientRect().top + window.scrollY
            : window.scrollY;
        const est = (cum[mid] ?? 0) * scaleRef.current + origin;
        if (est <= window.scrollY + probeY) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
        continue;
      }
      if (top <= probeY) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    // Hysteresis (v1.35): an ADJACENT page only takes over once the
    // probe is 12px past the boundary, so resting/flinging exactly
    // on a page edge cannot flip the current page (and with it the
    // mount window + spacers) back and forth frame to frame. A jump
    // of more than one page always applies immediately.
    const cur = currentPageRef.current;
    if (best === cur + 1) {
      const top = getTop(best);
      if (top !== null && top > probeY - 12) return cur;
    } else if (best === cur - 1) {
      const top = getTop(cur);
      if (top !== null && top < probeY + 12) return cur;
    }
    return best;
  }, []);

  useEffect(() => {
    if (!mounted || modeRef.current !== 'continuous') return;
    const onScroll = () => {
      if (scrollRafRef.current) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = 0;
        // During the restore window, ignore scroll events: the restore
        // scroll itself (and any layout shift while pages mount) must
        // not re-derive the page or overwrite the saved spot.
        if (restoringRef.current) return;
        const next = deriveCurrentPage();
        if (next !== null && next !== currentPageRef.current) {
          currentPageRef.current = next;
          setCurrentPage(next);
        }
        scheduleSave();
        syncUrl(false);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    };
  }, [mounted, mode, deriveCurrentPage, scheduleSave, syncUrl]);

  /* Complete-page settle (v1.12): after a USER scroll ends near a
   * page top, align that page top under the toolbar so the whole
   * page sits complete on screen instead of its last line sliced
   * by the bottom bar with the next page starting under it. CSS
   * scroll-snap was measured and rejected: Chrome's proximity snap
   * also captures programmatic scrolls from 190px away, which
   * would break the frac restore and the height compensation.
   * This only fires after touch/wheel scrolling, only within
   * 56px of alignment, only at fit zoom in continuous mode, and
   * never during restore or Listen (both own the scroll then). */
  useEffect(() => {
    if (!mounted) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let userScrolled = false;
    const markUser = () => {
      userScrolled = true;
    };
    const onScroll = () => {
      if (!userScrolled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        userScrolled = false;
        if (
          modeRef.current !== 'continuous' ||
          zoomRef.current > 1 ||
          restoringRef.current ||
          listenRunRef.current !== null
        ) {
          return;
        }
        const alignY =
          (spacerRef.current?.offsetHeight ?? toolbarHRef.current) + 4;
        const cur = currentPageRef.current;
        for (const n of [cur - 1, cur, cur + 1]) {
          const el = slotEls.current.get(n);
          if (!el) continue;
          const delta = el.getBoundingClientRect().top - alignY;
          if (Math.abs(delta) > 2 && Math.abs(delta) <= 56) {
            window.scrollTo({ top: window.scrollY + delta, behavior: 'smooth' });
            break;
          }
        }
      }, 160);
    };
    window.addEventListener('touchmove', markUser, { passive: true });
    window.addEventListener('wheel', markUser, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('touchmove', markUser);
      window.removeEventListener('wheel', markUser);
      window.removeEventListener('scroll', onScroll);
    };
  }, [mounted]);

  /* --------------------------- scrolling -------------------------- */
  const scrollToPageTop = useCallback((n: number, frac: number) => {
    const el = slotEls.current.get(n);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const top = r.top + window.scrollY - (spacerRef.current?.offsetHeight ?? toolbarHRef.current) - 4;
    window.scrollTo({ top: top + frac * r.height, behavior: 'auto' });
    return true;
  }, []);

  // Pending scroll (restore, jump, mode switch): runs when the target
  // slot exists — placeholders exist immediately, so a jump scrolls at
  // once to the estimated position and the height compensation above
  // keeps it there as real pages mount.
  useEffect(() => {
    if (!mounted) return;
    const pending = pendingScrollRef.current;
    if (!pending) return;
    if (scrollToPageTop(pending.page, pending.frac)) {
      pendingScrollRef.current = null;
      // Let the layout settle (real page heights mounting above the
      // viewport shift offsets) before scroll events may save/sync
      // again — otherwise the restore's own scroll can be overwritten
      // by a page-1 derivation.
      if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = setTimeout(() => {
        restoringRef.current = false;
      }, 1200);
    }
  }, [mounted, pages, heights, currentPage, mode, scrollToPageTop]);

  const jumpToPage = useCallback(
    (n: number, frac = 0, push = true) => {
      const page = clampPage(n, totalPagesRef.current);
      currentPageRef.current = page;
      setCurrentPage(page);
      pendingScrollRef.current = { page, frac };
      setNavOpen(false);
      scheduleSave();
      syncUrl(push);
    },
    [scheduleSave, syncUrl],
  );

  // Browser back/forward: the URL is the source of truth.
  useEffect(() => {
    const onPop = () => {
      const q = new URLSearchParams(window.location.search);
      const p = Number(q.get('page'));
      const m = q.get('mode');
      if (m === 'page' || m === 'continuous') {
        modeRef.current = m;
        setMode(m);
      }
      if (Number.isInteger(p) && p >= 1 && p <= totalPagesRef.current) {
        jumpToPage(p, 0, false);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [jumpToPage]);

  /* ---------------- Listen: word-by-word follow-along --------------
     The continuous Mushaf reader had no audio at all. Listen plays the
     selected reciter's whole-ayah audio, page after page, and highlights
     each word IN the mushaf page as it sounds — driven by Quran.com
     `audio.segments`, the per-word [index, position, startMs, endMs]
     timings inside the reciter's own audio (verified live 2026-11-23:
     one segment per word, in word order, for every reciter tested).
     This is NOT timestamp-syncing inside a clip we don't own: the
     timings come from the same response as the audio itself, and the
     highlight is the segment whose window contains audio.currentTime.
     It is also NOT the per-word-clip mechanism (wbw/*.mp3): those clips
     are one fixed voice and ignore the reciter (see SurahClient) — here
     the voice IS the selected reciter's, because the audio is theirs.
     Ayahs with no segments (or no audio) still play whole-ayah, with a
     note, and unplayable clips are skipped, never stalled on. ---------- */
  const setActiveWordIfChanged = useCallback(
    (next: { verseKey: string; wordIndex: number } | null) => {
      const prev = activeWordRef.current;
      if (prev?.verseKey === next?.verseKey && prev?.wordIndex === next?.wordIndex) return;
      activeWordRef.current = next;
      setActiveWord(next);
    },
    [],
  );

  const listenVersesForPage = useCallback(
    (pageVerses: MushafVerseWithAudio[] | undefined, page: number): ListenItem[] => {
      const out: ListenItem[] = [];
      for (const v of pageVerses ?? []) {
        if (!v.audio?.url) continue;
        out.push({ key: v.verse_key, url: v.audio.url, segments: v.audio.segments ?? [], page });
      }
      return out;
    },
    [],
  );

  const stopListen = useCallback(() => {
    listenRunRef.current = null;
    listenQueueRef.current = [];
    listenCurrentRef.current = null;
    const a = listenAudioRef.current;
    if (a) {
      a.pause();
      a.removeAttribute('src');
    }
    activeWordRef.current = null;
    setActiveWord(null);
    setListenAyah(null);
    setListenPage(0);
    setListenNote('');
    setListenActive(false);
    setListenPaused(false);
    listenFollowRef.current = true;
    setListenFollow(true);
    saveMode('reading');
  }, []);
  stopListenRef.current = stopListen;

  // Manual-scroll respect (v1.35): while Listen runs, a real scroll
  // gesture (touch drag / wheel — never a programmatic jump, which
  // fires neither) turns follow off until the user taps the
  // sounding-ayah label to return. Native momentum is untouched:
  // nothing here writes scroll position.
  useEffect(() => {
    if (!listenActive) return;
    const off = () => {
      if (!listenFollowRef.current) return;
      listenFollowRef.current = false;
      setListenFollow(false);
    };
    window.addEventListener('touchmove', off, { passive: true });
    window.addEventListener('wheel', off, { passive: true });
    return () => {
      window.removeEventListener('touchmove', off);
      window.removeEventListener('wheel', off);
    };
  }, [listenActive]);

  const playListenVerse = useCallback(() => {
    const audio = listenAudioRef.current;
    const run = listenRunRef.current;
    if (!run || !audio) return;
    // Advance through pages until the queue holds a verse, or the
    // Quran ends. A page already loaded but with no playable verse is
    // skipped silently; a page not loaded yet is fetched and waited on
    // (the resume effect below picks it up).
    while (listenQueueRef.current.length === 0) {
      const nextPage = run.page + 1;
      if (nextPage > totalPagesRef.current) {
        stopListen();
        return;
      }
      if (pagesRef.current.has(nextPage)) {
        run.page = nextPage;
        listenQueueRef.current = listenVersesForPage(pagesRef.current.get(nextPage), nextPage);
        if (listenQueueRef.current.length > 0) {
          setListenPage(nextPage);
          // Follow only while the user has not scrolled away (v1.35).
          if (listenFollowRef.current) jumpToPage(nextPage, 0, false);
        }
        // else loop on to the page after
      } else {
        run.waitingPage = nextPage;
        void fetchPage(nextPage);
        return;
      }
    }
    const item = listenQueueRef.current[0];
    listenCurrentRef.current = { key: item.key, segments: item.segments };
    setListenAyah(item.key);
    setListenPage(item.page);
    const [s, a] = item.key.split(':').map(Number);
    if (Number.isInteger(s) && Number.isInteger(a)) saveListenPosition(s, a);
    setListenNote(
      item.segments.length === 0
        ? t('reader.wbwUnavailableNote')
        : '',
    );
    setActiveWordIfChanged(null);
    audio.src = `${AUDIO_BASE}${item.url}`;
    // Listen play speed (Settings → Listening): the picked speed,
    // read fresh for every clip — never a hardcoded 1x (audit M1).
    audio.playbackRate = readListenSpeed();
    audio.play().catch(() => {
      // Unplayable clip — skip to the next ayah rather than stalling.
      listenQueueRef.current.shift();
      playListenVerse();
    });
  }, [fetchPage, jumpToPage, listenVersesForPage, setActiveWordIfChanged, stopListen, t]);
  playListenVerseRef.current = playListenVerse;

  const startMushafListen = useCallback(() => {
    const page = currentPageRef.current;
    const pageVerses = pagesRef.current.get(page);
    const items = listenVersesForPage(pageVerses, page);
    stopListen();
    if (pageVerses === undefined) {
      // Current page not loaded yet — wait for it, then start (the
      // resume effect below picks it up once it arrives).
      listenRunRef.current = { page, waitingPage: page };
      setListenActive(true);
      setListenPage(page);
      setListenNote(t('reader.loadingPageAudio'));
      void fetchPage(page);
      return;
    }
    // Page loaded (even with no playable verse — playListenVerse
    // advances to the next playable page on its own).
    listenRunRef.current = { page, waitingPage: null };
    listenQueueRef.current = items;
    setListenActive(true);
    setListenPaused(false);
    setListenNote('');
    saveMode('listen');
    playListenVerse();
  }, [fetchPage, listenVersesForPage, playListenVerse, stopListen, t]);
  startListenRef.current = startMushafListen;

  const toggleListenPause = useCallback(() => {
    const audio = listenAudioRef.current;
    if (!listenRunRef.current || !audio) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
      setListenPaused(false);
    } else {
      audio.pause();
      setListenPaused(true);
    }
  }, []);

  // Resume a Listen run that is waiting on a page to load.
  useEffect(() => {
    const run = listenRunRef.current;
    if (!run || run.waitingPage === null) return;
    const wp = run.waitingPage;
    if (failed.has(wp)) {
      stopListen();
      setListenNote(t('reader.pageAudioFailed'));
      return;
    }
    const pageVerses = pages.get(wp);
    if (!pageVerses) return;
    run.waitingPage = null;
    const items = listenVersesForPage(pageVerses, wp);
    if (items.length === 0) {
      // Page loaded but nothing playable on it — advance from here.
      run.page = wp;
      listenQueueRef.current = [];
      playListenVerse();
      return;
    }
    run.page = wp;
    listenQueueRef.current = items;
    setListenPage(wp);
    if (listenFollowRef.current) jumpToPage(wp, 0, false);
    playListenVerse();
  }, [pages, failed, jumpToPage, listenVersesForPage, playListenVerse, stopListen, t]);

  // One <audio> element drives Listen: timeupdate maps the sounding
  // position onto the current verse's segments (between words, the last
  // sounded word stays lit until the next starts); ended / error moves
  // to the next ayah. Unmount pauses the audio so Listen never plays
  // invisibly after leaving the reader.
  useEffect(() => {
    const audio = listenAudioRef.current;
    if (!audio) return;
    const onTime = () => {
      const cur = listenCurrentRef.current;
      if (!cur || cur.segments.length === 0) return;
      const ms = audio.currentTime * 1000;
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
      setActiveWordIfChanged(
        idx === -1 ? null : { verseKey: cur.key, wordIndex: cur.segments[idx][0] },
      );
    };
    const onEnded = () => {
      listenQueueRef.current.shift();
      setActiveWordIfChanged(null);
      playListenVerseRef.current();
    };
    const onError = () => {
      listenQueueRef.current.shift();
      setActiveWordIfChanged(null);
      playListenVerseRef.current();
    };
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.pause();
    };
  }, [setActiveWordIfChanged]);

  /* ---------------- tap-a-line translation -------------------------
     Tapping a mushaf line (only while the layer is on) fetches that
     line's ayahs' translation — and transliteration (resource 57) when
     the toggle is on — in ONE by_key request per ayah, through the same
     proxy. Results are cached per verse + translation set. The panel
     shows the translation / transliteration below the reader; the
     mushaf page itself is never altered. In memorise mode the Arabic
     is withheld from the panel (it would reveal the hidden words). */
  const handleLineTap = useCallback(
    (info: { line: number; verses: { key: string; arabic: string }[] }) => {
      setTransPanel({ verses: info.verses });
      const ids = showTranslitRef.current
        ? `${mushafTranslationIdRef.current},57`
        : String(mushafTranslationIdRef.current);
      for (const v of info.verses) {
        const cacheKey = `${v.key}:${ids}`;
        const cached = transCacheRef.current.get(cacheKey);
        if (cached) {
          setTransData((prev) => {
            const next = new Map(prev);
            next.set(cacheKey, { ...cached, failed: false });
            return next;
          });
          continue;
        }
        fetch(`https://www.iloveislam.life/api/quran/verses/by_key/${v.key}?fields=text_uthmani&translations=${ids}`)
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
          })
          .then((data) => {
            const trs = (data?.verse?.translations ?? []) as {
              resource_id?: number;
              text?: string;
            }[];
            const entry = {
              translation: stripHtml(
                String(trs.find((x) => x.resource_id === mushafTranslationIdRef.current)?.text ?? ''),
              ),
              transliteration: stripHtml(
                String(trs.find((x) => x.resource_id === 57)?.text ?? ''),
              ),
            };
            transCacheRef.current.set(cacheKey, entry);
            setTransData((prev) => {
              const next = new Map(prev);
              next.set(cacheKey, { ...entry, failed: false });
              return next;
            });
          })
          .catch(() => {
            setTransData((prev) => {
              const next = new Map(prev);
              next.set(cacheKey, { translation: '', transliteration: '', failed: true });
              return next;
            });
          });
      }
    },
    [],
  );

  const reciterName = RECITERS.find((r) => r.id === reciterId)?.name ?? 'Mishary Alafasy';
  const translationName =
    TRANSLATIONS.find((tr) => tr.id === mushafTranslationId)?.name ?? 'Saheeh International';

  /* ------------------------------ zoom ---------------------------- */
  // Re-anchoring runs in a post-commit effect (below): the scroll
  // adjustment must see the NEW layout, and pinch events can batch
  // several zoom changes into one render — the anchor stores the scale
  // the layout had at the last commit, so the ratio stays exact.
  const zoomAnchorRef = useRef<{
    prevScale: number;
    nextScale: number;
    fx: number;
    fy: number;
    sx: number;
    sy: number;
  } | null>(null);

  const applyZoom = useCallback(
    (next: number, focalX?: number, focalY?: number) => {
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
      if (clamped === zoomRef.current) return;
      const prevScale = scaleRef.current;
      // scale = fitScale * zoom; fitScaleRef is always current, even
      // when several pinch moves batch into one render.
      const nextScale = fitScaleRef.current * clamped;
      zoomAnchorRef.current = {
        prevScale,
        nextScale,
        fx: focalX !== undefined ? focalX : window.innerWidth / 2,
        fy: focalY !== undefined ? focalY : window.innerHeight / 2,
        sx: window.scrollX,
        sy: window.scrollY,
      };
      zoomRef.current = clamped;
      setZoom(clamped);
      scheduleSave();
    },
    [scheduleSave],
  );

  // Post-commit re-anchor: the document point under the focal point
  // stays put across the scale change.
  useEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (!anchor) return;
    zoomAnchorRef.current = null;
    if (anchor.prevScale <= 0) return;
    window.scrollTo({
      left: ((anchor.sx + anchor.fx) / anchor.prevScale) * anchor.nextScale - anchor.fx,
      top: ((anchor.sy + anchor.fy) / anchor.prevScale) * anchor.nextScale - anchor.fy,
      behavior: 'auto',
    });
  }, [zoom]);
  const applyZoomRef = useRef(applyZoom);
  useEffect(() => {
    applyZoomRef.current = applyZoom;
  });

  /* ONE Fit control. v1.20 (Mehran: "no space at the sides"):
   * Fit zooms so the page covers the FULL available width edge
   * to edge — renderScale = availW/intrinsicW, height not
   * fitted (scroll/pan reaches the rest), in either flow,
   * without changing the saved flow preference. availW is the
   * container's full width including its side padding; after
   * the zoom settles the container is scrolled by that padding
   * so the page edges are the screen edges. Then align the
   * page top under the toolbar; natural scrolling resumes. */
  const fitFillWidth = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const spec = mushafDesignSpec(editionRef.current);
    const availW = el.clientWidth;
    const base = fitScaleRef.current > 0 ? fitScaleRef.current : 1;
    applyZoom(fillWidthUserZoom(availW, spec.designWidth, base));
    window.setTimeout(() => {
      jumpToPage(currentPageRef.current, 0, true);
      const padL =
        parseFloat(getComputedStyle(el).paddingLeft || '0') || 0;
      el.scrollLeft = scrollLeftFor(padL, el, documentIsRtl());
    }, 90);
  }, [applyZoom, jumpToPage]);

  // Pinch-to-zoom (two fingers) and Ctrl+wheel / trackpad pinch, on the
  // reader content. One-finger scrolling stays native (window scroll).
  useEffect(() => {
    const el = contentRef.current;
    if (!el || !mounted) return;
    // v1.21 transform pinch: compositor scale during the gesture,
    // CSS zoom commits once on release (rest geometry unchanged).
    const pinch = { active: false, d0: 0, z0: 1, cx: 0, cy: 0, cx0: 0, cy0: 0, ox: 0, oy: 0, pending: 1, raf: 0 };
    const dist = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinch.active = true;
        pinch.d0 = dist(e.touches);
        pinch.z0 = zoomRef.current;
        pinch.pending = pinch.z0;
        pinch.cx = pinch.cx0 = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        pinch.cy = pinch.cy0 = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const r = el.getBoundingClientRect();
        pinch.ox = pinch.cx - r.left;
        pinch.oy = pinch.cy - r.top;
        el.style.willChange = 'transform';
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch.active || e.touches.length !== 2 || pinch.d0 <= 0) return;
      e.preventDefault();
      pinch.cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      pinch.cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      pinch.pending = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.z0 * (dist(e.touches) / pinch.d0)));
      if (!pinch.raf) {
        pinch.raf = requestAnimationFrame(() => {
          pinch.raf = 0;
          el.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`;
          el.style.transform = `translate(${pinch.cx - pinch.cx0}px, ${pinch.cy - pinch.cy0}px) scale(${pinch.pending / pinch.z0})`;
        });
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (pinch.active && e.touches.length < 2) {
        pinch.active = false;
        if (pinch.raf) cancelAnimationFrame(pinch.raf);
        pinch.raf = 0;
        el.style.transform = '';
        el.style.transformOrigin = '';
        el.style.willChange = '';
        applyZoomRef.current(pinch.pending, pinch.cx, pinch.cy);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      applyZoomRef.current(zoomRef.current * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('wheel', onWheel);
    };
  }, [mounted]);

  /* --------------------------- mode switch ------------------------ */
  const switchMode = useCallback(
    (m: Mode) => {
      if (m === modeRef.current) return;
      modeRef.current = m;
      setMode(m);
      writePageFlow(m === 'page' ? 'page' : 'continuous');
      // Retain the current Surah / ayah / approximate position: the
      // same page opens in the other mode.
      jumpToPage(currentPageRef.current, 0, true);
      scheduleSave();
    },
    [jumpToPage, scheduleSave],
  );

  // Practice-mode selection from the mic button — the reader's
  // replacement for the hidden global ModeSwitcher pill. Ask
  // the mounted page to apply it in place first (Memorise / Reading
  // are handled above); Test navigates to /hifz/test; Recite goes
  // DIRECTLY to the coach (2026-11-28, Issue 3 — the surah-page hop
  // stranded users on a "reload the page" error), with from=home so
  // its back arrow returns here, not the Dashboard (Issue 2).
  const selectPracticeMode = useCallback(
    (m: HifzMode) => {
      setNavOpen(false);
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

  // Page mode: arrow keys turn pages; scroll to the top of the page.
  useEffect(() => {
    if (!mounted || mode !== 'page') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && currentPage > 1) jumpToPage(currentPage - 1, 0, true);
      if (e.key === 'ArrowRight' && currentPage < totalPages) jumpToPage(currentPage + 1, 0, true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mounted, mode, currentPage, jumpToPage, totalPages]);

  /* ---------------------------- render ---------------------------- */
  const surahsHere = useMemo(
    () =>
      surahsOnMushafPageForEdition(currentPage, edition)
        .map(getSurahById)
        .filter((s): s is NonNullable<typeof s> => Boolean(s)),
    [currentPage, edition],
  );
  const juzHere = juzForPage(currentPage, edition);
  const winLo = mode === 'page' ? currentPage : Math.max(1, currentPage - RENDER_BEHIND);
  const winHi = mode === 'page' ? currentPage : Math.min(totalPages, currentPage + RENDER_AHEAD);
  const pageList = useMemo(() => {
    const out: number[] = [];
    for (let n = 1; n <= totalPages; n++) out.push(n);
    return out;
  }, [totalPages]);

  const revealedFor = (n: number) => (hideVerses ? revealedMap[n] ?? 0 : 0);

  return (
    <div
      data-mushaf-reader
      className="min-h-screen bg-[#F2F2F2] [overflow-anchor:none]"
      onPointerDownCapture={immersiveTap.onPointerDownCapture}
      onPointerUpCapture={immersiveTap.onPointerUpCapture}
      onClickCapture={immersiveTap.onClickCapture}
    >
      <h1 className="sr-only">{t('reader.title')}</h1>

      {/* Tarteel-clean top bar: hamburger | centre location pill |
          bookmark / search / settings. No gift icon (Premium affordance).
          Mode, zoom, hide and the other toolbar functions moved into
          the chapter sheet / settings sheet below. */}
      {!immersive && (
      <div ref={toolbarRef} className="safe-bar-top fixed inset-x-0 top-0 z-40 border-b border-[#E8EAED] bg-white">
        <div className="mx-auto max-w-5xl">
          <MushafTopBar
            title={surahsHere[0]?.name ?? 'Mushaf'}
            subtitle={`Page ${currentPage} | ${t('reader.juzLabel').replace('{n}', String(juzHere))}`}
            bookmarked={pageBookmarked}
            bookmarkAria={
              pageBookmarked
                ? t('reader.removeBookmarkAria').replace('{n}', String(currentPage))
                : t('reader.bookmarkAria').replace('{n}', String(currentPage))
            }
            onToggleBookmark={togglePageBookmark}
            onOpenNav={() => setNavOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onImmersive={() => setImmersive(true)}
          />
        </div>
        <div className="h-0.5 overflow-hidden bg-[#E8EAED]" aria-hidden="true">
          <div className="h-full bg-[#15803D]" style={{ width: `${(currentPage / totalPages) * 100}%` }} />
        </div>
        <MushafStatusStrip status={pageStatus} />
      </div>
      )}

      {/* Juz / Surah sheet (hamburger + centre pill). Lists only, in
          Tarteel's order: Recently Read (real history only, hidden when
          empty), "Juz and Surah Lists" label, Juz / Surah /
          Bookmarks pills, sort + shown-progress labels, the 30 Juz
          and the 114 surahs in plain order. No Practice Mode
          rows (mode switching lives in the reader bottom bar), no
          prev/next, no jump-to forms, no "on this page" block — the
          lists start at the top of the sheet. */}
      <ReaderSheet open={navOpen} onClose={() => setNavOpen(false)} side="left" title={t('rb.list.juzSurahLists')} dragHandle>
        <SurahList variant="drawer" />
      </ReaderSheet>

      {/* Reader settings sheet (gear): mode, zoom, script, text size,
          topic + tajweed colours, hide words. */}
      <ReaderSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} side="right" title={t('reader.readerSettings')}>
        <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('reader.readingMode')}</p>
        <div className="mt-2 flex rounded-full border border-[#E8EAED] bg-white p-0.5" role="group" aria-label={t('reader.readingMode')}>
          {(['continuous', 'page'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => switchMode(m)}
              aria-pressed={mode === m}
              className={`min-h-10 flex-1 rounded-full px-3 py-1.5 text-sm font-semibold ${
                mode === m ? 'bg-[#102E26] text-white' : 'text-[#111827] hover:bg-[#F3F4F6]'
              }`}
            >
              {m === 'continuous' ? t('reader.continuous') : t('reader.pageMode')}
            </button>
          ))}
        </div>
        <p className="mt-5 text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('reader.readerZoom')}</p>
        <div className="mt-2 flex items-center gap-1 rounded-full border border-[#E8EAED] bg-white p-0.5" role="group" aria-label={t('reader.readerZoom')}>
          <button
            type="button"
            onClick={() => applyZoom(zoom - ZOOM_STEP)}
            disabled={zoom <= MIN_ZOOM}
            aria-label={t('reader.zoomOut')}
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full text-lg font-bold text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-40"
          >
            −
          </button>
          <span className="w-12 text-center text-sm font-semibold text-[#111827]" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => applyZoom(zoom + ZOOM_STEP)}
            disabled={zoom >= MAX_ZOOM}
            aria-label={t('reader.zoomIn')}
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full text-lg font-bold text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-40"
          >
            +
          </button>
          <button
            type="button"
            onClick={fitFillWidth}
            data-testid="mushaf-fit"
            className="min-h-10 flex-1 rounded-full px-3 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
          >
            {t('mpv.fitPage')}
          </button>
          <button
            type="button"
            onClick={() => applyZoom(1)}
            disabled={zoom === 1}
            className="min-h-10 flex-1 rounded-full px-3 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-40"
          >
            {t('reader.resetZoom')}
          </button>
        </div>
        {/* Original mushaf editions only. The script follows the
            selected print. */}
        <p className="mt-5 text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.mushafType.edition')}</p>
        <label className="mt-2 flex min-w-0 items-center gap-2 text-sm font-medium text-[#111827]">
          <span className="sr-only">{t('rb.mushafType.edition')}</span>
          <select
            value={edition}
            data-testid="reader-mushaf-edition"
            onChange={(e) => changeEdition(e.target.value as MushafEditionId)}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
          >
            {MUSHAF_EDITIONS.map((ed) => (
              <option key={ed.id} value={ed.id}>
                {ed.name} · {t(ed.linesKey)} · {ed.totalPages}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={() => setCompactText((v) => !v)}
            aria-pressed={compactText}
            className={`min-h-11 w-full rounded-full px-4 py-2 text-sm font-semibold ${
              compactText ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white text-[#111827] hover:bg-[#F3F4F6]'
            }`}
          >
            {compactText ? t('mpv.compactText') : t('mpv.largeText')}
          </button>
          <button
            type="button"
            onClick={toggleTajweed}
            aria-pressed={tajweedOn}
            className={`min-h-11 w-full rounded-full px-4 py-2 text-sm font-semibold ${
              tajweedOn ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white text-[#111827] hover:bg-[#F3F4F6]'
            }`}
          >
            {t('set.tajweedColors')}
          </button>
          <button
            type="button"
            onClick={() => {
              // Persist the choice (audit M8) — the old handler only
              // flipped local state, so the blur vanished on reload.
              setHideVerses((h) => {
                const next = !h;
                try {
                  saveSettings({ ...loadSettings(), hideVerses: next });
                } catch {
                  /* storage unavailable — the choice applies this session */
                }
                return next;
              });
              setRevealedMap({});
              setPeekCount(0);
            }}
            aria-pressed={hideVerses}
            className={`min-h-11 w-full rounded-full px-4 py-2 text-sm font-semibold ${
              hideVerses ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white text-[#111827] hover:bg-[#F3F4F6]'
            }`}
          >
            {hideVerses ? t('reader.showVerses') : t('reader.hideWords')}
          </button>
        </div>
        {tajweedOn && (
          <p className="mt-3 text-xs text-[#6B7280]">{t('rb.reader.tajweedNote')}</p>
        )}
        {/* Listen in the reader (word-by-word follow-along): the reciter
            whose voice + word timings play. Changing it refetches the
            pages with the new reciter's audio. */}
        <p className="mt-5 text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('mode.listen')}</p>
        <label className="mt-2 flex min-w-0 items-center gap-2 text-sm font-medium text-[#111827]">
          <span className="shrink-0">{t('surah.reciter')}</span>
          <select
            value={reciterId}
            onChange={(e) => changeReciter(Number(e.target.value))}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
          >
            {RECITERS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">
          Listen plays this reciter in the Mushaf reader, highlighting each word as it sounds — in the
          reciter&apos;s own voice.
        </p>
        {/* Tap-a-line translation layer (off by default): tapping a
            mushaf line shows its translation — and transliteration, when
            on — in a panel. The page itself is never altered. */}
        <p className="mt-5 text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('common.translation')}</p>
        <label className="mt-2 flex min-w-0 items-center gap-2 text-sm font-medium text-[#111827]">
          <span className="shrink-0">{t('surah.translation')}</span>
          <select
            value={mushafTranslationId}
            onChange={(e) => changeTranslation(Number(e.target.value))}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
          >
            {TRANSLATIONS.map((tr) => (
              <option key={tr.id} value={tr.id}>
                {tr.name} ({tr.lang})
              </option>
            ))}
          </select>
        </label>
        <div className="mt-2 space-y-2">
          <button
            type="button"
            onClick={toggleTapTrans}
            aria-pressed={tapTransOn}
            className={`min-h-11 w-full rounded-full px-4 py-2 text-sm font-semibold ${
              tapTransOn ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white text-[#111827] hover:bg-[#F3F4F6]'
            }`}
          >
            {t('reader.tapLineTranslation')}
          </button>
          <button
            type="button"
            onClick={toggleTranslit}
            aria-pressed={showTranslit}
            className={`min-h-11 w-full rounded-full px-4 py-2 text-sm font-semibold ${
              showTranslit ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white text-[#111827] hover:bg-[#F3F4F6]'
            }`}
          >
            {t('reader.showTransliteration')}
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">
          {tapTransOn
            ? t('reader.tapTransHint')
                .replace('{name}', translationName)
                .replace('{extra}', showTranslit ? t('reader.tapTransHintExtra') : '')
            : t('reader.tapTransOffHint').replace('{label}', t('reader.tapLineTranslation'))}
        </p>
        {mistakeMarkingOn && (
          <p className="mt-3 text-xs text-[#6B7280]">
            <span className="live-word-wrong font-semibold">{t('mpv.weakLabel')}</span> {t('reader.weakNote')}
          </p>
        )}
        <p className="mt-3 text-xs text-[#6B7280]">{t('reader.zoomNote')}</p>
        <Link
          href="/hifz/settings"
          className="mt-4 inline-flex min-h-11 items-center rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
        >{t('rb.reader.allSettings')} →</Link>
      </ReaderSheet>

      {/* Spacer for the fixed toolbar. In immersive it keeps only
          the safe-area top inset (see the v1.12 note above). */}
      <div ref={spacerRef} style={{ height: immersive ? 'var(--sat)' : toolbarH }} aria-hidden="true" />

      {/* Reader content — light-grey app background, white page cards. */}
      {/* safe-pb-24 (v1.12): same 6rem design spacing, plus the
          gesture inset + AdMob banner reserve, so the last page /
          footer clear the fixed bottom bar (which itself sits above
          the banner) when scrolled to the very end. */}
      <div ref={containerRef} className="safe-pb-24 mx-auto max-w-5xl overflow-x-auto bg-[#F2F2F2] px-3 pt-4 [overscroll-behavior-x:contain] sm:px-4">
        <div ref={contentRef} data-mushaf-zoomcol style={{ zoom: String(scale), touchAction: 'pan-x pan-y' }}>
          {!mounted ? (
            <div className="rounded-2xl border border-[#E8EAED] bg-white p-6 text-center text-sm text-[#6B7280]">
              {t('reader.loadingReader')}
            </div>
          ) : (
            (() => {
              /* Spacer virtualisation (v1.16): pages outside the
               * window collapse into ONE top and ONE bottom spacer
               * with the exact cumulative height (measured heights
               * where known) instead of 604 placeholder nodes.
               * Scroll maths already runs on cumRef estimates. */
              const frameH = mushafFrameHeight(mushafDesignSpec(edition));
              const slotH = (n: number) => (heights.get(n) ?? frameH) + SLOT_GAP;
              let topH = 0;
              for (let n = 1; n < winLo; n++) topH += slotH(n);
              let bottomH = 0;
              for (let n = winHi + 1; n <= totalPages; n++) bottomH += slotH(n);
              return (
                <>
                  {topH > 0 && <div data-page-spacer="top" style={{ height: topH }} aria-hidden="true" />}
                  {pageList
                    .filter((n) => n >= winLo && n <= winHi)
                    .map((n) => (
                      <ReaderSlot
                        key={n}
                        page={n}
                        verses={pages.get(n)}
                        failed={failed.has(n)}
                        height={heights.get(n)}
                        script={script}
                        edition={edition}
                        compactText={compactText}
                        hidden={hideVerses}
                        revealed={revealedFor(n)}
                        frequentMistakes={frequentMistakes}
                        mistakeMarkingOn={mistakeMarkingOn}
                        tajweedOn={tajweedOn}
                        activeWord={listenPage === n ? activeWord : null}
                        onLineTap={tapTransOn ? handleLineTap : undefined}
                        registerSlot={registerSlot}
                        onRetry={retryPage}
                        onPageStatus={n === currentPage ? setPageStatus : undefined}
                      />
                    ))}
                  {bottomH > 0 && (
                    <div data-page-spacer="bottom" style={{ height: bottomH }} aria-hidden="true" />
                  )}
                </>
              );
            })()
          )}
        </div>
        <p className="mt-2 text-center text-xs text-[#6B7280]">
          {t('reader.footer')}
        </p>
      </div>

      {/* Peek controls while words are hidden — floating above the
          bottom bar so they are always in reach. */}
      {hideVerses && !immersive && (
        <div className="safe-bottom-68 pointer-events-none fixed inset-x-0 z-40">
          <div className="mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-wrap items-center justify-center gap-2 px-3">
            <button
              type="button"
              onClick={() => {
                recordPeekForPage(pages.get(currentPage), revealedMap[currentPage] ?? 0);
                setRevealedMap((m) => ({ ...m, [currentPage]: (m[currentPage] ?? 0) + 1 }));
                setPeekCount((c) => c + 1);
              }}
              className="pointer-events-auto min-h-11 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#111827] shadow-md ring-1 ring-[#FFB800] hover:bg-[#F3F4F6]"
            >
              {t('reader.nextWord')}
            </button>
            <button
              type="button"
              onClick={() => {
                recordPeekRestForPage(pages.get(currentPage));
                setRevealedMap((m) => ({ ...m, [currentPage]: 100000 }));
                setPeekCount((c) => c + 1);
              }}
              className="pointer-events-auto min-h-11 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#111827] shadow-md ring-1 ring-[#FFB800] hover:bg-[#F3F4F6]"
            >
              {t('reader.revealRest')}
            </button>
            <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#6B7280] shadow-md ring-1 ring-[#E8EAED]">
              {peekCount === 1
                ? t('reader.peekOne').replace('{n}', String(peekCount)).replace('{page}', String(currentPage))
                : t('reader.peekMany').replace('{n}', String(peekCount)).replace('{page}', String(currentPage))}
            </span>
          </div>
        </div>
      )}

      {/* Bottom bar: Mistakes / bookmarks / hide / practice modes + mic, one compact row. */}
      {!immersive && (
      <MushafBottomBar
        hideActive={hideVerses}
        onToggleHide={() => {
          setHideVerses((h) => !h);
          setRevealedMap({});
          setPeekCount(0);
        }}
        onMic={() => selectPracticeMode('recite')}
        onSelectMode={selectPracticeMode}
      />
      )}
      <ImmersiveHint show={immersive && immersiveHint} />

      {/* Listen bar (word-by-word follow-along): floats above the
          bottom bar while Listen is running — play/pause, the ayah now
          sounding, the reciter, stop. The floating mode switcher's
          Listen entry starts this in place. */}
      <audio ref={listenAudioRef} preload="auto" className="hidden" aria-hidden="true" />
      {listenActive && !immersive && (
        <div className="safe-bottom-132 pointer-events-none fixed inset-x-0 z-40">
          <div className="mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-col items-center gap-2 px-3">
            <div className="pointer-events-auto flex min-h-11 flex-wrap items-center justify-center gap-1 rounded-full bg-[#102E26] py-1 pl-2 pr-1 text-white shadow-md">
              <button
                type="button"
                onClick={toggleListenPause}
                aria-label={listenPaused ? t('reader.resumeListening') : t('reader.pauseListening')}
                className="min-h-9 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold hover:bg-white/25"
              >
                {listenPaused ? t('test.resume') : t('test.pause')}
              </button>
              {listenFollow ? (
                <span className="px-2 text-sm font-semibold">
                  {listenAyah ? t('reader.listeningAyah').replace('{ayah}', listenAyah) : t('mode.listen')}
                </span>
              ) : (
                // Return-to-ayah affordance (v1.35): shown only after
                // the user scrolled away during Listen; tapping
                // re-enables follow and jumps back to the sounding
                // ayah's page. Same label text — no new copy.
                <button
                  type="button"
                  data-testid="listen-return-to-ayah"
                  onClick={() => {
                    listenFollowRef.current = true;
                    setListenFollow(true);
                    if (listenPage > 0) jumpToPage(listenPage, 0, false);
                  }}
                  className="min-h-9 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold underline decoration-dotted underline-offset-4 hover:bg-white/25"
                >
                  {listenAyah ? t('reader.listeningAyah').replace('{ayah}', listenAyah) : t('mode.listen')}
                </button>
              )}
              <span className="hidden px-1 text-xs text-white/70 sm:inline">{reciterName}</span>
              <button
                type="button"
                onClick={() => stopListen()}
                aria-label={t('surah.stopListening')}
                className="min-h-9 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold hover:bg-white/25"
              >
                {t('surah.stopListening')}
              </button>
            </div>
            {listenNote && (
              <p className="pointer-events-auto max-w-md rounded-full bg-white px-3 py-1 text-center text-xs font-semibold text-[#6B7280] shadow-md ring-1 ring-[#E8EAED]">
                {listenNote}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Tap-a-line translation panel: the translation (and
          transliteration, when on) of the tapped line's ayahs. The
          mushaf page is never altered. In memorise mode the Arabic is
          withheld — it would reveal the hidden words. */}
      {transPanel && (
        <div
          className="safe-bottom-68 fixed inset-x-0 z-50"
          role="dialog"
          aria-label={t('common.translation')}
        >
          <div className="mx-auto max-w-2xl px-3">
            <div className="max-h-[45vh] overflow-y-auto rounded-2xl bg-white p-4 shadow-xl ring-1 ring-[#E8EAED]">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">
                  {t('common.translation')} · {translationName}
                </p>
                <button
                  type="button"
                  onClick={() => setTransPanel(null)}
                  aria-label={t('common.close')}
                  className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
                >
                  <IconClose className="h-5 w-5" />
                </button>
              </div>
              <ul className="mt-2 space-y-4">
                {transPanel.verses.map((v) => {
                  const ids = showTranslit
                    ? `${mushafTranslationId},57`
                    : String(mushafTranslationId);
                  const entry = transData.get(`${v.key}:${ids}`);
                  return (
                    <li key={v.key}>
                      <p className="text-xs font-bold text-[#6B7280]">{v.key}</p>
                      {!hideVerses && (
                        <p dir="rtl" lang="ar" translate="no" className="font-quran mt-1 text-right text-xl leading-relaxed text-[#102E26]">
                          {v.arabic}
                        </p>
                      )}
                      {entry === undefined ? (
                        <p className="mt-1 text-sm text-[#6B7280]">{t('common.loading')}</p>
                      ) : entry.failed ? (
                        <p className="mt-1 text-sm text-[#6B7280]">
                          {t('reader.translationFailed')}
                        </p>
                      ) : (
                        <>
                          {entry.translation && (
                            <p
                              lang={translationLangTag(mushafTranslationId)}
                              dir={translationLangDir(mushafTranslationId)}
                              translate="no"
                              className="mt-1 text-sm leading-relaxed text-[#1C2420]"
                            >
                              {entry.translation}
                            </p>
                          )}
                          {showTranslit && entry.transliteration && (
                            <p lang="ar-Latn" translate="no" className="mt-1 text-sm italic leading-relaxed text-[#5b6b62]">
                              {entry.transliteration}
                            </p>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// CAPACITOR (static export): useSearchParams() must sit under a Suspense
// boundary or the build fails. The inner component keeps the hook; this
// wrapper supplies the boundary for every parent (mushaf page, ReaderScreen).
export default function MushafReader() {
  return (
    <Suspense fallback={null}>
      <MushafReaderInner />
    </Suspense>
  );
}
