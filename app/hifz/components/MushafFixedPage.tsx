// app/hifz/components/MushafFixedPage.tsx — the fixed-layout mushaf
// page engine (v1.15). Every mushaf surface renders through this:
// the home reader's continuous pages, the secondary readers
// (/hifz/mushaf, /hifz/mushaf/[page]), the Settings lines preview and
// the Mushaf Type / Book Settings edition previews.
//
// THE MODEL (see lib/mushaf-fixed-layout.ts for the slot derivation
// and design geometry): the page is laid out ONCE at its edition's
// intrinsic design width as a fixed grid of linesPerPage slots.
// Each printed line is an independent row — dir=rtl,
// white-space:nowrap, flex-wrap:nowrap, fixed slot height — so it can
// never wrap, whatever the column width, zoom, rotation or system
// font scale. The caller scales the whole page as one object with
// CSS `zoom` (fit-width × user zoom); scaling never re-lays-out.
// Lines justify to the printed margin by measured distribution
// (v1.19, lib/kashida): CSS word-spacing between the existing
// words plus a bounded whole-line horizontal scale, target 98.5%
// of the design column. Canonical text is never mutated — no
// tatweel insertion (the v1.16 filler), no letter separation, no
// diacritic change; v1.17's natural-width ragged rendering is
// superseded. Only genuinely short printed lines centre
// (surah-final, opening pages, Bismillah/heading slots).
// Measurement is at design width and cached, so zoom never
// re-runs it. No letter-spacing anywhere.
//
// WORD IDENTITY IS PRESERVED EXACTLY: id="word-{s}-{a}-{n}", classes
// reader-word highlight-green/red/amber mistake-word, data-verse-key
// ayah anchors, tap-ayah / long-press-word (500ms, suppression),
// rosette tap, hide/reveal that preserves occupied space (blur, or
// word-rules over visibility:hidden text), width-neutral tajweed
// runs and hideMarkers (visibility, never removal).
//
// FONTS (v1.17 strict state machine, lib/mushaf-font-state): a font
// is `ready` only after an actual load + document.fonts.check()
// verification — the v1.16 2.5s timeout / catch-to-ready path that
// painted generic fallback as if authentic is gone. Madani
// 1421/1441 render the authentic QPC per-page glyph fonts (V2
// plain / V4 colour) only when BOTH the verified page font and the
// exact-matching glyph codes for THIS edition+page are ready;
// until then the page renders UthmanicHafs text in the same fixed
// layout WITH a visible status + retry (never silently passed off
// as the printed glyph page). Madani 1405 renders UthmanicHafs.
// Indo-Pak renders text_indopak_nastaleeq in the bundled QuranWBW
// IndoPak Nastaleeq font; per-verse fallback is likewise labelled.
// Surah headings use the surah-names ligature font. If a bundled
// font fails verification the page shows an error + retry instead
// of painting in a generic face.

'use client';

import {V150} from '../lib/study150';
import { memo, useLayoutEffect, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isMasked, firstLetter, type StudioPrefs } from '../lib/recitation-studio';
import { getSurahById } from '../surahs';
import { BISMILLAH } from '../../quran/lib';
import {
  cleanMushafIndopak,
  cleanMushafUthmani,
  type MushafVerse,
} from '../lib/fetch';
import { fillMushafFrame } from '../lib/kashida';
import {
  alignWords,
  colorizeWord,
  TAJWEED_BLACK,
  type TajweedSurah,
} from '../lib/tajweed';
import {
  displayEntriesForLine,
  tokenIndexForRawPosition,
  type ReaderDisplayEntry,
} from '../lib/reader-words';
import {
  mistakeForKeys,
  type PeekInfo,
  type ReaderMistake,
} from '../lib/reader-mistakes';
import { normalizeArabic } from '../lib/alignment';
import {
  buildFixedSlots,
  mushafFrameHeight,
  renderedSlots,
  shortLineCandidates,
  type MushafDesignSpec,
  type MushafSlot,
} from '../lib/mushaf-fixed-layout';
import {
  ensurePageFontDetailed,
  glyphEditionFor,
  prefetchPageFonts,
  qpcFontFamily,
  setActiveGlyphFont,
} from '../lib/mushaf-packs';
import {
  glyphMapMatchesVerses,
  verifyBundledFont,
  type MushafFontStatus,
} from '../lib/mushaf-font-state';
import {
  getGlyphMapDetailed,
  type GlyphMap,
  type GlyphResult,
} from '../lib/qpc-glyphs';
import {
  decideDownload,
  getNetworkStatus,
  readDownloadOver,
  subscribeNetworkChanges,
} from '../lib/download-network';
import {
  getNastaleeqForVerses,
  splitEndMarker,
  splitTrailingWaqf,
  type NastaleeqMap,
} from '../lib/indopak-nastaleeq';
import { WAQF_GLYPHS, WAQF_UPM } from '../lib/waqf-glyphs';

/** Waqf/pause cluster as inline SVG (bundled Scheherazade outlines):
 *  a space-separated combining mark has no base letter and some
 *  Android fonts tofu-box it; SVG involves no device font at all.
 *  Canonical marks stay sr-only for copy/accessibility. Narrow:
 *  only the trailing cluster changes, word text/font/layout else. */
function renderWaqfMarks(marks: string): React.ReactNode {
  return (
    <span data-waqf-cluster>
      <span className="sr-only">{marks}</span>
      {[...marks].map((ch, i) => {
        const g = WAQF_GLYPHS[ch];
        if (!g) return null;
        const w = (g.xMax - g.xMin) / WAQF_UPM;
        const h = (g.yMax - g.yMin) / WAQF_UPM;
        return (
          <svg
            key={i}
            aria-hidden="true"
            viewBox={`${g.xMin} ${-g.yMax} ${g.xMax - g.xMin} ${g.yMax - g.yMin}`}
            style={{
              display: 'inline-block',
              width: `${w.toFixed(3)}em`,
              height: `${h.toFixed(3)}em`,
              verticalAlign: `${(g.yMin / WAQF_UPM).toFixed(3)}em`,
              marginInlineStart: '0.08em',
              fill: 'currentColor',
            }}
          >
            <g transform="scale(1 -1)">
              <path d={g.d} />
            </g>
          </svg>
        );
      })}
    </span>
  );
}
import { wordTapsSuppressed } from '../lib/tap-suppression';
import { firstRecitableWord, type LineTapInfo } from '../lib/line-tap';
import ReaderSurahHeader from './ReaderSurahHeader';
import { consumeWordLongPress, useTapGuard, useWordLongPress } from './ReaderAltViews';
import AyahActionsMenu from './AyahActionsMenu';
import { tajweedClass } from './SharedSheets';
import { t as translate } from '../lib/i18n';

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
function toArabicIndic(n: number): string {
  return String(n)
    .split('')
    .map((d) => ARABIC_INDIC_DIGITS[Number(d)] ?? d)
    .join('');
}

/** Ayah-end medallion: a double-ringed circle with small floral
 *  flourishes and the ayah number in Arabic-Indic numerals. Our own
 *  SVG (moved here from ReaderPage in v1.15; ReaderPage re-exports
 *  it for existing importers). Fixed 32px + 4px margins at design
 *  width — its width is part of the line's measured natural width. */
export function ReaderRosette({ ayah, muted = false }: { ayah: number; muted?: boolean }) {
  return (
    <span
      className="relative mx-1 inline-flex h-8 w-8 items-center justify-center align-middle"
      data-rosette={ayah}
      style={muted ? { opacity: 0.45 } : undefined}
    >
      <svg
        viewBox="0 0 40 40"
        className="absolute inset-0 h-full w-full"
        aria-hidden="true"
        fill="none"
        style={{ stroke: 'var(--reader-ink)' }}
      >
        <circle cx="20" cy="20" r="13" style={{ fill: 'var(--reader-card)' }} strokeWidth="1.25" />
        <circle cx="20" cy="20" r="10.5" strokeWidth="0.75" />
        <g style={{ fill: 'var(--reader-ink)' }} stroke="none">
          <path d="M 20 3.5 L 21.6 7 L 20 8.5 L 18.4 7 Z" />
          <path d="M 20 36.5 L 21.6 33 L 20 31.5 L 18.4 33 Z" />
          <path d="M 3.5 20 L 7 18.4 L 8.5 20 L 7 21.6 Z" />
          <path d="M 36.5 20 L 33 18.4 L 31.5 20 L 33 21.6 Z" />
        </g>
        <circle cx="16.5" cy="5.5" r="2" style={{ fill: 'var(--reader-card)' }} strokeWidth="1" />
        <circle cx="23.5" cy="5.5" r="2" style={{ fill: 'var(--reader-card)' }} strokeWidth="1" />
      </svg>
      <span className="relative text-[1rem] font-bold leading-none text-[#111827]">
        {toArabicIndic(ayah)}
      </span>
    </span>
  );
}

export type MushafHideMode = 'none' | 'line-blur' | 'word-rules' | 'word-mask';

export interface MushafFixedPageProps {
  page: number;
  verses: MushafVerse[];
  spec: MushafDesignSpec;
  /** Segmented tajweed data keyed by surah id (home reader). When
   *  absent and tajweedOn, the per-word heuristic class colours
   *  (secondary readers) — width-neutral either way. */
  tajweed?: Record<number, TajweedSurah>;
  tajweedOn?: boolean;
  /** Smaller type at design level (secondary reader's compact
   *  choice): font scales, slots/grid do not — lines still cannot
   *  wrap or move. */
  compactText?: boolean;
  hideMode?: MushafHideMode;
  /** line-blur: printed line numbers already revealed (peeked). */
  revealedLines?: ReadonlySet<number>;
  onRevealLine?: (lineNo: number, info?: PeekInfo) => void;
  /** word-rules: how many words (reading order) are revealed. */
  revealedCount?: number;
  /** v1.32 word-mask (candidate hide, reimplemented): studio hide
   *  option + reveal-as-recite. Masking is visibility-only — the
   *  word keeps its exact space, layout never moves. */
  maskPrefs?: Pick<StudioPrefs, 'hide' | 'reveal' | 'focus' | 'pick'>;
  weakWordKeys?: ReadonlySet<string>;
  highlightedWords?: ReadonlySet<string>;
  mistakes?: ReadonlyMap<string, ReaderMistake>;
  onMistakeWordClick?: (mistake: ReaderMistake, rect: DOMRect) => void;
  hideMarkers?: boolean;
  frequentMistakes?: ReadonlySet<string>;
  mistakeMarkingOn?: boolean;
  similarWords?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Listen word highlight (secondary readers). */
  activeWord?: { verseKey: string; wordIndex: number } | null;
  onLineTap?: (info: LineTapInfo) => void;
  onWeakCount?: (n: number) => void;
  onRosetteClick?: (verseKey: string) => void;
  onPlayFromVerse?: (verseKey: string, page: number, wordTarget?: { position: number; keys: string[] }, force?: boolean) => void;
  onPlayWord?: (verseKey: string, page: number, keys: string[], position?: number) => void;
  /** Home reader: per-ayah anchors (data-text-ayah) for visible-page
   *  tracking / restore / follow-the-word. */
  showAyahAnchors?: boolean;
  /** Home reader: one focusable Ayah-options control per ayah. */
  ayahMenu?: boolean;
  /** Rendered when verses is empty (page failed to load). */
  emptyState?: React.ReactNode;
  /** v1.18: printed-page status is reported OUT of the frame to
   *  the reader shell's in-flow status strip — never overlaid on
   *  Quran text. Only the current page should report (callers
   *  pass this only for the visible page). */
  onPageStatus?: (status: MushafPageStatus | null) => void;
}

/** Status of the authentic printed-page rendering for one page,
 *  rendered by the shell outside the page frame (v1.18). */
export interface MushafPageStatus {
  edition: string;
  page: number;
  state: 'ready' | 'downloading' | 'waiting-wifi' | 'failed';
  resource: 'page' | 'nastaleeq' | 'bundled';
  error?: string;
  /** Typed machine reason for diagnostics. */
  reason?: string;
  retry: () => void;
  /** Explicit user-confirmed download (allows mobile data once). */
  download: () => void;
}

/** Bundled-font verification for the fixed page (v1.17). Returns a
 *  strict status keyed by script+attempt: switching script resets
 *  to `loading` immediately (the previous script's font is never
 *  reported ready for the new one), a failed/slow load NEVER becomes
 *  ready by timeout, and `retry` re-runs the actual load+check. */
// CSS font requests can fail permanently for one document. Recover with
// the exact packaged bytes under a distinct family, never a substitute face.
const packagedFaces = {
  UthmanicHafs: ['uthmanic-hafs','8c00e7a7d5f773bcfb1642fdcfba505dbd81975fef39f14718827a32d075020c'],
  IndoPakNastaleeq: ['indopak-nastaleeq','ca2a573bd46af4a03f208ebfbaa0336242d0ea4199f1e20b1f06e1e2a1d87900'],
  surahnames: ['sura-names','0d8576e3f343a2a01f56cf12af27acad16e01ab023251d6fd368f5165843878b'],
} as const;
// Keep recently resolved display tokens for adjacent pages. The first
// synchronous render can reuse the verified spelling instead of briefly
// painting fallback text. No storage writes or extra network requests.
const recentNastaleeq = new Map<string,{expires:number;tokens:string[]}>();
function rememberNastaleeq(map:NastaleeqMap) {
  const expires = Date.now()+90000;
  for (const [key,tokens] of Object.entries(map)) {
    if (!tokens?.length || !tokens.every(t=>typeof t==='string' && t.trim())) continue;
    recentNastaleeq.delete(key);
    recentNastaleeq.set(key,{expires,tokens});
    if (recentNastaleeq.size>640) recentNastaleeq.delete(recentNastaleeq.keys().next().value!);
  }
}
function recentScript(verses:readonly {verse_key:string;words:readonly {position:number;char_type_name?:string}[]}[]):NastaleeqMap|null {
  if (!verses.length) return null;
  const now=Date.now();
  const out:NastaleeqMap={};
  for(const v of verses) {
    const hit=recentNastaleeq.get(v.verse_key);
    if(!hit || hit.expires<=now || v.words.some(w=>w.char_type_name!=='end' && !hit.tokens[w.position-1]))return null;
    out[v.verse_key]=hit.tokens;
  }
  return out;
}

const verifiedFaces = new Set<string>();
const fontLoads = new Map<string, ReturnType<typeof verifyBundledFont>>();
function ensurePageFont(fonts: FontFaceSet | null, family: keyof typeof packagedFaces, sample: string, px: number) {
  const active = fontLoads.get(family);
  if (active) return active;
  const job = (async () => {
    const normal = await verifyBundledFont(fonts, family, sample, px);
    if (normal.ok || !fonts || typeof FontFace === 'undefined') return normal;
    const [file, digest] = packagedFaces[family];
    try {
      const res = await fetch('/fonts/' + file + '.woff2', {cache:'reload'});
      if (!res.ok) return normal;
      const bytes = await res.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        x=>x.toString(16).padStart(2, '0')).join('');
      if (hash !== digest) return normal;
      const alias = 'IliLocal' + family;
      const loaded = await new FontFace(alias, bytes).load();
      fonts.add(loaded);
      const ready = await verifyBundledFont(fonts, alias, sample, px);
      if (ready.ok) document.documentElement.style.setProperty('--ili-face-' + family, alias);
      else fonts.delete(loaded);
      return ready;
    } catch { return normal; }
  })();
  fontLoads.set(family, job);
  void job.then(result => { if (result.ok) verifiedFaces.add(family); else fontLoads.delete(family); });
  return job;
}

function useMushafBundledFont(spec: MushafDesignSpec): {
  status: MushafFontStatus;
  retry: () => void;
} {
  const fontFamily = spec.script === 'indopak' ? 'IndoPakNastaleeq' : 'UthmanicHafs';
  const [attempt, setAttempt] = useState(0);
  const key = `${spec.script}:${fontFamily}:${attempt}`;
  const [entry, setEntry] = useState<{ key: string; status: MushafFontStatus }>({
    key,
    status: verifiedFaces.has(fontFamily) && verifiedFaces.has('surahnames')
      ? { state: 'ready', source: 'bundled' }
      : { state: 'loading', source: 'bundled' },
  });
  useEffect(() => {
    let cancelled = false;
    const fonts =
      typeof document !== 'undefined' ? (document.fonts as FontFaceSet) : null;
    void Promise.all([
      ensurePageFont(fonts, fontFamily, spec.script === 'indopak' ? 'بسم \u06DF\u0615\u06D9\uF500' : 'بسم', spec.fontSize),
      ensurePageFont(fonts, 'surahnames', 'surah001', 34),
    ]).then(([main, headings]) => {
      if (cancelled) return;
      const failed = !main.ok ? main : !headings.ok ? headings : null;
      setEntry({
        key,
        status: failed
          ? { state: 'failed', source: 'bundled', error: failed.error }
          : { state: 'ready', source: 'bundled' },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [key, fontFamily, spec.fontSize, attempt]);
  const status: MushafFontStatus =
    entry.key === key ? entry.status : { state: 'loading', source: 'bundled' };
  return { status, retry: () => setAttempt((a) => a + 1) };
}

/* v1.34 whole-ayah peek: tapping any masked word reveals its WHOLE
 * ayah (Mehran 2026-12-17 — v1.32's word-mask peek revealed only the
 * tapped word, replacing the pre-v1.32 tap-to-reveal-the-ayah
 * behaviour). v1.35 toggle: tapping the same ayah again hides it
 * back. The peek is logged only on reveal (the parent dedupes the
 * log by key); hiding never un-logs it. Lit (reveal-as-recite)
 * words and mistake words never toggle — long-press word play and
 * the mistake tooltip keep precedence. The revealed-ayah set is
 * module-shared so an ayah that continues onto the next mounted
 * page reveals there too. It clears when hide mode leaves
 * word-mask. Reveal-as-recite and every hide option are unchanged.
 * Line-blur gets the same toggle via a re-hidden-lines overlay:
 * the parent's revealed set only ever adds, so re-hiding is local
 * state here and the peek log is untouched. */
let peekedAyahsShared: ReadonlySet<string> = new Set();
const peekedAyahListeners = new Set<() => void>();
function subscribePeekedAyahs(fn: () => void): () => void {
  peekedAyahListeners.add(fn);
  return () => { peekedAyahListeners.delete(fn); };
}
function revealPeekedAyah(verseKey: string): void {
  if (peekedAyahsShared.has(verseKey)) return;
  peekedAyahsShared = new Set(peekedAyahsShared).add(verseKey);V150.expire(verseKey,hidePeekedAyah);
  peekedAyahListeners.forEach((fn) => fn());
}
function hidePeekedAyah(verseKey: string): void {
  if (!peekedAyahsShared.has(verseKey)) return;
  const next = new Set(peekedAyahsShared);
  next.delete(verseKey);
  peekedAyahsShared = next;
  peekedAyahListeners.forEach((fn) => fn());
}
/* v1.35 line-blur re-hide overlay, keyed `${page}:${line}`. */
let rehiddenLinesShared: ReadonlySet<string> = new Set();
const rehiddenLineListeners = new Set<() => void>();
function subscribeRehiddenLines(fn: () => void): () => void {
  rehiddenLineListeners.add(fn);
  return () => { rehiddenLineListeners.delete(fn); };
}
function setLineRehidden(key: string, rehidden: boolean): void {
  if (rehiddenLinesShared.has(key) === rehidden) return;
  const next = new Set(rehiddenLinesShared);
  if (rehidden) next.add(key); else next.delete(key);
  rehiddenLinesShared = next;
  rehiddenLineListeners.forEach((fn) => fn());
}
function clearRehiddenLines(): void {
  if (rehiddenLinesShared.size === 0) return;
  rehiddenLinesShared = new Set();
  rehiddenLineListeners.forEach((fn) => fn());
}
function clearPeekedAyahs(): void {
  if (peekedAyahsShared.size === 0) return;
  peekedAyahsShared = new Set();
  peekedAyahListeners.forEach((fn) => fn());
}

function MushafFixedPage(props: MushafFixedPageProps) {
  const {
    page,
    verses,
    spec,
    tajweed,
    tajweedOn = true,
    compactText = false,
    hideMode = 'none',
    revealedLines,
    onRevealLine,
    revealedCount = 0,
    maskPrefs,
    weakWordKeys,
    highlightedWords,
    mistakes,
    onMistakeWordClick,
    hideMarkers = false,
    frequentMistakes,
    mistakeMarkingOn = true,
    similarWords,
    activeWord = null,
    onLineTap,
    onWeakCount,
    onRosetteClick,
    onPlayFromVerse,
    onPlayWord,
    showAyahAnchors = false,
    ayahMenu = false,
    emptyState,
    onPageStatus,
  } = props;
  const frameRef = useRef<HTMLDivElement | null>(null);
  const peekedAyahs = useSyncExternalStore(
    subscribePeekedAyahs,
    () => peekedAyahsShared,
    () => peekedAyahsShared,
  );
  useEffect(() => { if (hideMode !== 'word-mask') clearPeekedAyahs(); }, [hideMode]);
  const rehiddenLines = useSyncExternalStore(
    subscribeRehiddenLines,
    () => rehiddenLinesShared,
    () => rehiddenLinesShared,
  );
  useEffect(() => { if (hideMode !== 'line-blur') clearRehiddenLines(); }, [hideMode]);
  const bundledFont = useMushafBundledFont(spec);
  const fontsReady = bundledFont.status.state === 'ready';
  /* v1.17 authentic rendering state. Glyph mode needs BOTH the
   * verified page font (durable cache / QF CDN) and the glyph codes
   * for THIS edition (Mushaf ID 1/19, 1-week cache) exactly matching
   * this page's words; until both are ready the page renders
   * UthmanicHafs fallback in the identical fixed layout and says so
   * with a status chip + retry. State is keyed by edition+page, so
   * an edition switch can never show the previous edition's font or
   * codes as active. Nastaleeq mode likewise reports its state. */
  const glyphEdition = glyphEditionFor(spec.edition);
  const [glyphAttempt, setGlyphAttempt] = useState(0);
  const glyphConfirmedRef = useRef(false);
  const glyphKey = glyphEdition ? `${glyphEdition}:${page}:${glyphAttempt}` : null;
  // Word-set signature (QA v1.18, p145): the glyph effect must
  // re-run when the verses IDENTITY changes, not only their count.
  // Depending on verses.length alone left a stale-verse closure:
  // when the first verses array had the same verse count as the
  // real page (7 on p145), the exact-match check ran against the
  // wrong verses, failed validation, and never retried — the
  // printed page stayed in fallback despite perfect data.
  const versesSignature = verses
    .map((v) => `${v.verse_key}:${v.words?.length ?? 0}`)
    .join('|');
  const [glyphEntry, setGlyphEntry] = useState<{
    key: string;
    status: MushafFontStatus;
    map: GlyphMap | null;
  } | null>(null);
  useEffect(() => {
    if (!glyphEdition || !glyphKey || verses.length === 0) return;
    let cancelled = false;
    const releaseActive = setActiveGlyphFont(glyphEdition, page);
    const confirmed = glyphConfirmedRef.current;
    glyphConfirmedRef.current = false;
    void (async () => {
      // P1 current page: page data and page font fetch IN
      // PARALLEL — neither blocks the other (v1.17 fetched data
      // first and never attempted the font when data failed).
      // Both obey the Download-over preference; cached copies
      // load with no network.
      const decision = decideDownload({
        pref: readDownloadOver(),
        status: await getNetworkStatus(),
        kind: 'page',
        userConfirmedMetered: confirmed,
      });
      if (cancelled) return;
      const glyphPromise: Promise<GlyphResult> = getGlyphMapDetailed(
        glyphEdition,
        page,
        { userConfirmedMetered: confirmed },
      );
      const fontPromise = ensurePageFontDetailed(glyphEdition, page, {
        sample: '\uFC41',
        allowNetworkDownload: decision.allowed,
        networkBlockReason: decision.reason,
        onState: (st) => {
          if (!cancelled && st.state !== 'ready') {
            setGlyphEntry((prev) =>
              prev && prev.key === glyphKey && prev.status.state === 'ready'
                ? prev
                : { key: glyphKey, status: st, map: null },
            );
          }
        },
      });
      const [glyphResult, fontStatus] = await Promise.all([
        glyphPromise,
        fontPromise,
      ]);
      if (cancelled) return;
      if (!glyphResult.ok) {
        const waiting =
          glyphResult.reason === 'metered' ||
          glyphResult.reason === 'unknown-connection' ||
          glyphResult.reason === 'data-saver';
        setGlyphEntry({
          key: glyphKey,
          status: {
            state: waiting ? 'waiting-wifi' : 'failed',
            reason: glyphResult.reason,
            error: glyphResult.error,
          },
          map: null,
        });
        return;
      }
      if (!glyphMapMatchesVerses(glyphResult.map, verses)) {
        setGlyphEntry({
          key: glyphKey,
          status: {
            state: 'failed',
            reason: 'validation',
            error: translate('mushaf.pageDataMismatch'),
          },
          map: null,
        });
        return;
      }
      setGlyphEntry({
        key: glyphKey,
        status: fontStatus,
        map: fontStatus.state === 'ready' ? glyphResult.map : null,
      });
      if (fontStatus.state === 'ready') {
        // P2: neighbour prefetch (font + page data), gated to
        // unmetered connections inside prefetchPageFonts.
        prefetchPageFonts(glyphEdition, page, (p) =>
          getGlyphMapDetailed(glyphEdition, p, { prefetch: true }),
        );
      }
    })();
    return () => {
      cancelled = true;
      releaseActive();
    };
    // verses identity changes on re-fetch; the word-set signature
    // is what matters and is re-checked by glyphMapMatchesVerses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glyphEdition, glyphKey, page, versesSignature, glyphAttempt]);
  // WAITING_FOR_WIFI auto-resume: when an unmetered connection
  // appears, retry the held page download without a tap.
  const glyphWaiting =
    glyphEntry && glyphEntry.key === glyphKey
      ? glyphEntry.status.state === 'waiting-wifi'
      : false;
  useEffect(() => {
    if (!glyphWaiting) return;
    return subscribeNetworkChanges((status) => {
      const d = decideDownload({
        pref: readDownloadOver(),
        status,
        kind: 'page',
      });
      if (d.allowed) setGlyphAttempt((a) => a + 1);
    });
  }, [glyphWaiting, glyphKey]);
  const glyphStatus: MushafFontStatus | null = !glyphEdition
    ? null
    : glyphEntry && glyphEntry.key === glyphKey
      ? glyphEntry.status
      : { state: 'downloading' };
  const glyphMap =
    glyphEntry && glyphEntry.key === glyphKey && glyphEntry.status.state === 'ready'
      ? glyphEntry.map
      : null;
  const [nastaleeqAttempt, setNastaleeqAttempt] = useState(0);
  const nastaleeqKey =
    spec.script === 'indopak' ? `${spec.edition}:${page}:${nastaleeqAttempt}` : null;
  const warmScript=useMemo(()=>nastaleeqKey && nastaleeqAttempt===0 ? recentScript(verses) : null,
    [nastaleeqKey,nastaleeqAttempt,verses]);
  const [nastaleeqEntry, setNastaleeqEntry] = useState<{
    key: string;
    map: NastaleeqMap;
    failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!nastaleeqKey || warmScript || verses.length === 0) return;
    let cancelled = false;
    void getNastaleeqForVerses(verses.map((v) => v.verse_key), nastaleeqAttempt > 0).then((map) => {
      if (cancelled) return;
      rememberNastaleeq(map);
      setNastaleeqEntry({
        key: nastaleeqKey,
        map,
        failed: verses.some((v) => !map[v.verse_key]),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [nastaleeqKey, verses, nastaleeqAttempt, warmScript]);
  const nastaleeq =
    warmScript ?? (nastaleeqEntry && nastaleeqEntry.key === nastaleeqKey ? nastaleeqEntry.map : null);
  const nastaleeqFailed = Boolean(
    !warmScript && nastaleeqEntry && nastaleeqEntry.key === nastaleeqKey && nastaleeqEntry.failed,
  );
  /* Glyph mode only on a verified font + exact word-set match — a
   * partial or foreign map would mix glyphs with fallback text. */
  const glyphReady = useMemo(
    () =>
      Boolean(glyphEdition) &&
      glyphStatus?.state === 'ready' &&
      glyphMapMatchesVerses(glyphMap, verses),
    [glyphEdition, glyphStatus?.state, glyphMap, verses],
  );
  const glyphFamily = glyphEdition ? qpcFontFamily(glyphEdition, page) : undefined;
  /* v1.18 status reporting: the shell renders this in an in-flow
   * strip OUTSIDE the page frame. Nothing status-like is drawn
   * inside the frame any more (bundled-font failure hides the
   * text via visibility and reports here — never a substitute
   * font, never an overlay). */
  const onPageStatusRef = useRef(onPageStatus);
  onPageStatusRef.current = onPageStatus;
  useEffect(() => {
    const report = onPageStatusRef.current;
    if (!report) return;
    const retry = () => {
      // Retry is an explicit tap to download this page now:
      // confirm it like "Download this page", or a known-metered
      // connection just bounces straight back to waiting-wifi
      // and Retry looks broken.
      glyphConfirmedRef.current = true;
      setGlyphAttempt((a) => a + 1);
      setNastaleeqAttempt((a) => a + 1);
      bundledFont.retry();
    };
    const download = () => {
      glyphConfirmedRef.current = true;
      setGlyphAttempt((a) => a + 1);
    };
    if (bundledFont.status.state === 'failed') {
      report({
        edition: spec.edition,
        page,
        state: 'failed',
        resource: 'bundled',
        error: bundledFont.status.error,
        reason: bundledFont.status.reason ?? 'config',
        retry,
        download,
      });
    } else if (glyphEdition && glyphStatus && glyphStatus.state !== 'ready') {
      report({
        edition: spec.edition,
        page,
        state:
          glyphStatus.state === 'waiting-wifi'
            ? 'waiting-wifi'
            : glyphStatus.state === 'failed'
              ? 'failed'
              : 'downloading',
        resource: 'page',
        error: glyphStatus.error,
        reason: glyphStatus.reason,
        retry,
        download,
      });
    } else if (spec.script === 'indopak' && nastaleeqFailed) {
      report({
        edition: spec.edition,
        page,
        state: 'failed',
        resource: 'nastaleeq',
        error: translate('mushaf.indopakUnavailable'),
        reason: 'network',
        retry,
        download,
      });
    } else {
      report(null);
    }
    // bundledFont.retry identity changes per render; state is the
    // signal that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    bundledFont.status.state,
    bundledFont.status.error,
    glyphEdition,
    glyphStatus?.state,
    glyphStatus?.error,
    glyphStatus?.reason,
    nastaleeqFailed,
    spec.edition,
    spec.script,
    page,
    onPageStatus,
  ]);
  const tapGuard = useTapGuard();
  const wordLongPress = useWordLongPress((verseKey, keys, position) => {
    onPlayWord?.(verseKey, page, keys, position);
  });

  const fontSize = compactText ? Math.round(spec.fontSize * 0.88) : spec.fontSize;
  const lineFontSize = glyphReady
    ? Math.round(spec.glyphFontSize * (compactText ? 0.88 : 1) * 10) / 10
    : fontSize;
  const fontClass = spec.script === 'indopak' ? 'font-mushaf-indopak' : 'font-mushaf-madani';
  const cleanWord = spec.script === 'indopak' ? cleanMushafIndopak : cleanMushafUthmani;
  const frameHeight = mushafFrameHeight(spec);
  const layout = useMemo(
    () => buildFixedSlots(page, verses, spec.linesPerPage),
    [page, verses, spec],
  );
  const slots = useMemo(() => renderedSlots(layout), [layout]);
  const shortLines = useMemo(() => shortLineCandidates(layout), [layout]);
  // Special pages: centre the content block in the fixed frame.
  const centreOffset = layout.special && spec.script !== 'indopak'
    ? Math.max(0, (frameHeight - spec.paddingY * 2 - slots.length * spec.slotHeight) / 2)
    : 0;

  // Printed justification (v1.19): measured word-spacing + bounded
  // whole-line scale to the design column; genuinely short lines
  // centre. Text-preserving — no tatweel, no letter-spacing — and
  // measured at design width, so zoom/resize cannot change a line.
  // Apply measurements before the first visible paint. A delayed
  // correction lets users see each new page change width mid-scroll.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || !fontsReady) return;
    fillMushafFrame(frame);
  }, [page, verses, spec.edition, fontSize, lineFontSize, fontsReady, hideMode, revealedCount, tajweedOn, glyphReady, nastaleeq]);

  // Group raw words by printed line, in verse order.
  const rawLines = useMemo(() => {
    const map = new Map<
      number,
      {
        text: string;
        keyText: string;
        isEnd: boolean;
        verseKey: string;
        position: number;
        tokenSeed?: number;
      }[]
    >();
    for (const v of verses) {
      for (const w of v.words ?? []) {
        const arr = map.get(w.line_number) ?? [];
        arr.push({
          text: spec.script === 'indopak' ? (w.text_indopak ?? w.text_uthmani ?? '') : (w.text_uthmani ?? ''),
          keyText: w.text_uthmani ?? '',
          isEnd: w.char_type_name === 'end',
          verseKey: v.verse_key,
          position: w.position,
          // Canonical identity (v1.17): exact TOKEN index of this
          // raw word in the full ayah, so a continuation ayah keeps
          // its keys across the page split even after pause marks.
          tokenSeed:
            w.char_type_name === 'end' || w.position <= 1 || w !== v.words[0]
              ? undefined
              : (v.readerFirstToken ?? tokenIndexForRawPosition(v.text_uthmani, w.position) ?? undefined),
        });
        map.set(w.line_number, arr);
      }
    }
    return map;
  }, [verses, spec.script]);
  const ayahTextByKey = useMemo(
    () =>
      new Map(
        verses.map((v) => [
          v.verse_key,
          v.words
            .filter((w) => w.char_type_name !== 'end')
            .map((w) => w.text_indopak ?? w.text_uthmani ?? '')
            .join(' '),
        ]),
      ),
    [verses],
  );

  // Text and token ranks are invariant while highlighting, masking,
  // following the Qari or zooming. Build each printed line only once.
  const fixedLines = useMemo(() => {
    const engineCursors = new Map<string,number>();
    const rawCursors = new Map<string,number>();
    const lines = new Map<number,ReaderDisplayEntry[]>();
    for (const [line,words] of rawLines) {
      lines.set(line,displayEntriesForLine(words,engineCursors,cleanWord,rawCursors));
    }
    return lines;
  },[rawLines,cleanWord]);
  let globalWordIdx = 0;
  let weakOnPage = 0;

  const isFrequent = (verseKey: string, text: string): boolean => {
    if (!mistakeMarkingOn || !frequentMistakes || frequentMistakes.size === 0) return false;
    const norm = normalizeArabic(text);
    return norm !== '' && frequentMistakes.has(`${verseKey}:${norm}`);
  };
  const isSimilar = (verseKey: string, text: string): boolean => {
    if (!similarWords || similarWords.size === 0) return false;
    const norm = normalizeArabic(text);
    return norm !== '' && (similarWords.get(verseKey)?.has(norm) ?? false);
  };

  useEffect(() => {
    if (onWeakCount) onWeakCount(weakOnPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, verses, spec, frequentMistakes, mistakeMarkingOn, onWeakCount]);

  if (verses.length === 0) {
    return (
      <div
        data-fixed-page={page}
        data-design-width={spec.designWidth}
        style={{ width: spec.designWidth, height: frameHeight }}
        className="relative flex items-center justify-center bg-white"
      >
        {emptyState}
      </div>
    );
  }

  const renderTextLine = (slot: Extract<MushafSlot, { kind: 'text' }>) => {
    const lineNo = slot.line;
    const display = fixedLines.get(lineNo) ?? [];
    const lineKey = `${page}:${lineNo}`;
    const hiddenLine = hideMode === 'line-blur'
      && (!revealedLines?.has(lineNo) || rehiddenLines.has(lineKey));
    // Revealed line-blur line: a tap hides it back (v1.35 toggle).
    const lineToggleBack = hideMode === 'line-blur' && !hiddenLine;
    const peekInfo: PeekInfo | undefined = (() => {
      const first = display.find((w) => !w.isEnd);
      if (!first) return undefined;
      const [sidStr, ayahStr] = first.verseKey.split(':');
      return {
        surah: Number(sidStr),
        ayah: Number(ayahStr),
        display: display.filter((w) => !w.isEnd).slice(0, 3).map((w) => w.text).join(' '),
      };
    })();

    const lineContent: React.ReactNode[] = [];
    let i = 0;
    while (i < display.length) {
      const verseKey = display[i].verseKey;
      const [sidStr, ayahStr] = verseKey.split(':');
      const sid = Number(sidStr);
      const ayahNum = Number(ayahStr);
      const group: ReaderDisplayEntry[] = [];
      while (i < display.length && display[i].verseKey === verseKey) {
        group.push(display[i]);
        i++;
      }
      const tj = tajweed?.[sid]?.ayahs[ayahNum];
      const wordTexts = group.filter((g) => !g.isEnd).map((g) => g.text);
      const offsets = tj && tajweedOn ? alignWords(wordTexts, tj) : wordTexts.map(() => -1);
      let wi = 0;
      for (const g of group) {
        if (g.isEnd) {
          // hideMarkers: visibility, never removal — the marker's
          // width stays in the line so nothing moves. Authentic
          // modes draw the printed ayah circle itself: the QPC end
          // glyph, or the Nastaleeq PUA marker; fallback is the SVG
          // rosette. All keep the same tap target.
          const nastTokens = nastaleeq?.[g.verseKey];
          const nastMarker =
            spec.script === 'indopak' && nastTokens
              ? splitEndMarker(nastTokens[nastTokens.length - 1] ?? '').marker
              : '';
          const markerNode = glyphReady ? (
            <span data-ayah-marker aria-label={translate('reader.ayahN').replace('{n}', String(ayahNum))}>
              {glyphMap?.[`${g.verseKey}:${g.position}`]}
            </span>
          ) : nastMarker ? (
            <span data-ayah-marker aria-label={translate('reader.ayahN').replace('{n}', String(ayahNum))}>
              {nastMarker}
            </span>
          ) : (
            <ReaderRosette ayah={ayahNum} muted={hideMode === 'word-rules'} />
          );
          lineContent.push(
            <span
              key={`${g.verseKey}-end`}
              style={hideMarkers ? { visibility: 'hidden' } : undefined}
              aria-hidden={hideMarkers || undefined}
            >
              {onRosetteClick && !hideMarkers ? (
                <button
                  type="button"
                  aria-label={translate('reader.tafsirFor').replace('{key}', g.verseKey)}
                  onPointerDown={tapGuard.down}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!wordTapsSuppressed() && tapGuard.ok(e)) onRosetteClick(g.verseKey);
                  }}
                  className="hit-48 m-0 inline-flex items-center justify-center border-0 bg-transparent p-0 align-middle"
                >
                  {markerNode}
                </button>
              ) : (
                markerNode
              )}
            </span>,
          );
          // Printed spacing after the ayah marker: the next ayah's
          // first word must not touch the rosette/glyph marker
          // (the space before the marker comes from the last word).
          // At line end the trailing space collapses, as printed.
          lineContent.push(' ');
          if (ayahMenu) {
            lineContent.push(
              <AyahActionsMenu
                key={`${g.verseKey}-actions`}
                verseKey={g.verseKey}
                page={page}
                surahId={sid}
                ayahNum={ayahNum}
                indopakText={ayahTextByKey.get(g.verseKey) ?? ''}
                mistakes={mistakes}
                onPlayFromVerse={onPlayFromVerse}
                onRosetteClick={onRosetteClick}
                onMistakeWordClick={onMistakeWordClick}
                srOnlyTrigger
              />,
            );
          }
          continue;
        }
        const off = offsets[wi];
        wi++;
        const myGlobalIdx = globalWordIdx++;
        const frequent = isFrequent(g.verseKey, g.text);
        if (frequent) weakOnPage++;
        const similar = isSimilar(g.verseKey, g.text);
        const highlighted = g.keys.some((k) => highlightedWords?.has(k));
        const mistake = mistakes ? mistakeForKeys(g.keys, mistakes) : undefined;
        const active =
          activeWord !== null &&
          hideMode !== 'word-rules' &&
          g.verseKey === activeWord.verseKey &&
          g.verseWordIdx === activeWord.wordIndex;
        const wordId = g.keys[0] ? `word-${g.keys[0].replace(/:/g, '-')}` : undefined;
        const wordAria = glyphReady ? { 'aria-label': g.text } : {};
        const wordClass = `reader-word${highlighted ? ' highlight-green' : mistake ? (mistake.type === 'tracking' ? ' highlight-blue' : mistake.type === 'uncertain' || mistake.type === 'provisional' ? ' highlight-amber' : ' highlight-red') : ''}${mistake ? ' mistake-word' : ''}${frequent && !mistake && !hiddenLine ? ' live-word-wrong' : ''}${similar && !mistake && !hiddenLine ? ' rounded bg-[#FFB800]/40' : ''}`;
        const wordTap =
          mistake && !hiddenLine && hideMode !== 'word-rules'
            ? {
                onClick: (e: React.MouseEvent) => {
                  e.stopPropagation();
                  if (consumeWordLongPress() || wordTapsSuppressed()) return;
                  if (tapGuard.ok(e)) {
                    onMistakeWordClick?.(mistake, (e.currentTarget as HTMLElement).getBoundingClientRect());
                  }
                },
              }
            : {};
        const playTap =
          !mistake && !hiddenLine && hideMode !== 'word-rules' && onPlayFromVerse
          && !(lineToggleBack && !highlighted)
            ? {
                onClick: (e: React.MouseEvent) => {
                  e.stopPropagation();
                  if (consumeWordLongPress() || wordTapsSuppressed()) return;
                  if (tapGuard.ok(e)) onPlayFromVerse(g.verseKey, page, { position: g.position, keys: g.keys });
                },
              }
            : {};
        const lpBind =
          !hiddenLine && hideMode !== 'word-rules' && onPlayWord
            ? wordLongPress.bind(g.verseKey, g.keys, g.position)
            : null;
        const wordPointer = {
          onPointerDown: (e: React.PointerEvent) => {
            tapGuard.down(e);
            lpBind?.onPointerDown(e);
          },
          onPointerMove: lpBind?.onPointerMove,
          onPointerUp: lpBind?.onPointerUp,
          onPointerCancel: lpBind?.onPointerCancel,
          onPointerLeave: lpBind?.onPointerLeave,
          onContextMenu: lpBind?.onContextMenu,
        };
        // Word content: segmented tajweed runs (home), heuristic
        // class (secondary), or plain. All width-neutral spans.
        let content: React.ReactNode;
        const nastTokens = nastaleeq?.[g.verseKey];
        const nastToken =
          spec.script === 'indopak' && nastTokens && g.position >= 1
            ? nastTokens[g.position - 1]
            : undefined;
        if (glyphReady) {
          // Authentic QPC glyph(s) for this word; V4 colour is in
          // the font, V2 is the plain print. Tajweed colouring does
          // not apply over glyph rendering.
          content = glyphMap?.[`${g.verseKey}:${g.position}`] ?? g.text;
        } else if (nastToken !== undefined) {
          // v1.21: only the verse's LAST token carries the ayah-end
          // marker; every other token displays in full (in-word PUA
          // glyphs are real font glyphs — truncating them deleted
          // letters from 882 Indo-Pak words, e.g. 18:5:7).
          const nastWord =
            nastTokens && g.position === nastTokens.length
              ? splitEndMarker(nastToken).word
              : nastToken;
          const waqf = splitTrailingWaqf(nastWord);
          content = waqf.marks ? (
            <>
              {waqf.base}
              {renderWaqfMarks(waqf.marks)}
            </>
          ) : (
            nastWord
          );
        } else if (tajweedOn && tj && off >= 0) {
          content = colorizeWord(g.text, tj.plain, tj.segments, off).map((r, ri) => (
            <span key={ri} style={{ color: r.color }}>
              {r.text}
            </span>
          ));
        } else if (tajweedOn && !tajweed && tajweedClass(g.text)) {
          content = <span className={tajweedClass(g.text)}>{g.text}</span>;
        } else {
          content = g.text;
        }
        const wordStyle: React.CSSProperties = {
          ...(tajweedOn || glyphReady ? null : { color: TAJWEED_BLACK }),
          ...(active ? { background: '#D9FBE8', borderRadius: '0.2em' } : null),
        };
        const wordMasked =
          hideMode === 'word-mask' && !!maskPrefs &&
          !peekedAyahs.has(g.verseKey) &&
          isMasked(maskPrefs as StudioPrefs, { verseKey: g.verseKey, position: g.position },
            { hidden: true, lit: highlighted, weak: frequent, weakKeys: weakWordKeys });
        // v1.35: this ayah was peeked open — tapping it again hides
        // it back, unless the word is lit (reveal-as-recite) or a
        // mistake word (tooltip precedence).
        const peekedAyahWord = hideMode === 'word-mask' && peekedAyahs.has(g.verseKey);
        const peekToggleBack = peekedAyahWord && !highlighted && !mistake;
        if ((hideMode === 'word-rules' && myGlobalIdx >= revealedCount) || wordMasked) {
          // Memorise mode: the word's exact space is preserved (text
          // visibility:hidden) with a grey — or red, when weak — rule
          // over it. Revealing never moves anything on the line.
          lineContent.push(
            <span
              key={`${g.verseKey}-${wi}`}
              id={wordId}
              className={wordClass}
              style={{ ...wordStyle, position: 'relative', cursor: wordMasked ? 'pointer' : undefined }}
              data-ili-mask={wordMasked ? (maskPrefs?.hide === 'letter' ? firstLetter(g.text) : '') : undefined}
              {...wordAria}
              {...(wordMasked ? {
                role: 'button' as const,
                tabIndex: 0,
                'aria-pressed': false,
                'aria-label': translate('reader.hideToggleAria').replace('{key}', g.verseKey),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  revealPeekedAyah(g.verseKey);
                  onRevealLine?.(lineNo, { surah: sid, ayah: ayahNum, display: wordTexts.slice(0, 3).join(' ') });
                },
              } : {})}
              {...wordPointer}
              onClick={wordMasked ? (e: React.MouseEvent) => { e.stopPropagation(); if (consumeWordLongPress() || wordTapsSuppressed()) return; if (tapGuard.ok(e)) { revealPeekedAyah(g.verseKey); onRevealLine?.(lineNo, { surah: sid, ayah: ayahNum, display: wordTexts.slice(0, 3).join(' ') }); } } : undefined}
            >
              <span style={{ visibility: 'hidden' }}>{content}</span>
              {wordMasked && maskPrefs?.hide === 'letter' && (
                <span aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#357a60', fontSize: '0.85em' }}>{firstLetter(g.text)}</span>
              )}
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: '0.08em',
                  right: '0.08em',
                  top: '50%',
                  height: frequent ? '0.2em' : '0.14em',
                  marginTop: frequent ? '-0.1em' : '-0.07em',
                  borderRadius: 9999,
                  background: frequent ? '#DC2626' : '#d1d5db',
                }}
              />
            </span>,
          );
        } else {
          lineContent.push(
            <span
              key={`${g.verseKey}-${wi}`}
              id={wordId}
              data-ili-state={mistake ? mistake.type : highlighted ? 'correct' : undefined}
              className={wordClass}
              style={peekToggleBack ? { ...wordStyle, cursor: 'pointer' } : wordStyle}
              {...wordAria}
              {...(peekedAyahWord ? { 'aria-pressed': true } : {})}
              {...(peekToggleBack ? {
                role: 'button' as const,
                tabIndex: 0,
                'aria-label': translate('reader.hideToggleAria').replace('{key}', g.verseKey),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  hidePeekedAyah(g.verseKey);
                },
              } : {})}
              {...wordTap}
              {...(peekToggleBack ? {
                onClick: (e: React.MouseEvent) => {
                  e.stopPropagation();
                  if (consumeWordLongPress() || wordTapsSuppressed()) return;
                  if (tapGuard.ok(e)) hidePeekedAyah(g.verseKey);
                },
              } : playTap)}
              {...wordPointer}
            >
              {content}
            </span>,
          );
        }
        lineContent.push(' ');
      }
    }

    return (
      <p
        key={`l-${lineNo}`}
        dir="rtl"
        lang="ar"
        translate="no"
        data-fixed-line={lineNo}
        data-page={page}
        data-short-line={shortLines.has(lineNo) ? '1' : undefined}
        data-glyph-line={glyphReady ? '1' : undefined}
        data-base-font-size={lineFontSize}
        {...(hideMode === 'line-blur' ? { 'aria-pressed': !hiddenLine, 'data-hide-toggle': 'line' } : {})}
        className={`${fontClass} mushaf-line mushaf-fixed-line text-[#111827]${onLineTap ? ' cursor-pointer' : ''}`}
        style={{
          height: spec.slotHeight,
          lineHeight: `${spec.slotHeight}px`,
          fontSize: lineFontSize,
          ...(glyphReady && glyphFamily
            ? {
                fontFamily: `'${glyphFamily}'`,
                // V4 colour lives in the font (COLR/CPAL): never
                // recolour it, in light or dark theme. The page
                // itself is the printed white page in both.
                fontPalette: 'normal',
                colorScheme: 'light',
              }
            : null),
          margin: 0,
          whiteSpace: 'nowrap',
          flexWrap: 'nowrap',
          overflow: 'visible',
          overflowWrap: 'normal',
          wordBreak: 'normal',
          ...(hiddenLine
            ? { filter: 'blur(7px)', cursor: 'pointer', userSelect: 'none' as const }
            : null),
        }}
        onPointerDown={hiddenLine || lineToggleBack || onLineTap ? tapGuard.down : undefined}
        onClick={
          hiddenLine
            ? (e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                if (consumeWordLongPress() || wordTapsSuppressed()) return;
                if (tapGuard.ok(e)) {
                  setLineRehidden(lineKey, false);
                  onRevealLine?.(lineNo, peekInfo);
                }
              }
            : lineToggleBack
              ? (e) => {
                  const t = e.target as HTMLElement;
                  // Mistake tooltip, lit words and buttons keep precedence.
                  if (t.closest('button') || t.closest('.mistake-word') || t.closest('.highlight-green')) return;
                  if (consumeWordLongPress() || wordTapsSuppressed()) return;
                  if (tapGuard.ok(e)) setLineRehidden(lineKey, true);
                }
            : onLineTap
              ? (e) => {
                  // v1.17: a pan/pinch/long-press must never trigger
                  // line playback — same guards as word taps. The
                  // line click previously had neither tap guard nor
                  // long-press consumption, so a zoomed pan ending
                  // on the line could start audio.
                  if (consumeWordLongPress() || wordTapsSuppressed()) return;
                  if (!tapGuard.ok(e)) return;
                  const byKey = new Map<string, string[]>();
                  for (const w of display) {
                    if (w.isEnd) continue;
                    const arr = byKey.get(w.verseKey) ?? [];
                    arr.push(w.text);
                    byKey.set(w.verseKey, arr);
                  }
                  const vs = [...byKey].map(([verseKey, parts]) => ({
                    key: verseKey,
                    arabic: parts.join(' '),
                  }));
                  if (vs.length > 0) {
                    onLineTap({ line: lineNo, verses: vs, firstWord: firstRecitableWord(display) });
                  }
                }
              : undefined
        }
      >
        {lineContent}
      </p>
    );
  };

  const renderHeading = (slot: Extract<MushafSlot, { kind: 'heading' }>) => {
    const surah = getSurahById(slot.surah);
    const name = surah ? `سُورَةُ ${surah.arabic}` : '';
    const bismillahKey = `${page}:${slot.line}`;
    const bismillahHidden =
      slot.withBismillah && hideMode === 'line-blur'
      && (!revealedLines?.has(slot.line) || rehiddenLines.has(bismillahKey));
    const bismillahToggleBack = !!slot.withBismillah && hideMode === 'line-blur' && !bismillahHidden;
    return (
      <div
        key={`h-${slot.surah}-${slot.line}`}
        data-fixed-slot="heading"
        data-surah={slot.surah}
        style={{
          height: spec.slotHeight,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          justifyContent: 'center',
        }}
      >
        <div style={{ height: slot.withBismillah ? spec.slotHeight * 0.54 : spec.slotHeight * 0.84 }}>
          <ReaderSurahHeader name={name} surahId={slot.surah} fillHeight />
        </div>
        {slot.withBismillah && (
          <p
            dir="rtl"
            lang="ar"
            translate="no"
            className={`${fontClass} text-center text-[#111827]`}
            style={{
              height: spec.slotHeight * 0.46,
              lineHeight: `${spec.slotHeight * 0.46}px`,
              // Shared heading+Bismillah slot: 0.78x measured 42px
              // of Bismillah ink in the 35px Madani sub-slot,
              // overlapping the band above and text below; 0.68x
              // fits the sub-slot (36px ink) as the print's
              // compressed shared line does.
              fontSize: Math.round(fontSize * 0.68),
              margin: 0,
              whiteSpace: 'nowrap',
              ...(bismillahHidden
                ? { filter: 'blur(7px)', cursor: 'pointer', userSelect: 'none' as const }
                : bismillahToggleBack ? { cursor: 'pointer' } : null),
            }}
            {...(hideMode === 'line-blur' && slot.withBismillah ? { 'aria-pressed': !bismillahHidden, 'data-hide-toggle': 'line' } : {})}
            onPointerDown={bismillahHidden || bismillahToggleBack ? tapGuard.down : undefined}
            onClick={
              bismillahHidden
                ? (e) => {
                    if (tapGuard.ok(e)) { setLineRehidden(bismillahKey, false); onRevealLine?.(slot.line); }
                  }
                : bismillahToggleBack
                  ? (e) => {
                      if (tapGuard.ok(e)) setLineRehidden(bismillahKey, true);
                    }
                  : undefined
            }
          >
            {BISMILLAH}
          </p>
        )}
      </div>
    );
  };

  const renderBismillah = (slot: Extract<MushafSlot, { kind: 'bismillah' }>) => {
    const bKey = `${page}:${slot.line}`;
    const hidden = hideMode === 'line-blur'
      && (!revealedLines?.has(slot.line) || rehiddenLines.has(bKey));
    const toggleBack = hideMode === 'line-blur' && !hidden;
    return (
      <p
        key={`b-${slot.surah}-${slot.line}`}
        dir="rtl"
        lang="ar"
        translate="no"
        data-fixed-slot="bismillah"
        data-surah={slot.surah}
        className={`${fontClass} text-center text-[#111827]`}
        style={{
          height: spec.slotHeight,
          lineHeight: `${spec.slotHeight}px`,
          // Bismillah decoration is Unicode text: it must NEVER use
          // the QPC page font (cmap is code_v2 glyphs only — v1.16
          // set it here, which tofu/fallback-rendered). UthmanicHafs
          // via fontClass, centred as printed.
          fontSize: fontSize,
          margin: 0,
          whiteSpace: 'nowrap',
          ...(hidden ? { filter: 'blur(7px)', cursor: 'pointer', userSelect: 'none' as const } : toggleBack ? { cursor: 'pointer' } : null),
        }}
        {...(hideMode === 'line-blur' ? { 'aria-pressed': !hidden, 'data-hide-toggle': 'line' } : {})}
        onPointerDown={hidden || toggleBack ? tapGuard.down : undefined}
        onClick={
          hidden
            ? (e) => {
                if (tapGuard.ok(e)) { setLineRehidden(bKey, false); onRevealLine?.(slot.line); }
              }
            : toggleBack
              ? (e) => {
                  if (tapGuard.ok(e)) setLineRehidden(bKey, true);
                }
              : undefined
        }
      >
        {BISMILLAH}
      </p>
    );
  };

  // Ayah anchors (home reader): one per ayah on this page, spanning
  // the slots its words occupy (heading slot included for a surah
  // start, so a restore shows the heading). Pointer-transparent;
  // they exist only for position tracking.
  const anchors: React.ReactNode[] = [];
  if (showAyahAnchors) {
    const slotIndexByLine = new Map<number, number>();
    slots.forEach((s, idx) => {
      if (s.kind === 'text') slotIndexByLine.set(s.line, idx);
    });
    for (const v of verses) {
      const lines = (v.words ?? []).filter((w) => w.char_type_name !== 'end').map((w) => w.line_number);
      if (lines.length === 0) continue;
      let firstIdx = Math.min(...lines.map((l) => slotIndexByLine.get(l) ?? 0));
      const lastIdx = Math.max(...lines.map((l) => slotIndexByLine.get(l) ?? 0));
      const [sidStr, ayahStr] = v.verse_key.split(':');
      if (ayahStr === '1') {
        const hIdx = slots.findIndex((s) => s.kind === 'heading' && s.surah === Number(sidStr));
        if (hIdx >= 0) firstIdx = Math.min(firstIdx, hIdx);
      }
      anchors.push(
        <div
          key={`a-${v.verse_key}`}
          data-text-ayah
          data-surah={Number(sidStr)}
          data-page={page}
          data-juz={v.juz_number}
          data-hizb={v.hizb_number ?? 1}
          data-verse-key={v.verse_key}
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: spec.paddingY + centreOffset + firstIdx * spec.slotHeight,
            height: (lastIdx - firstIdx + 1) * spec.slotHeight,
            pointerEvents: 'none',
          }}
        />,
      );
    }
  }

  return (
    <div
      ref={frameRef}
      data-fixed-page={page}
      data-mushaf-lines={layout.textLines.length}
      data-lines-per-page={spec.linesPerPage}
      data-design-width={spec.designWidth}
      data-edition={spec.edition}
      data-glyph-mode={glyphReady ? spec.edition : undefined}
      data-font-state={bundledFont.status.state}
      data-glyph-font-state={glyphStatus?.state}
      data-nastaleeq-state={
        spec.script === 'indopak'
          ? nastaleeqFailed
            ? 'failed'
            : nastaleeq
              ? 'ready'
              : 'loading'
          : undefined
      }
      data-nastaleeq={spec.script === 'indopak' && nastaleeq ? '1' : undefined}
      className="relative bg-white"
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="none"
      style={{
        width: spec.designWidth,
        height: frameHeight,
        padding: `${spec.paddingY}px ${spec.paddingX}px`,
        boxSizing: 'border-box',
      }}
    >
      {bundledFont.status.state === 'failed' && (
        <div
          role="alert"
          className="absolute inset-x-0 top-0 z-10 flex items-center justify-center gap-4 bg-[#FFF8E1]/95 px-4 py-3 text-center text-base text-[#17392d]"
        >
          <span>{translate('strip.mushafFont')}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              bundledFont.retry();
            }}
            className="rounded-full bg-[#12563c] px-6 py-2 text-white"
          >
            {translate('common.retry')}
          </button>
        </div>
      )}
      {(!fontsReady || (spec.script === 'indopak' && !nastaleeq && !nastaleeqFailed)) && bundledFont.status.state !== 'failed' && (
        <div
          aria-hidden="true"
          data-font-skeleton
          className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-white"
        >
          {[0.82, 0.9, 0.86, 0.9, 0.78].map((w, i) => (
            <div
              key={i}
              className="animate-pulse rounded bg-[#EFEFEF]"
              style={{ width: `${w * 100}%`, height: spec.slotHeight * 0.42 }}
            />
          ))}
        </div>
      )}
      <div
        style={{
          visibility: (fontsReady && !(spec.script === 'indopak' && !nastaleeq && !nastaleeqFailed)) || bundledFont.status.state === 'failed' ? 'visible' : 'hidden',
          paddingTop: centreOffset,
        }}
      >
        {slots.map((slot) =>
          slot.kind === 'text' ? (
            renderTextLine(slot)
          ) : slot.kind === 'heading' ? (
            renderHeading(slot)
          ) : slot.kind === 'bismillah' ? (
            renderBismillah(slot)
          ) : (
            <div
              key={`e-${slot.line}`}
              data-fixed-slot="empty"
              aria-hidden="true"
              style={{ height: spec.slotHeight }}
            />
          ),
        )}
      </div>
      {anchors}
    </div>
  );
}

export default memo(MushafFixedPage);

/**
 * Scale a fixed page to its container width (previews): measures the
 * container, applies CSS zoom = containerWidth / designWidth, and
 * reserves the exact scaled height. The page inside is laid out at
 * design width exactly as in the readers — a preview is the real
 * page, smaller, never an unscaled frame wrapping at phone width.
 */
export function ScaledFixedPage({
  spec,
  children,
}: {
  spec: MushafDesignSpec;
  children: React.ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => setWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = width > 0 ? width / spec.designWidth : 0;
  return (
    <div
      ref={wrapRef}
      data-scaled-fixed-page
      style={{
        width: '100%',
        // v1.35: reserve the exact scaled height from the edition
        // spec's aspect ratio BEFORE the first measure, so the
        // preview never collapses to 0 and then jumps open (a
        // layout shift for everything below it). Once measured the
        // explicit height is the same value.
        aspectRatio: `${spec.designWidth} / ${mushafFrameHeight(spec)}`,
        height: scale > 0 ? Math.ceil(mushafFrameHeight(spec) * scale) : undefined,
        overflow: 'hidden',
      }}
    >
      {scale > 0 && (
        <div style={{ width: spec.designWidth, zoom: String(scale) } as React.CSSProperties}>
          {children}
        </div>
      )}
    </div>
  );
}
