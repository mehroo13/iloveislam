// app/hifz/components/MushafPageView.tsx — one mushaf page in the
// single-page view (route /hifz/mushaf/[page]).
//
// The page itself renders in MushafPageFrame (shared with the continuous
// reader); this component owns the single-page chrome around it: the
// memorise / edition / zoom controls and the scaled-page viewport
// (fixed design width per edition, CSS `zoom` to fit — see the scaled-page
// note below). The page number belongs to one of the original four
// 15-line prints (shared mushafEdition setting). For the full
// continuous reader, use
// /hifz/mushaf.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getSurahById, type HifzSurah } from '../surahs';
import type { MushafVerse } from '../lib/fetch';
import { getScriptPref, setScriptPref } from '../lib/script';
import {
  MUSHAF_EDITIONS,
  editionFromSettings,
  linesPerPageForEdition,
  scriptForEdition,
  totalPagesForEdition,
  type MushafEditionId,
} from '../lib/mushaf-edition';
import { juzFirstPageForEdition } from '../lib/mushaf-surah-pages';
import { convertEditionPage } from '../lib/mushaf-page-ranges';
import { loadProgress, saveProgress, markAttempt, loadSettings, saveSettings } from '../progress';
import { loadBookmarks, saveBookmarks } from '../lib/bookmarks';
import { loadFrequentMistakeKeys } from '../lib/reader-mistakes';
import { loadSimilarWordSet } from '../lib/similar-phrases';
import { writeReaderSavedPos } from '../lib/reader-position';
import { MODE_EVENT, ayahKeyForRevealedWord, lastReadSlug, requestMode, saveMode, type HifzMode } from '../lib/mode';
import MushafPageFrame from './MushafPageFrame';
import MushafStatusStrip from './MushafStatusStrip';
import type { MushafPageStatus } from './MushafFixedPage';
import { fillWidthUserZoom, fitOnePageScale } from '../lib/mushaf-zoom';
import { mushafFrameHeight } from '../lib/mushaf-fixed-layout';
import { mushafDesignSpec } from '../lib/mushaf-fixed-layout';
import { documentIsRtl, focalScroll, scrollFromLeft, scrollLeftFor } from '../lib/mushaf-zoom';
import { suppressWordTaps } from '../lib/tap-suppression';
import { fetchReaderPageCached } from '../lib/reader-page-cache';
import { MushafTopBar, MushafBottomBar, ReaderSheet } from './MushafReader';
import SurahList from './SurahList';
import { useT } from '../lib/i18n';
import { ImmersiveHint, useImmersive } from './Immersive';

/** Zoom limits for the scaled page (multiplier on top of the fit scale). */
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;

export default function MushafPageView({
  page: initialPage,
  verses,
  hideInitial = false,
}: {
  page: number;
  verses: MushafVerse[];
  /** Start with the words hidden (from ?memorize=1). */
  hideInitial?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  // The original print being read (shared mushafEdition setting).
  // Resolved on mount — the server shell renders
  // the Madani default, then the stored print takes over and its
  // page data replaces the shell's.
  const [edition, setEdition] = useState<MushafEditionId>('madani-1405');
  const [editionReady, setEditionReady] = useState(false);
  const totalPages = totalPagesForEdition(edition);
  const script = scriptForEdition(edition);
  /* The displayed page is STATE, seeded from the route. Static
   * shells cover pages 1-604; Indo-Pak pages 605-610 use
   * history.replaceState because no shell exists for them. The same
   * path covers an edition switch whose converted page number is
   * unchanged. */
  const [page, setPage] = useState(initialPage);
  useEffect(() => {
    setPage(initialPage);
  }, [initialPage]);
  const navToPage = useCallback(
    (n: number) => {
      setPage(n);
      if (n >= 1 && n <= 604 && n !== initialPage) {
        router.push(`/hifz/mushaf/${n}`);
      } else if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `/hifz/mushaf/${n}`);
      }
    },
    [initialPage, router],
  );
  useEffect(() => {
    let ed: MushafEditionId = 'madani-1405';
    try {
      ed = editionFromSettings(loadSettings(), getScriptPref());
      setEdition(ed);
    } catch {
      /* default stands */
    }
    /* Defensive conversion if a route page ever exceeds the
     * selected original print. */
    if (initialPage > totalPagesForEdition(ed)) {
      const target = convertEditionPage('madani-1405', initialPage, ed);
      setPage(target);
      window.history.replaceState(null, '', `/hifz/mushaf/${target}`);
    }
    setEditionReady(true);
  }, [initialPage]);
  /* Record the displayed page under the shared reader-position key
   * (2026-11-29): this view never touched
   * ili_mushaf_reader_pos_v1, so opening /hifz/mushaf/582 directly
   * left a stale stored spot (e.g. 581/77:23) in place, closing
   * left it there, and the home reader then restored to 581. The
   * shape mirrors MushafReader's save exactly — {page, mode, zoom,
   * frac} with mode 'page' — so the home reader restores to the top
   * of this page (no ayah: a single-page view has no within-page
   * anchor). */
  useEffect(() => {
    if (!editionReady) return;
    writeReaderSavedPos({ page, mode: 'page', zoom: 1, frac: 0, edition });
  }, [page, edition, editionReady]);
  const [liveVerses, setLiveVerses] = useState<MushafVerse[]>(verses);
  // CAPACITOR (packaged app, static export): the server page prerenders
  // this screen as a shell (empty verses), so fetch the page words on
  // mount. The shell's verses are Madani 1405 data: they stand only
  // when that is the selected print; any other print fetches its own
  // page from the edition-aware reader-page route.
  useEffect(() => {
    if (!editionReady) return;
    if (edition === 'madani-1405' && verses.length > 0) {
      setLiveVerses(verses);
      return;
    }
    let alive = true;
    // v1.15: every edition goes through the reader-page cache, so a
    // previously read page opens offline. Madani 1405 shell verses
    // above still stand when present.
    const load = fetchReaderPageCached(page, edition).then(
      (d) => (d?.verses ?? []) as MushafVerse[],
    );
    load
      .then((v) => {
        if (alive) setLiveVerses(v);
      })
      .catch(() => { /* keep empty; the frame shows the empty page */ });
    return () => {
      alive = false;
    };
  }, [page, edition, editionReady, verses]);

  // Mushaf edition change: persist the shared setting and
  // navigate to the same ayah's page in the new print.
  const changeEdition = useCallback(
    (id: MushafEditionId) => {
      if (id === edition) return;
      try {
        saveSettings({ ...loadSettings(), mushafEdition: id, mushafLinesPerPage: linesPerPageForEdition(id) });
        setScriptPref(scriptForEdition(id));
      } catch {
        /* storage unavailable — navigation still applies the print */
      }
      setEdition(id);
      navToPage(convertEditionPage(edition, page, id));
    },
    [edition, page, navToPage],
  );
  // Tarteel-clean chrome: chapter sheet + reader settings sheet.
  const [navOpen, setNavOpen] = useState(false);
  const { immersive, setImmersive, hint: immersiveHint, tapHandlers: immersiveTap } = useImmersive();
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Tajweed colours (display only): the existing "Show Tajweed colours"
  // setting, previously applied only on the surah reader — now also here.
  const [tajweedOn, setTajweedOn] = useState(false);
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
  // Bookmark this page (shared list with the continuous reader and the
  // bookmarks page).
  const [pageBookmarked, setPageBookmarked] = useState(false);
  useEffect(() => {
    try {
      setPageBookmarked(loadBookmarks().some((b) => b.kind === 'page' && b.page === page));
    } catch {
      setPageBookmarked(false);
    }
  }, [page]);
  const togglePageBookmark = useCallback(() => {
    try {
      const list = loadBookmarks();
      const exists = list.some((b) => b.kind === 'page' && b.page === page);
      const next = exists
        ? list.filter((b) => !(b.kind === 'page' && b.page === page))
        : [...list, { kind: 'page' as const, page, addedAt: Date.now() }];
      saveBookmarks(next);
      setPageBookmarked(!exists);
    } catch {
      /* storage unavailable — the button just doesn't persist */
    }
  }, [page]);
  // Practice-mode selection from the mic button — the single-page
  // replacement for the hidden global ModeSwitcher pill.
  // Memorise / Reading are applied in place (listener below); Test
  // navigates to /hifz/test; Recite goes DIRECTLY to the coach
  // (2026-11-28, Issue 3 — the surah-page hop stranded users on a
  // "reload the page" error), with from=home so its back arrow
  // returns here, not the Dashboard (Issue 2).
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
  // Memorisation mode (§22, screenshot 4): words hidden as thin grey rules,
  // revealed word-by-word by peeking. ?memorize=1 opens the page hidden.
  const [hideVerses, setHideVerses] = useState(hideInitial);
  // Memorize audit (2026-12-01): entered from Memorize via ?memorize=1,
  // so "Go back" returns to /hifz/memorize instead of the mushaf index.
  // Every other entry keeps the old destination (/hifz/mushaf).
  const [fromMemorize, setFromMemorize] = useState(false);
  const [revealedCount, setRevealedCount] = useState(0);
  const [peekCount, setPeekCount] = useState(0);
  // Mistake-history marking (Tarteel row 17, §5.1): words the user has
  // missed repeatedly show in a stronger colour — red + dotted underline,
  // the same marking the coach uses for a wrong word — and stay visible
  // as red rules while verses are hidden. "Frequent" = missed 2+ times
  // in total (addMistake merges same-day repeats into `attempts`, so the
  // count is the sum of attempts across log entries for that word). One
  // lone miss is not marked: a single flag can be a false positive, and
  // Tarteel's own docs admit false positives happen. The marking is
  // keyed "surah:ayah:normalised-word" — normalisation (diacritics,
  // alef variants, Indo-Pak letters stripped the same way on both sides)
  // is what lets a coach-logged word match the mushaf word, which may
  // carry merged pause marks or be in the other script. Gated by the
  // existing "Highlight mistake history" setting (default on); when it
  // is off there is no marking and no legend.
  const [frequentMistakes, setFrequentMistakes] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [mistakeMarkingOn, setMistakeMarkingOn] = useState(true);
  const [hideMarkers, setHideMarkers] = useState(false);
  const [similarOn, setSimilarOn] = useState(false);
  const [similarWords, setSimilarWords] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  useEffect(() => {
    try {
      const raw = localStorage.getItem('ili_hifz_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { highlightMistakes?: boolean; hideAyahMarkers?: boolean; colorSimilarPhrases?: boolean };
        if (parsed.highlightMistakes === false) {
          setMistakeMarkingOn(false);
        }
        if (parsed.hideAyahMarkers === true) setHideMarkers(true);
        if (parsed.colorSimilarPhrases === true) setSimilarOn(true);
      }
      const counts = loadFrequentMistakeKeys();
      setFrequentMistakes(counts);
    } catch {
      // Storage unreadable: no marking, the page still renders.
    }
  }, []);
  /* "Color similar phrases" (Settings → Marking): the normalised
   * words this page's ayahs share with a similar verse, loaded
   * lazily per ayah from /mutashabihat.json. */
  useEffect(() => {
    if (!similarOn) {
      setSimilarWords(new Map());
      return;
    }
    let cancelled = false;
    const keys = [...new Set(liveVerses.map((v) => v.verse_key))];
    void Promise.all(keys.map(async (k) => {
      const [s, a] = k.split(':').map(Number);
      return [k, await loadSimilarWordSet(s, a)] as const;
    })).then((pairs) => {
      if (cancelled) return;
      setSimilarWords(new Map(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [similarOn, liveVerses]);

  const [weakOnPage, setWeakOnPage] = useState(0);
  const [compactText, setCompactText] = useState(false);
  // Audit m1: jump-to-page number (the chapter sheet jumps by surah /
  // juz, not by page — 604 pages one at a time is the only other way).
  const [jump, setJump] = useState('');
  const goToPage = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(jump);
    if (Number.isInteger(n) && n >= 1 && n <= totalPages) {
      navToPage(n);
    }
  };

  // --- Scaled-page rendering (mobile mushaf fix, 2026-11-22) ---
  // WHY: every mushaf line is one <p> at a fixed ~33px font. On a phone
  // the frame is ~300px wide, so a ~650px-wide line wraps onto two visual
  // lines and the kashida filler centres the fragments — the "two centred
  // parts" Mehran saw. Shrinking the font or re-flowing the text cannot
  // fix that without breaking the Madani line breaks, so the page is
  // rendered once at the print's design width (the width it has on
  // desktop, where the layout is verified) and scaled as a whole to fit
  // the screen. Scaling never re-flows text: line breaks, word order and
  // glyph shaping are identical at every width, and zooming only changes
  // the scale, never the layout.
  // WHY CSS `zoom`, NOT `transform: scale()`: both paint the same, but
  // transform leaves the layout box unscaled, which breaks two things
  // that were caught in headless verification (2026-11-22): (1) with
  // transform-origin centre the scaled page sits centred in its 970px
  // layout box, so at fit zoom the whole frame renders off-screen right
  // of the 308px window — the frame looked completely empty; (2) the
  // scroll container's scrollWidth/scrollHeight stay unscaled (970/1159),
  // so native panning scrolls into empty space. `zoom` scales layout
  // too: scrollWidth/scrollHeight are the true visual sizes, panning
  // works natively, and the kashida filler still measures the design
  // width (verified: line clientWidth stays ~920 under zoom, tatweel
  // intact, no wraps). `zoom` is supported in Chrome, Safari and
  // Firefox 126+; the one risk is a very old browser ignoring it and
  // showing the page at full width.
  // The line divisions themselves are authentic: Quran.com verses/by_page
  // gives every word its Madani line_number, and the renderer groups
  // words by that number — no line break is invented and no ayah text is
  // re-divided. Madani renders in UthmanicHafs (KFGQPC) since v1.15;
  // Indo-Pak keeps Scheherazade New. Both self-hosted.
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const zoomWrapRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [pageStatus, setPageStatus] = useState<MushafPageStatus | null>(null);
  const [pageHeight, setPageHeight] = useState(0);
  const [zoom, setZoom] = useState(1);
  const fitScaleRef = useRef(1);
  const prevVpWidthRef = useRef(0);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const zoomRef = useRef(1);
  const scale = fitScale * zoom;

  // Measure the available width (fit scale) and unscaled page height.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = vp.clientWidth;
      if (w > 0) {
        // Measured viewport (v1.18): width AND the height left
        // below the viewport's own top edge, minus the prev/next
        // row, bottom bar and adaptive banner reserve. No
        // hardcoded dvh cap clipping the last lines.
        const banner =
          parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue(
              '--ili-ad-banner-h',
            ) || '0',
          ) || 0;
        // v1.22: in immersive the prev/next row + bottom bar are
        // hidden, so reserving their 132px made the fullscreen
        // page smaller than the normal one. Reserve only what is
        // actually on screen.
        const availH =
          window.innerHeight - vp.getBoundingClientRect().top - (immersive ? 0 : 132) - banner;
        const spec = mushafDesignSpec(edition);
        const next = Math.min(
          1,
          fitOnePageScale(w, availH, spec.designWidth, mushafFrameHeight(spec)),
        );
        // v1.22: a height-only fit change (immersive toggle)
        // must not rescale a Fit/zoomed page past the screen
        // edges — counter-adjust zoom, render scale preserved.
        const prevFit = fitScaleRef.current;
        if (
          prevFit > 0 &&
          Math.abs(prevFit - next) > 0.001 &&
          zoomRef.current > 1.01 &&
          Math.abs((prevVpWidthRef.current || w) - w) <= 1
        ) {
          const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomRef.current * (prevFit / next)));
          zoomRef.current = z;
          setZoom(z);
        }
        prevVpWidthRef.current = w;
        fitScaleRef.current = next;
        setFitScale((prev) => (Math.abs(prev - next) < 0.001 ? prev : next));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(vp);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [edition, pageStatus?.state, immersive]);
  useEffect(() => {
    const wrap = zoomWrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const h = wrap.offsetHeight;
      if (h > 0) {
        setPageHeight((prev) => (prev === h ? prev : h));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Zoom, keeping the focal point (pinch midpoint / viewport centre)
  // stable by re-anchoring the scroll position after the scale changes.
  const applyZoom = (next: number, focalX?: number, focalY?: number) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const vp = viewportRef.current;
    const prevScale = fitScaleRef.current * zoomRef.current;
    const nextScale = fitScaleRef.current * clamped;
    let fx = 0;
    let fy = 0;
    let fromLeft = 0;
    let sy = 0;
    const rtl = documentIsRtl();
    if (vp) {
      const rect = vp.getBoundingClientRect();
      fx = focalX !== undefined ? focalX - rect.left : vp.clientWidth / 2;
      fy = focalY !== undefined ? focalY - rect.top : vp.clientHeight / 2;
      fromLeft = scrollFromLeft(vp, rtl);
      sy = vp.scrollTop;
    }
    zoomRef.current = clamped;
    setZoom(clamped);
    if (vp && prevScale > 0) {
      const target = focalScroll(fromLeft, sy, fx, fy, nextScale / prevScale);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          vp.scrollLeft = scrollLeftFor(target.fromLeft, vp, rtl);
          vp.scrollTop = Math.min(Math.max(0, vp.scrollHeight - vp.clientHeight), target.top);
        });
      });
    }
  };
  const applyZoomRef = useRef(applyZoom);
  useEffect(() => {
    applyZoomRef.current = applyZoom;
  });

  /* Fit (v1.20, Mehran: "no space at the sides"): zoom so the
   * page covers the FULL available width edge to edge —
   * renderScale = availW/intrinsicW over the fit-page base.
   * Height is not fitted; the viewport grows with the page and
   * scroll/pan reaches the rest. Lands on the page top. */
  const fitFillWidth = () => {
    const vp = viewportRef.current;
    if (!vp) return;
    const spec = mushafDesignSpec(edition);
    const base = fitScaleRef.current > 0 ? fitScaleRef.current : 1;
    applyZoom(fillWidthUserZoom(vp.clientWidth, spec.designWidth, base));
    window.setTimeout(() => {
      vp.scrollTo({ top: 0, left: 0 });
    }, 90);
  };

  // Pinch-to-zoom (two fingers) and Ctrl+wheel / trackpad pinch.
  // Native listeners, not React handlers: the move handler must be
  // non-passive so preventDefault() stops the browser's own pinch/scroll
  // while a pinch is in progress. The viewport's touch-action (pan-x
  // pan-y) keeps one-finger panning working and leaves pinch gestures to
  // this handler; the +/- buttons are the fallback if a browser does not
  // deliver the gesture. Native browser pinch-zoom of the whole page
  // still works outside the page frame (the root viewport sets no
  // maximum-scale / user-scalable restriction).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    // v1.21 transform pinch: compositor scale during the gesture,
    // CSS zoom commits once on release (rest geometry unchanged).
    const pinch = { active: false, d0: 0, z0: 1, cx: 0, cy: 0, cx0: 0, cy0: 0, ox: 0, oy: 0, pending: 1, raf: 0 };
    const dist = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinch.active = true;
        suppressWordTaps(600);
        pinch.d0 = dist(e.touches);
        pinch.z0 = zoomRef.current;
        pinch.cx = pinch.cx0 = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        pinch.cy = pinch.cy0 = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        pinch.pending = pinch.z0;
        const wrap = zoomWrapRef.current;
        if (wrap) {
          const r = wrap.getBoundingClientRect();
          pinch.ox = pinch.cx - r.left;
          pinch.oy = pinch.cy - r.top;
          wrap.style.willChange = 'transform';
        }
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch.active || e.touches.length !== 2 || pinch.d0 <= 0) return;
      e.preventDefault();
      suppressWordTaps(600);
      pinch.cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      pinch.cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      pinch.pending = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.z0 * (dist(e.touches) / pinch.d0)));
      if (!pinch.raf) {
        pinch.raf = requestAnimationFrame(() => {
          pinch.raf = 0;
          const wrap = zoomWrapRef.current;
          if (!wrap) return;
          wrap.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`;
          wrap.style.transform = `translate(${pinch.cx - pinch.cx0}px, ${pinch.cy - pinch.cy0}px) scale(${pinch.pending / pinch.z0})`;
        });
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (pinch.active && e.touches.length < 2) {
        pinch.active = false;
        if (pinch.raf) cancelAnimationFrame(pinch.raf);
        pinch.raf = 0;
        suppressWordTaps(450);
        const wrap = zoomWrapRef.current;
        if (wrap) {
          wrap.style.transform = '';
          wrap.style.transformOrigin = '';
          wrap.style.willChange = '';
        }
        applyZoomRef.current(pinch.pending, pinch.cx, pinch.cy);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      applyZoomRef.current(zoomRef.current * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
    };
    vp.addEventListener('touchstart', onTouchStart, { passive: true });
    vp.addEventListener('touchmove', onTouchMove, { passive: false });
    vp.addEventListener('touchend', onTouchEnd);
    vp.addEventListener('touchcancel', onTouchEnd);
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      vp.removeEventListener('touchstart', onTouchStart);
      vp.removeEventListener('touchmove', onTouchMove);
      vp.removeEventListener('touchend', onTouchEnd);
      vp.removeEventListener('touchcancel', onTouchEnd);
      vp.removeEventListener('wheel', onWheel);
    };
  }, []);

  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      // ?memorize=1 is only ever linked from Memorize (the practice
      // picker and the per-page "Practise hidden" rows), so it is
      // exactly "entered from Memorize" — no from= param needed.
      if (q.get('memorize') === '1') {
        setHideVerses(true);
        setFromMemorize(true);
      }
      const raw = localStorage.getItem('ili_hifz_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { mushafLines?: number; tajweedColors?: boolean };
        if (parsed.mushafLines === 16) setCompactText(true);
        if (parsed.tajweedColors === true) setTajweedOn(true);
      }
    } catch {
      /* defaults */
    }
  }, []);

  // Keyboard page turning: ← / → move a page, as in the continuous
  // reader. Ignored while typing or while a sheet is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (navOpen || settingsOpen) return;
      if (e.key === 'ArrowLeft' && page > 1) navToPage(page - 1);
      if (e.key === 'ArrowRight' && page < totalPages) navToPage(page + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navOpen, settingsOpen, page, navToPage, totalPages]);

  const surahIds = [...new Set(liveVerses.map((v) => Number(v.verse_key.split(':')[0])))];
  const surahs = surahIds.map(getSurahById).filter((s): s is HifzSurah => Boolean(s));
  // Juz for the location pill (largest juz whose first page is <= this one).
  const juzHere = (() => {
    const first = juzFirstPageForEdition(edition);
    let j = 1;
    for (let n = 1; n <= 30; n++) {
      if ((first[n] ?? Infinity) <= page) j = n;
    }
    return j;
  })();

  const peekedAyahsRef = useRef<Set<string>>(new Set());
  // Peek recording (Stage 4): a peek is help-needed for that ayah —
  // markAttempt(…, 'peek') resets its correct streak and puts it in the
  // revision queue. One peek per ayah per page-view is recorded, however
  // many words of that ayah are peeked.
  const recordPeek = (surah: number, ayah: number) => {
    const key = `${surah}:${ayah}`;
    if (peekedAyahsRef.current.has(key)) return;
    peekedAyahsRef.current.add(key);
    try {
      saveProgress(markAttempt(loadProgress(), surah, ayah, 'peek'));
    } catch {
      /* storage unavailable — the reveal still works */
    }
  };

  const peekNext = () => {
    // The word about to be revealed is at index `revealedCount` in the
    // frame's reading order — map it back to its ayah first.
    const hit = ayahKeyForRevealedWord(liveVerses, script, revealedCount);
    if (hit) recordPeek(hit.surah, hit.ayah);
    setRevealedCount((c) => c + 1);
    setPeekCount((c) => c + 1);
  };
  const peekRest = () => {
    for (const v of liveVerses) {
      const [s, a] = v.verse_key.split(':').map(Number);
      if (Number.isInteger(s) && Number.isInteger(a)) recordPeek(s, a);
    }
    setRevealedCount(100000);
    setPeekCount((c) => c + 1);
  };

  /* Floating mode switcher (Stage 4): Memorise hides the words here,
     Reading shows them again. Recite / Listen / Test are not handled
     here — the switcher navigates to the surah reader or /hifz/test. */
  useEffect(() => {
    const onMode = (e: Event) => {
      const m = (e as CustomEvent<{ mode: HifzMode }>).detail?.mode;
      if (m === 'memorise') {
        e.preventDefault();
        setHideVerses(true);
        setRevealedCount(0);
        setPeekCount(0);
        saveMode('memorise');
      } else if (m === 'reading') {
        e.preventDefault();
        setHideVerses(false);
        setRevealedCount(0);
        setPeekCount(0);
        saveMode('reading');
      }
    };
    window.addEventListener(MODE_EVENT, onMode);
    return () => window.removeEventListener(MODE_EVENT, onMode);
  }, []);

  return (
    <div
      onPointerDownCapture={immersiveTap.onPointerDownCapture}
      onPointerUpCapture={immersiveTap.onPointerUpCapture}
      onClickCapture={immersiveTap.onClickCapture}
    >
      {/* Back (2026-11-30): the single-page view had no on-screen
          back button at all — it goes to the continuous reader
          (/hifz/mushaf), the home surface this page is a sub-screen
          of. Not sticky: it scrolls away with the page, like the
          back button on every other feature screen. Memorize audit
          (2026-12-01): when the page was entered from Memorize
          (?memorize=1), "Go back" returns to /hifz/memorize instead,
          so a practise session leads back to where it started. */}
      {/* Tarteel-clean top bar (sticky): hamburger | centre location
          pill | bookmark / search / settings. No gift icon (Premium
          affordance). Hide, zoom, script and tajweed controls
          moved into the settings sheet; the chapter list into the
          hamburger sheet. */}
      {!immersive && (
      <div className="safe-bar-top sticky top-0 z-40 -mx-4 border-b border-[#E8EAED] bg-white px-2 sm:px-3">
        <div className="mx-auto max-w-5xl">
          <MushafTopBar
            title={surahs[0]?.name ?? 'Mushaf'}
            subtitle={`Page ${page} | ${t('reader.juzLabel').replace('{n}', String(juzHere))}`}
            bookmarked={pageBookmarked}
            bookmarkAria={
              pageBookmarked
                ? t('reader.removeBookmarkAria').replace('{n}', String(page))
                : t('reader.bookmarkAria').replace('{n}', String(page))
            }
            onToggleBookmark={togglePageBookmark}
            onOpenNav={() => setNavOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onImmersive={() => setImmersive(true)}
            backHref={fromMemorize ? '/hifz/memorize' : '/hifz/mushaf'}
          />
        </div>
      </div>
      )}

      {/* Juz / Surah sheet (hamburger + centre pill). Lists only, in
          Tarteel's order: Recently Read (real history only, hidden when
          empty), "Juz and Surah Lists" label, Juz / Surah /
          Bookmarks pills, sort + shown-progress labels, the 30 Juz
          and the 114 surahs in plain order. No Practice Mode
          rows (mode switching lives in the reader bottom bar), no
          prev/next row, no "Continuous reader" pill — the lists start
          at the top of the sheet. */}
      <ReaderSheet open={navOpen} onClose={() => setNavOpen(false)} side="left" title={t('rb.list.juzSurahLists')} dragHandle>
        <SurahList variant="drawer" />
      </ReaderSheet>

      {/* Reader settings sheet (gear): zoom, script, text size, tajweed
          colours, hide words. */}
      <ReaderSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} side="right" title={t('reader.readerSettings')}>
        <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('reader.readerZoom')}</p>
        <div className="mt-2 flex items-center gap-1 rounded-full border border-[#E8EAED] bg-white p-0.5" role="group" aria-label={t('mpv.zoomGroup')}>
          <button
            type="button"
            onClick={() => applyZoom(zoom - ZOOM_STEP)}
            disabled={zoom <= MIN_ZOOM}
            aria-label={t('mpv.zoomOut')}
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
            aria-label={t('mpv.zoomIn')}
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
        </div>
        <p className="mt-2 text-xs text-[#6B7280]">{t('mpv.zoomNote')}</p>
        {/* Original mushaf editions only; the script follows the
            print. Changing it navigates to the same ayah's page. */}
        <p className="mt-5 text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.mushafType.edition')}</p>
        <label className="mt-2 flex min-w-0 items-center gap-2 text-sm font-medium text-[#111827]">
          <span className="sr-only">{t('rb.mushafType.edition')}</span>
          <select
            value={edition}
            data-testid="page-mushaf-edition"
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
              setHideVerses((h) => !h);
              setRevealedCount(0);
              setPeekCount(0);
            }}
            aria-pressed={hideVerses}
            className={`min-h-11 w-full rounded-full px-4 py-2 text-sm font-semibold ${
              hideVerses ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white text-[#111827] hover:bg-[#F3F4F6]'
            }`}
          >
            {hideVerses ? t('mpv.showVerses') : t('mpv.hideVersesMemorise')}
          </button>
        </div>
        {tajweedOn && (
          <p className="mt-3 text-xs text-[#6B7280]">{t('rb.reader.tajweedNote')}</p>
        )}
        {mistakeMarkingOn && weakOnPage > 0 && (
          <p className="mt-3 text-xs text-[#6B7280]">
            <span className="live-word-wrong font-semibold">{t('mpv.weakLabel')}</span>{' '}
            {weakOnPage === 1
              ? t('mpv.weakOne').replace('{n}', String(weakOnPage))
              : t('mpv.weakMany').replace('{n}', String(weakOnPage))}
          </p>
        )}
        <Link
          href="/hifz/settings"
          className="mt-4 inline-flex min-h-11 items-center rounded-full border border-[#E8EAED] bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
        >{t('rb.reader.allSettings')} →</Link>
      </ReaderSheet>

      {hideVerses && !immersive && (
        <p className="mt-3 text-center text-sm text-[#6B7280]">
          {t('mpv.hideNote')}
          {mistakeMarkingOn && weakOnPage > 0 ? ` ${t('mpv.hideNoteRed')}` : ''}
        </p>
      )}

      {/* Full-bleed page: no grey frame, no margin — the white mushaf
          page fills the screen edge to edge, as on Tarteel. The -mx-4
          cancels the main column's px-4, exactly like the sticky top
          bar above. */}
      {!immersive && <MushafStatusStrip status={pageStatus} />}
      <div className="-mx-4">
        {/* Scaled-page viewport: the frame inside is always
            the original design width and is scaled with CSS `zoom` to fit
            (see the scaled-page note above). The viewport's height is the
            scaled page height, so the page never overflows the screen at
            fit zoom; zoomed in, it scrolls/pans natively. touch-action
            pan-x pan-y keeps one-finger panning working and leaves pinch
            gestures to the handler above. */}
        <div
          ref={viewportRef}
          data-mushaf-zoom={zoom}
          onDoubleClick={(e) => { suppressWordTaps(450); applyZoom(zoom > MIN_ZOOM ? MIN_ZOOM : 2, e.clientX, e.clientY); }}
          onPointerDown={(e) => { swipeRef.current = immersive ? { x: e.clientX, y: e.clientY } : null; }}
          onPointerUp={(e) => {
            // v1.22 fullscreen swipe: left-to-right = next page,
            // right-to-left = previous (edge taps also work).
            // Only when the page fits the width; zoomed wider,
            // the drag stays a pan.
            const d = swipeRef.current;
            swipeRef.current = null;
            if (!immersive || !d) return;
            const vp = viewportRef.current;
            const fits = !vp || mushafDesignSpec(edition).designWidth * scale <= vp.clientWidth + 1;
            if (!fits) return;
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.8) return;
            if (dx > 0 && page < totalPages) navToPage(page + 1);
            else if (dx < 0 && page > 1) navToPage(page - 1);
          }}
          onPointerCancel={() => { swipeRef.current = null; }}
          style={{
            /* Fixed viewport (v1.16): height is the scaled page
             * height capped to the available area (dvh minus header/
             * controls/banner reserve), and BOTH axes pan inside
             * this container — vertical pan is no longer split with
             * document scroll. */
            height: pageHeight > 0 ? Math.ceil(pageHeight * scale) : undefined,
            overflow: 'auto',
            touchAction:
              immersive &&
              mushafDesignSpec(edition).designWidth * scale <=
                (typeof window !== 'undefined' ? window.innerWidth : 9999) + 1
                ? 'pan-y'
                : 'pan-x pan-y',
            overscrollBehavior: 'contain',
          }}
        >
          <div
            ref={zoomWrapRef}
            style={{
              width: mushafDesignSpec(edition).designWidth,
              /* Centred only when it fits; zoomed, it starts at the
               * left edge so pan reaches both edges (a centred
               * oversized box can hide its left edge). */
              margin: zoom > MIN_ZOOM ? '0' : '0 auto',
              // String, not number: React would append 'px' to a numeric
              // zoom if it did not treat it as unitless.
              zoom: String(scale),
            }}
          >
            <MushafPageFrame
              page={page}
              verses={liveVerses}
              script={script}
              edition={edition}
              compactText={compactText}
              hidden={hideVerses}
              revealed={revealedCount}
              frequentMistakes={frequentMistakes}
              mistakeMarkingOn={mistakeMarkingOn}
              hideMarkers={hideMarkers}
              similarWords={similarWords}
              tajweedOn={tajweedOn}
              onWeakCount={setWeakOnPage}
              onPageStatus={setPageStatus}
            />
          </div>
        </div>
      </div>

      {/* Peek controls while words are hidden — in the normal flow
          directly under the page (D6, Memorize audit). They used to
          float fixed at bottom-[152px], sitting on top of the
          hidden-word rules mid-page at landing. In flow they can never
          cover a line: at fit zoom on a phone the page is short, so
          they sit just below it, still in reach. Same pills, same
          styling, same handlers — only the positioning changed. */}
      {hideVerses && !immersive && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={peekNext}
            aria-label={t('mpv.revealNextWord')}
            className="min-h-11 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#111827] shadow-md ring-1 ring-[#FFB800] hover:bg-[#F3F4F6]"
          >
            {t('mpv.nextWord')}
          </button>
          <button
            type="button"
            onClick={peekRest}
            aria-label={t('mpv.revealRestPage')}
            className="min-h-11 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#111827] shadow-md ring-1 ring-[#FFB800] hover:bg-[#F3F4F6]"
          >
            {t('mpv.revealRest')}
          </button>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#6B7280] shadow-md ring-1 ring-[#E8EAED]">
            {peekCount === 1
              ? t('mpv.peekOne').replace('{n}', String(peekCount)).replace('{r}', String(revealedCount))
              : t('mpv.peekMany').replace('{n}', String(peekCount)).replace('{r}', String(revealedCount))}
          </span>
        </div>
      )}

      {/* Page turning — the single-page view has no swipe and the chapter
          sheet no longer carries Prev/Next, so the turn controls live
          under the page (and on ← / → keys, see below). Audit m2: the
          labels wrapped at 390px ("← Previous / page") — the buttons
          are now no-wrap with tighter padding so each label stays on
          one line, and the centre label shrinks instead of pushing
          them to wrap. */}
      {!immersive && (
      <div className="mt-4 flex items-center justify-between gap-2">
        {page > 1 ? (
          <Link
            href={`/hifz/mushaf/${page - 1}`}
            onClick={(e) => { e.preventDefault(); navToPage(page - 1); }}
            className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-[#E8EAED] bg-white px-3 py-2 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
          >
            {t('mushaf.prevPage')}
          </Link>
        ) : (
          <span />
        )}
        <span className="min-w-0 shrink text-center text-sm font-semibold text-[#111827]">
          {t('mushaf.pageOf').replace('{page}', String(page)).replace('{total}', String(totalPages))}
        </span>
        {page < totalPages ? (
          <Link
            href={`/hifz/mushaf/${page + 1}`}
            onClick={(e) => { e.preventDefault(); navToPage(page + 1); }}
            className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-[#E8EAED] bg-white px-3 py-2 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
          >
            {t('mushaf.nextPage')}
          </Link>
        ) : (
          <span />
        )}
      </div>
      )}
      {/* Jump to a page number (audit m1). */}
      {!immersive && (
      <form onSubmit={goToPage} className="mt-3 flex items-center justify-center gap-2">
        <label htmlFor="mushaf-page-jump" className="sr-only">
          {t('mushaf.goToPage')}
        </label>
        <input
          id="mushaf-page-jump"
          type="number"
          min={1}
          max={totalPages}
          value={jump}
          onChange={(e) => setJump(e.target.value)}
          placeholder={t('mushaf.pagePlaceholder')}
          className="w-24 min-h-11 rounded-full border border-[#E8EAED] bg-white px-3 py-2 text-sm outline-none focus:border-[#15803D]"
        />
        <button
          type="submit"
          className="btn-p min-h-[48px] px-6"
        >
          {t('mushaf.go')}
        </button>
      </form>
      )}

      {/* Bottom bar: Mistakes / bookmarks / hide / practice modes + mic, one compact row. */}
      {!immersive && (
      <MushafBottomBar
        hideActive={hideVerses}
        onToggleHide={() => {
          setHideVerses((h) => !h);
          setRevealedCount(0);
          setPeekCount(0);
        }}
        onMic={() => selectPracticeMode('recite')}
        onSelectMode={selectPracticeMode}
      />
      )}
      <ImmersiveHint show={immersive && immersiveHint} />
      {/* Immersive page turning: edge taps (left = next page in a
          right-to-left mushaf, right = previous); centre tap exits. */}
      {immersive && page < totalPages && (
        <Link href={`/hifz/mushaf/${page + 1}`} onClick={(e) => { e.preventDefault(); navToPage(page + 1); }} aria-label={t('reader.nextPage')} data-immersive-edge className="fixed inset-y-0 left-0 z-40 w-12" />
      )}
      {immersive && page > 1 && (
        <Link href={`/hifz/mushaf/${page - 1}`} onClick={(e) => { e.preventDefault(); navToPage(page - 1); }} aria-label={t('reader.prevPage')} data-immersive-edge className="fixed inset-y-0 right-0 z-40 w-12" />
      )}
      {/* Bottom clearance for the fixed compact bar (44px row at
          16px + banner/safe-area): h-24 clears it. */}
      {!immersive && (
        <div
          aria-hidden="true"
          style={{ height: 'calc(76px + var(--ili-ad-banner-h, 0px) + env(safe-area-inset-bottom, 0px))' }}
        />
      )}
    </div>
  );
}
