// app/hifz/components/ReaderAltViews.tsx — the reader's alternate
// layouts (Phase 1, Mushaf Layout modal):
//   ReaderContinuousText — the Quran as flowing, resizable plain text,
//     surah after surah with no pagination (2026-11-25 refinement pass).
//   ReaderTranslationMode — each ayah with its Dr. Mustafa Khattab
//   (The Clear Quran) translation, fetched per surah from the
//   /api/quran/khattab route (the open quran-api dataset — neither
//   Quran.com v4 nor AlQuran Cloud serves Khattab; verified 2026-11-24).
//   Since 2026-11-26 (Part 2) it scrolls as one continuous vertical
//   flow over the loaded page range, like ReaderContinuousText —
//   no swipe track, no per-page columns.
// Transliteration is NOT shown: the mode's content is translation, per
// the brief (a transliteration line would need per-word data).
//
// Both views support Hide Verses: the Arabic is blurred until tapped
// (tap-to-peek). In translation mode only the Arabic blurs — the
// English stays visible as the prompt.

'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getSurahById } from '../surahs';
import { API, BISMILLAH, KHATTAB_TRANSLATION_ID, cleanTranslationText, translationLangDir, translationLangTag, translationName, type QuranScript } from '../../quran/lib';
import { type MushafVerse } from '../lib/fetch';
import { type ReaderPageData } from '../lib/reader-page';
import { verseDisplayWords } from '../lib/reader-words';
import {
  mistakeForKeys,
  type PeekInfo,
  type ReaderMistake,
} from '../lib/reader-mistakes';
import {
  alignWords,
  colorizeWord,
  TAJWEED_BLACK,
  type ParsedTajweedAyah,
  type TajweedSurah,
} from '../lib/tajweed';
import ReaderSurahHeader from './ReaderSurahHeader';
import { ReaderRosette } from './ReaderPage';
/* v1.7 (item 14/G11): one focusable "Ayah options" control per ayah —
   the accessible equivalent of the word tap / long-press. */
import AyahActionsMenu from './AyahActionsMenu';
import { useT } from '../lib/i18n';
import { fetchPageTranslation } from '../lib/page-translation';

/* v1.35 hide toggle: the parent's revealed set only ever adds (and
 * logs the peek, deduped by key). Re-hiding is a local overlay here:
 * tap a hidden ayah to reveal it (peek logged), tap the same ayah
 * again to hide it back (never un-logged). Module-shared so the
 * continuous, translation and Bismillah sites agree; clears when
 * Hide Verses turns off. Lit words, mistake words (tooltip),
 * buttons and long-press word play keep precedence over the toggle. */
let rehiddenVersesShared: ReadonlySet<string> = new Set();
const rehiddenVerseListeners = new Set<() => void>();
function subscribeRehiddenVerses(fn: () => void): () => void {
  rehiddenVerseListeners.add(fn);
  return () => { rehiddenVerseListeners.delete(fn); };
}
function setVerseRehidden(key: string, rehidden: boolean): void {
  if (rehiddenVersesShared.has(key) === rehidden) return;
  const next = new Set(rehiddenVersesShared);
  if (rehidden) next.add(key); else next.delete(key);
  rehiddenVersesShared = next;
  rehiddenVerseListeners.forEach((fn) => fn());
}
function useRehiddenVerses(hideVerses: boolean | undefined): ReadonlySet<string> {
  const rehidden = useSyncExternalStore(
    subscribeRehiddenVerses,
    () => rehiddenVersesShared,
    () => rehiddenVersesShared,
  );
  useEffect(() => {
    if (hideVerses === false && rehiddenVersesShared.size > 0) {
      rehiddenVersesShared = new Set();
      rehiddenVerseListeners.forEach((fn) => fn());
    }
  }, [hideVerses]);
  return rehidden;
}
/** Effective hidden state for one ayah/Bismillah key. */
function verseHidden(
  hideVerses: boolean | undefined,
  revealed: ReadonlySet<string> | undefined,
  rehidden: ReadonlySet<string>,
  key: string,
): boolean {
  return !!hideVerses && (!(revealed?.has(key) ?? false) || rehidden.has(key));
}

const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';

/** Font class for the display script: Indo-Pak renders in
 *  Scheherazade New, Madani (Uthmani) in Amiri — the same pairing
 *  the Book reader (MushafPageFrame) uses. */
function scriptFontClass(script: QuranScript): string {
  return script === 'indopak' ? 'font-quran' : 'font-quran-madani';
}

/**
 * One ayah rendered as individually identified word spans (Phase 3):
 * every word gets `id="word-surah-ayah-index"` and lights up green
 * while any of its engine keys is in highlightedWords. The spaces
 * between words are plain text nodes, so flowing justification is
 * unchanged. A word that covers two engine tokens (base word + an
 * attached pause mark) highlights when either is spoken.
 */
function AyahWords({
  verse,
  page,
  highlightedWords,
  mistakes,
  onMistakeWordClick,
  clickable,
  script = 'uthmani',
  tajweed,
  tajweedOn = true,
  onPlayWord,
}: {
  verse: MushafVerse;
  /** The mushaf page this ayah sits on — the word-play queue is
   *  fetched for that page, in the edition being read. */
  page: number;
  highlightedWords?: ReadonlySet<string>;
  /** Words the checker flagged this take (Phase 5): engine key →
   *  mistake. Those words light up red and are tappable. */
  mistakes?: ReadonlyMap<string, ReaderMistake>;
  onMistakeWordClick?: (mistake: ReaderMistake, rect: DOMRect) => void;
  /** False while the verse is hidden (blurred) — a red word cannot
   *  be tapped for its tooltip until the verse is revealed. */
  clickable?: boolean;
  /** Display script (Mushaf Type picker): 'indopak' renders the
   *  Indo-Pak word forms; the engine keys still count Uthmani
   *  tokens, so highlighting lands on the right word either way. */
  script?: QuranScript;
  /** This ayah's parsed tajweed data (AlQuran Cloud tajweed
   *  edition, via the page data — the same source the Book reader
   *  colours from). Absent = this surah's tajweed failed to load,
   *  so the ayah renders black. */
  tajweed?: ParsedTajweedAyah | null;
  /** Show Tajweed Colors (the `tajweedColors` setting): when off,
   *  every word renders black. Default true — the Book reader's
   *  default, and the reader's behaviour before the toggle was
   *  wired here. The continuous modes ignored the setting entirely
   *  until 2026-11-26: AyahWords had no tajweed prop at all, so the
   *  default Quran Text mode (and Translation) never showed any
   *  colours even with the toggle on. */
  tajweedOn?: boolean;
  /** WORD PLAY (2026-11-27): press and hold a word to hear just
   *  that word. The keys are the display word's engine keys — the
   *  parent resolves them onto the audio segment (see playWord). */
  onPlayWord?: (verseKey: string, page: number, keys: string[], position?: number) => void;
}) {
  const guard = useTapGuard();
  // WORD PLAY: a hold on a revealed word plays just that word. No
  // hold is attached while the verse is hidden (clickable === false)
  // — a hidden verse peeks on tap, never plays — and a hold on a red
  // mistake word plays the word instead of opening its tooltip (the
  // click that follows the hold is suppressed, see below).
  const longPress = useWordLongPress((verseKey, keys, position) => {
    if (clickable !== false) onPlayWord?.(verseKey, page, keys, position);
  });
  const words = verseDisplayWords(verse, script);
  // Align this ayah's display words to the tajweed text once per
  // render (same alignWords the Book reader uses, same caveat: in
  // Indo-Pak mode the alignment is against Uthmani tajweed text, so
  // some words fall back to black).
  const offsets = tajweedOn && tajweed ? alignWords(words.map((w) => w.text), tajweed) : words.map(() => -1);
  return (
    <>
      {words.map((w, i) => {
        const highlighted = w.keys.some((k) => highlightedWords?.has(k));
        const mistake = mistakes ? mistakeForKeys(w.keys, mistakes) : undefined;
        // A red word opens its tooltip on a real tap (the guard keeps
        // a swipe from firing it); hidden verses reveal instead. A
        // tap that follows a word long-press is suppressed — the hold
        // already played the word, so the tooltip must not open too.
        const wordTap =
          mistake && clickable !== false
            ? {
                onClick: (e: React.MouseEvent) => {
                  if (consumeWordLongPress()) return;
                  if (guard.ok(e)) {
                    onMistakeWordClick?.(mistake, (e.currentTarget as HTMLElement).getBoundingClientRect());
                  }
                },
              }
            : {};
        // WORD PLAY (2026-11-27): the hold binder for this word —
        // only on a revealed verse. The pointerdown merges with the
        // tap guard's (a red word records both); the other hold
        // handlers are the word's own.
        const lpBind = clickable !== false && onPlayWord ? longPress.bind(verse.verse_key, w.keys, w.position) : null;
        const off = offsets[i] ?? -1;
        // Tajweed colours (display only): coloured letter-runs inside
        // the word span, exactly like the Book reader — the green/red
        // highlight wash sits on the outer span, the tajweed colour
        // on the inner runs, so they never fight. Off (or no match):
        // plain black text, like a word with no tajweed match.
        const content =
          tajweedOn && tajweed && off >= 0 ? (
            colorizeWord(w.text, tajweed.plain, tajweed.segments, off).map((r, ri) => (
              <span key={ri} style={{ color: r.color }}>
                {r.text}
              </span>
            ))
          ) : (
            w.text
          );
        return (
          <span key={i}>
            <span
              id={w.keys[0] ? `word-${w.keys[0].replace(/:/g, '-')}` : undefined}
              // WORD PLAY (2026-11-27): the sounding word lights green
              // even when it is a red mistake word — green means
              // "sounding now", red means "mistake". The mistake wash
              // returns the moment playback stops (the word leaves
              // highlightedWords), and `mistake-word` stays on throughout
              // so the tooltip/cursor never go away. A take never puts
              // a word in both buckets (correct → highlighted, missed
              // → mistake), so the flip cannot green a mistake word
              // outside playback.
              className={`reader-word${highlighted ? ' highlight-green' : mistake ? (mistake.type === 'tracking' ? ' highlight-blue' : mistake.type === 'uncertain' || mistake.type === 'provisional' ? ' highlight-amber' : ' highlight-red') : ''}${mistake ? ' mistake-word' : ''}`}
              style={tajweedOn ? undefined : { color: TAJWEED_BLACK }}
              onPointerDown={(e) => {
                if (mistake && clickable !== false) guard.down(e);
                lpBind?.onPointerDown(e);
              }}
              onPointerMove={lpBind?.onPointerMove}
              onPointerUp={lpBind?.onPointerUp}
              onPointerCancel={lpBind?.onPointerCancel}
              onPointerLeave={lpBind?.onPointerLeave}
              onContextMenu={lpBind?.onContextMenu}
              {...wordTap}
            >
              {content}
            </span>
            {i < words.length - 1 ? ' ' : ''}
          </span>
        );
      })}
    </>
  );
}

/** Tap-vs-drag guard: a tap reveals a hidden verse; a swipe (which
 *  also fires pointer events on the way to turning the page) must not.
 *  Record the pointer-down position, then only accept clicks that
 *  moved less than ~12px. */
/** Peek info for one verse (Phase 6): the verse + its first three
 *  spoken words, for the test-mode mistake row — in the display
 *  script, so the row matches what is on screen. */
function versePeekInfo(v: MushafVerse, script: QuranScript = 'uthmani'): PeekInfo {
  const [sidStr, ayahStr] = v.verse_key.split(':');
  const snippet = v.words
    .filter((w) => w.char_type_name !== 'end')
    .slice(0, 3)
    .map((w) => (script === 'indopak' ? (w.text_indopak ?? w.text_uthmani ?? '') : (w.text_uthmani ?? '')))
    .join(' ');
  return { surah: Number(sidStr), ayah: Number(ayahStr), display: snippet };
}

export function useTapGuard() {
  const pos = useRef<{ x: number; y: number } | null>(null);
  return {
    down: (e: React.PointerEvent) => {
      pos.current = { x: e.clientX, y: e.clientY };
    },
    ok: (e: React.MouseEvent) => {
      const p = pos.current;
      pos.current = null;
      if (!p) return true;
      return Math.hypot(e.clientX - p.x, e.clientY - p.y) < 12;
    },
  };
}

/* ------------------------------------------------------------------ */
/*  WORD PLAY — LONG PRESS (2026-11-27).                               */
/*                                                                     */
/*  Gesture (chosen over double-tap and over a tap-to-show control):   */
/*  press and hold a word for 500ms. Double-tap was ruled out — the    */
/*  first tap already plays the ayah, so it would need a ~300ms delay  */
/*  on every ayah tap to wait for a second tap, degrading the shipped  */
/*  tap-to-play. A control that appears on tap was ruled out — a tap   */
/*  on a word already means "play this ayah", so the tap would both    */
/*  start the ayah and show a chip (or the chip would have to replace  */
/*  the ayah tap). Long-press is the standard mobile word action       */
/*  (dictionaries do this), costs no new UI, and conflicts with        */
/*  nothing: a quick tap still plays the ayah, a drag still scrolls    */
/*  (movement over 12px — the same threshold as the tap guard —        */
/*  cancels the hold), a hidden verse still peeks (no long-press is    */
/*  attached while hidden), rosettes are buttons, not word spans.      */
/*                                                                     */
/*  Suppression: the pointerup after a long-press still fires a        */
/*  click, which would bubble to the ayah tap handler and start the    */
/*  whole ayah as well. The fire marks a short suppression window      */
/*  (2.5s — the click follows the release by milliseconds; a hold      */
/*  longer than ~3s total is the only case that escapes it, and then   */
/*  the ayah simply plays, which is the pre-existing tap behaviour).   */
/*  Every ayah/word/tooltip click handler checks consume() first.      */
/*  The window also bounds the failure the other way: a flag left set  */
/*  by a long-press whose click never arrives (pointercancel,           */
/*  unmount) can eat at most one tap in the next 2.5s, never a later    */
/*  deliberate one.                                                    */
/* ------------------------------------------------------------------ */

/** Hold duration for a word long-press. */
export const WORD_LONG_PRESS_MS = 500;
/** Movement that cancels a hold — the tap guard's 12px. */
const WORD_LONG_PRESS_MOVE_PX = 12;

let wordLongPressSuppressUntil = 0;
/** A word long-press just fired: the click that follows the release
 *  must not ALSO fire the ayah tap / mistake tooltip. */
export function markWordLongPress() {
  wordLongPressSuppressUntil = Date.now() + 2500;
}
/** True once, for the click that follows a long-press (then clears). */
export function consumeWordLongPress(): boolean {
  if (Date.now() < wordLongPressSuppressUntil) {
    wordLongPressSuppressUntil = 0;
    return true;
  }
  return false;
}

/** Long-press binder for one word: hold ≥500ms without moving >12px
 *  → onLongPress(verseKey, keys); release sooner → nothing (the
 *  normal tap proceeds). Pointer events only, so no click delay is
 *  introduced and the tap guard still vets the click itself. The
 *  timer is per-AyahWords / per-page instance (one press at a time);
 *  the pointer id guards against a second finger cancelling the
 *  first hold. onContextMenu is swallowed so a hold never pops the
 *  browser's callout / selection menu over the word. */
export function useWordLongPress(onLongPress: (verseKey: string, keys: string[], position?: number) => void) {
  const press = useRef<{ id: number; x: number; y: number; timer: number | null; fired?: boolean } | null>(null);
  const cbRef = useRef(onLongPress);
  cbRef.current = onLongPress;
  useEffect(
    () => () => {
      if (press.current?.timer !== null && press.current?.timer !== undefined) window.clearTimeout(press.current.timer);
      press.current = null;
    },
    [],
  );
  const cancel = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    if (p.timer !== null) {
      window.clearTimeout(p.timer);
      p.timer = null;
    }
    // v1.36: refresh click suppression at RELEASE, however long the
    // hold lasted. The old fixed 2.5s window from fire expired on
    // holds over ~3s, so the release click then started ayah/line
    // playback — he heard the following words after the held word.
    if (p.fired) markWordLongPress();
    press.current = null;
  };
  return {
    bind: (verseKey: string, keys: string[], position?: number) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (press.current?.timer !== null && press.current?.timer !== undefined) window.clearTimeout(press.current.timer);
        const timer = window.setTimeout(() => {
          if (press.current) { press.current.timer = null; press.current.fired = true; }
          markWordLongPress();
          cbRef.current(verseKey, keys, position);
        }, WORD_LONG_PRESS_MS);
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, timer };
      },
      onPointerMove: (e: React.PointerEvent) => {
        const p = press.current;
        if (p && p.id === e.pointerId && p.timer !== null && Math.hypot(e.clientX - p.x, e.clientY - p.y) >= WORD_LONG_PRESS_MOVE_PX) {
          window.clearTimeout(p.timer);
          p.timer = null;
        }
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    }),
  };
}

/** Group the page's verses by surah, in order of appearance. */
function groupBySurah(verses: MushafVerse[]): { sid: number; verses: MushafVerse[] }[] {
  const groups: { sid: number; verses: MushafVerse[] }[] = [];
  for (const v of verses) {
    const sid = Number(v.verse_key.split(':')[0]);
    const last = groups[groups.length - 1];
    if (last && last.sid === sid) last.verses.push(v);
    else groups.push({ sid, verses: [v] });
  }
  return groups;
}

function SurahIntro({
  sid,
  arabicSize,
  script = 'uthmani',
  hideVerses,
  revealed,
  onReveal,
}: {
  sid: number;
  arabicSize?: number;
  script?: QuranScript;
  hideVerses?: boolean;
  revealed?: ReadonlySet<string>;
  onReveal?: (key: string, info?: PeekInfo) => void;
}) {
  const surah = getSurahById(sid);
  const name = surah ? `سُورَةُ ${surah.arabic}` : '';
  // Hide Verses must blur the standalone Basmala too: it is Quran
  // text, and leaving it sharp while every ayah is blurred defeats
  // Hide mode for that line at every surah (seen live 2026-11-28).
  // Tap-to-peek reveals it, like an ayah.
  const rehidden = useRehiddenVerses(hideVerses);
  const bKey = `B${sid}`;
  const bHidden = verseHidden(hideVerses, revealed, rehidden, bKey);
  const bToggleBack = !!hideVerses && !bHidden && !!onReveal;
  return (
    <div className="mb-3">
      <ReaderSurahHeader name={name} />
      {sid !== 1 && sid !== 9 && (
        <p
          dir="rtl"
          lang="ar"
          translate="no"
          className={`${scriptFontClass(script)} mt-3 text-center leading-snug text-[#111827]`}
          style={{
            fontSize: `${arabicSize ?? 1.6}rem`,
            ...(bHidden
              ? { filter: 'blur(7px)', cursor: 'pointer', userSelect: 'none' }
              : bToggleBack
                ? { cursor: 'pointer' }
                : undefined),
          }}
          {...(hideVerses ? { role: 'button' as const, tabIndex: 0, 'aria-pressed': !bHidden } : {})}
          onKeyDown={hideVerses && onReveal ? (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            if (bHidden) { setVerseRehidden(bKey, false); onReveal(bKey); }
            else setVerseRehidden(bKey, true);
          } : undefined}
          onClick={bHidden && onReveal
            ? () => { setVerseRehidden(bKey, false); onReveal(bKey); }
            : bToggleBack
              ? () => setVerseRehidden(bKey, true)
              : undefined}
        >
          {BISMILLAH}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Quran Text mode — flowing, resizable plain text.                    */
/* ------------------------------------------------------------------ */

export const TEXT_SIZE_MIN = 1.2;
export const TEXT_SIZE_MAX = 2.2;
export const TEXT_SIZE_STEP = 0.2;


/* ---------------------------------------------------------------- */
/*  Continuous Quran Text (2026-11-25 refinement pass)               */
/* ---------------------------------------------------------------- */

/** Continuous Quran Text: the ayahs flow surah after surah as the
 *  user scrolls — Al-Fatihah, then the Al-Baqarah header ornament +
 *  Bismillah + Al-Baqarah, and so on — with NO pagination and NO
 *  empty space. The parent (ReaderScreen) owns the loaded page
 *  range and grows it as the user approaches either end; this
 *  component just renders the pages it is given, in order.
 *
 *  A surah split across two mushaf pages gets ONE header ornament
 *  (on its first appearance). A subtle centred page number marks
 *  each page boundary, as in the reader's whole-page reference.
 *
 *  FLOWING TEXT (2026-11-25 second refinement): the ayahs of one
 *  surah render as ONE flowing paragraph — words run together and
 *  wrap naturally, several ayahs on the same visual line, the
 *  rosette inline at the end of each ayah — exactly like the surah
 *  text in the reference screenshot. NO per-ayah rows, NO gaps
 *  between ayahs. Each ayah is an inline span (data-text-ayah /
 *  data-surah / data-page / data-juz / data-hizb / data-verse-key)
 *  so the parent can still track which surah and page the user is
 *  looking at (the top pill, the header row, the bookmark and the
 *  mic/playback scope all follow it), and so Hide Verses can blur
 *  one ayah at a time (tap-to-peek). The ayah rendering matches
 *  the old paginated text view — same word spans (so the Phase 3/5
 *  green/red highlighting, the mic, the peek and the Play button
 *  all keep working here), same blur + tap-to-peek, same rosette. */
export function ReaderContinuousText({
  pages,
  textSize,
  highlightedWords,
  mistakes,
  onMistakeWordClick,
  hideVerses,
  revealed,
  onReveal,
  script = 'uthmani',
  tajweedOn = true,
  onPlayFromVerse,
  onPlayWord,
  onRosetteClick,
}: {
  pages: { page: number; verses: MushafVerse[]; meta: ReaderPageData['meta']; tajweed?: Record<number, TajweedSurah> }[];
  textSize: number;
  highlightedWords?: ReadonlySet<string>;
  mistakes?: ReadonlyMap<string, ReaderMistake>;
  onMistakeWordClick?: (mistake: ReaderMistake, rect: DOMRect) => void;
  hideVerses: boolean;
  revealed: ReadonlySet<string>;
  onReveal: (key: string, info?: PeekInfo) => void;
  /** Display script (Mushaf Type picker): the flowing text renders
   *  in the selected edition's script, like the Book reader. */
  script?: QuranScript;
  /** Show Tajweed Colors (the `tajweedColors` setting), from the
   *  parent — the continuous modes ignored it until 2026-11-26. */
  tajweedOn?: boolean;
  /** TAP TO PLAY (2026-11-27): tap an ayah to hear the recitation
   *  from there. The second arg is the mushaf page the ayah sits
   *  on, so the queue is fetched for the right page. */
  onPlayFromVerse?: (verseKey: string, page: number, wordTarget?: { position: number; keys: string[] }, force?: boolean) => void;
  /** WORD PLAY (2026-11-27): press and hold a word to hear just
   *  that word. Passed through to AyahWords with the page. */
  onPlayWord?: (verseKey: string, page: number, keys: string[], position?: number) => void;
  /** Open this ayah's tafsir sheet (rosette tap / Ayah menu). */
  onRosetteClick?: (verseKey: string) => void;
}) {
  const t = useT();
  const guard = useTapGuard();
  const rehidden = useRehiddenVerses(hideVerses);
  const seenSurahs = new Set<number>();
  return (
    <div className="w-full px-1 pb-10">
      {pages.map(({ page, verses, meta, tajweed }, pageIdx) => {
        const groups = groupBySurah(verses);
        return (
          <div key={page}>
            {groups.map((g) => {
              // The intro (surah header + Bismillah) belongs ONLY where
              // the surah actually starts: the group's first verse must
              // be ayah 1. A range that opens mid-surah (e.g. a restore
              // to page 49, inside Al-Baqarah) must not show the header
              // + Bismillah before 2:283 — that reads as a Bismillah in
              // the middle of the surah (seen live 2026-11-28).
              const startsHere = Number(g.verses[0]?.verse_key.split(':')[1]) === 1;
              const first = startsHere && !seenSurahs.has(g.sid);
              if (first) seenSurahs.add(g.sid);
              return (
                <div key={`${page}-${g.sid}`}>
                  {first && (
                    <SurahIntro
                      sid={g.sid}
                      arabicSize={textSize}
                      script={script}
                      hideVerses={hideVerses}
                      revealed={revealed}
                      onReveal={onReveal}
                    />
                  )}
                  {/* One flowing paragraph per surah: the ayahs run
                      together and wrap naturally — several ayahs on
                      the same visual line, rosette inline at each
                      ayah's end. Each ayah is an inline span so the
                      parent can track it and Hide Verses can blur
                      (tap-to-peek) one ayah at a time. */}
                  <p
                    dir="rtl"
                    lang="ar"
                    translate="no"
                    className={`${scriptFontClass(script)} text-justify leading-[2.1]`}
                    style={{ fontSize: `${textSize}rem`, color: INK }}
                  >
                  {g.verses.map((v) => {
                      const key = `V${v.verse_key}`;
                      const hidden = verseHidden(hideVerses, revealed, rehidden, key);
                      const toggleBack = hideVerses && !hidden;
                      const ayahNum = Number(v.verse_key.split(':')[1]);
                      return (
                        <span
                          key={v.verse_key}
                          data-text-ayah
                          data-surah={g.sid}
                          data-page={page}
                          data-juz={v.juz_number}
                          data-hizb={v.hizb_number ?? meta.hizb}
                          data-verse-key={v.verse_key}
                          // TAP TO PLAY (2026-11-27): a revealed
                          // ayah plays from there on a real tap (the
                          // guard keeps a swipe from firing it). A
                          // hidden ayah still peeks, never plays.
                          // Excluded, via the target: rosette buttons
                          // and red mistake words — their own taps
                          // (tafsir sheet / tooltip) bubble up here.
                          // WORD PLAY: a tap that follows a word
                          // long-press is suppressed — the hold
                          // already played just that word.
                          {...(hideVerses ? { role: 'button' as const, tabIndex: 0, 'aria-pressed': !hidden, 'aria-label': t('reader.hideToggleAria').replace('{key}', v.verse_key) } : {})}
                          onKeyDown={hideVerses ? (e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            if (e.key !== 'Enter' && e.key !== ' ') return;
                            e.preventDefault();
                            if (hidden) { setVerseRehidden(key, false); onReveal(key, versePeekInfo(v, script)); }
                            else setVerseRehidden(key, true);
                          } : undefined}
                          onPointerDown={hidden || toggleBack || onPlayFromVerse ? guard.down : undefined}
                          onClick={
                            hidden
                              ? (e) => {
                                  if ((e.target as HTMLElement).closest('button')) return;
                                  if (guard.ok(e)) {
                                    setVerseRehidden(key, false);
                                    onReveal(key, versePeekInfo(v, script));
                                  }
                                }
                              : toggleBack
                                ? (e) => {
                                    const t = e.target as HTMLElement;
                                    if (t.closest('button') || t.closest('.mistake-word')) return;
                                    if (consumeWordLongPress()) return;
                                    if (!guard.ok(e)) return;
                                    // Lit words never toggle: they play.
                                    if (t.closest('.highlight-green')) {
                                      onPlayFromVerse?.(v.verse_key, page);
                                      return;
                                    }
                                    setVerseRehidden(key, true);
                                  }
                              : onPlayFromVerse
                                ? (e) => {
                                    const t = e.target as HTMLElement;
                                    if (t.closest('button') || t.closest('.mistake-word')) return;
                                    if (consumeWordLongPress()) return;
                                    if (guard.ok(e)) onPlayFromVerse(v.verse_key, page);
                                  }
                                : undefined
                          }
                          style={
                            hidden
                              ? { filter: 'blur(7px)', cursor: 'pointer', userSelect: 'none' }
                              : toggleBack
                                ? { cursor: 'pointer' }
                                : undefined
                          }
                        >
                          <AyahWords
                            verse={v}
                            page={page}
                            highlightedWords={highlightedWords}
                            mistakes={mistakes}
                            onMistakeWordClick={onMistakeWordClick}
                            clickable={!hidden}
                            script={script}
                            tajweed={tajweed?.[g.sid]?.ayahs[ayahNum] ?? null}
                            tajweedOn={tajweedOn}
                            onPlayWord={onPlayWord}
                          />{' '}
                          <ReaderRosette ayah={ayahNum} />
                          {/* v1.7 repair (G11): one focusable "Ayah
                              options" control per ayah — the same
                              menu the mushaf lines and translation
                              mode already render. sr-only trigger so
                              the flowing justified text is untouched;
                              the ayah span's tap-to-play already
                              ignores taps on buttons. */}
                          <AyahActionsMenu
                            verseKey={v.verse_key}
                            page={page}
                            surahId={g.sid}
                            ayahNum={ayahNum}
                            indopakText={v.words
                              .filter((w) => w.char_type_name !== 'end')
                              .map((w) => w.text_indopak ?? w.text_uthmani ?? '')
                              .join(' ')}
                            mistakes={mistakes}
                            onPlayFromVerse={onPlayFromVerse}
                            onRosetteClick={onRosetteClick}
                            onMistakeWordClick={onMistakeWordClick}
                            srOnlyTrigger
                          />
                        </span>
                      );
                    })}
                  </p>
                </div>
              );
            })}
            {/* Page boundary marker (not after the last loaded page):
                the number of the page that just ended, centred
                between hairlines. Compact — the flow must not stall
                on vertical whitespace between pages. */}
            {pageIdx < pages.length - 1 && (
              <div aria-hidden="true" className="flex items-center gap-3 py-3">
                <div className="h-px flex-1" style={{ backgroundColor: '#E5E7EB' }} />
                <span className="text-[12px] font-semibold" style={{ color: MUTED }}>
                  {page}
                </span>
                <div className="h-px flex-1" style={{ backgroundColor: '#E5E7EB' }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Translation mode — Arabic + the selected translation, as ONE      */
/*  continuous vertical scroll (2026-11-26, Part 2). Like the Quran   */
/*  Text mode, the parent (ReaderScreen) owns the loaded page range   */
/*  and grows it as the user approaches either end; this component    */
/*  just renders the pages it is given, in order — no swipe track,    */
/*  no per-page columns. A surah split across two mushaf pages gets   */
/*  ONE header ornament (on its first appearance), and a subtle       */
/*  centred page number marks each page boundary.                     */
/* ------------------------------------------------------------------ */

/** One ayah in translation mode: the Arabic (blurs in Hide Verses
 *  mode; tap reveals), the rosette (opens the tafsir sheet), the
 *  cleaned translation (Part 1: footnote markers stripped) and the
 *  verse reference. The wrapper carries the data attributes the
 *  parent's scroll tracking reads — data-translation-ayah /
 *  data-surah / data-page / data-juz / data-hizb / data-verse-key —
 *  so the top pill, the bookmark and the mic/playback scope follow
 *  the scrolled position, the same contract ReaderContinuousText's
 *  ayah spans keep. */
function TranslationAyahBlock({
  verse,
  page,
  meta,
  translation,
  translationFailed,
  translationId = KHATTAB_TRANSLATION_ID,
  hideVerses,
  revealed,
  onReveal,
  highlightedWords,
  mistakes,
  onMistakeWordClick,
  onRosetteClick,
  script = 'uthmani',
  tajweed,
  tajweedOn = true,
  onPlayFromVerse,
  onPlayWord,
}: {
  verse: MushafVerse;
  page: number;
  meta: ReaderPageData['meta'];
  /** The cleaned translation text for this ayah (undefined while
   *  it is still loading). */
  translation?: string;
  translationFailed: boolean;
  /** The selected translation (Settings → Translations) — drives
   *  the lang/dir of the rendered translation text below, so the
   *  browser never machine-translates it (see app/layout.tsx). */
  translationId?: number;
  hideVerses: boolean;
  revealed: ReadonlySet<string>;
  /** Tap handler for a hidden verse (tap-to-peek). The second arg
   *  is the peek info (verse + its first words) so the reader can
   *  log the peek in a test take (Phase 6). */
  onReveal: (key: string, info?: PeekInfo) => void;
  /** Words spoken correctly this take (Phase 3): engine keys
   *  `surah:ayah:word` (1-based). */
  highlightedWords?: ReadonlySet<string>;
  /** Words the checker flagged this take (Phase 5). */
  mistakes?: ReadonlyMap<string, ReaderMistake>;
  onMistakeWordClick?: (mistake: ReaderMistake, rect: DOMRect) => void;
  /** An ayah-end rosette was tapped: open that verse's tafsir sheet. */
  onRosetteClick?: (verseKey: string) => void;
  /** Display script (Mushaf Type picker): the Arabic renders in the
   *  selected edition's script, like the Book reader. */
  script?: QuranScript;
  /** This ayah's parsed tajweed data — the Translation mode's
   *  Arabic ignored the `tajweedColors` setting until 2026-11-26,
   *  like Quran Text mode. */
  tajweed?: ParsedTajweedAyah | null;
  /** Show Tajweed Colors (the `tajweedColors` setting). */
  tajweedOn?: boolean;
  /** TAP TO PLAY (2026-11-27): tap the ayah (Arabic or its
   *  translation) to hear the recitation from there. The second
   *  arg is the mushaf page the ayah sits on. */
  onPlayFromVerse?: (verseKey: string, page: number, wordTarget?: { position: number; keys: string[] }, force?: boolean) => void;
  /** WORD PLAY (2026-11-27): press and hold a word to hear just
   *  that word. Passed through to AyahWords with the page. */
  onPlayWord?: (verseKey: string, page: number, keys: string[], position?: number) => void;
}) {
  const t = useT();
  const guard = useTapGuard();
  const rehidden = useRehiddenVerses(hideVerses);
  const key = `V${verse.verse_key}`;
  const hidden = verseHidden(hideVerses, revealed, rehidden, key);
  const toggleBack = hideVerses && !hidden;
  const ayahNum = Number(verse.verse_key.split(':')[1]);
  const sid = Number(verse.verse_key.split(':')[0]);
  return (
    <div
      data-translation-ayah
      data-surah={sid}
      data-page={page}
      data-juz={verse.juz_number}
      data-hizb={verse.hizb_number ?? meta.hizb}
      data-verse-key={verse.verse_key}
      className="mb-5 border-b border-[#F0F0F0] pb-4"
      // TAP TO PLAY (2026-11-27): a revealed ayah plays from there
      // on a real tap (the guard keeps a scroll from firing it) —
      // Arabic or translation, both are the same ayah. A hidden
      // ayah still peeks, never plays. Excluded, via the target:
      // the rosette button (tafsir sheet) and red mistake words
      // (tooltip) — their own taps bubble up here. WORD PLAY: a
      // tap that follows a word long-press is suppressed — the hold
      // already played just that word.
      onPointerDown={!hidden && onPlayFromVerse ? guard.down : undefined}
      onClick={
        !hidden && onPlayFromVerse
          ? (e) => {
              const t = e.target as HTMLElement;
              if (t.closest('button') || t.closest('.mistake-word')) return;
              if (consumeWordLongPress()) return;
              if (guard.ok(e)) onPlayFromVerse(verse.verse_key, page);
            }
          : undefined
      }
    >
      {/* Arabic — blurs in Hide Verses mode; tap reveals. */}
      <div
        {...(hideVerses ? { role: 'button' as const, tabIndex: 0, 'aria-pressed': !hidden, 'aria-label': t('reader.hideToggleAria').replace('{key}', verse.verse_key) } : {})}
        onKeyDown={hideVerses ? (e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          if (hidden) { setVerseRehidden(key, false); onReveal(key, versePeekInfo(verse, script)); }
          else setVerseRehidden(key, true);
        } : undefined}
        onPointerDown={hidden || toggleBack ? guard.down : undefined}
        onClick={
          hidden
            ? (e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                e.stopPropagation();
                if (guard.ok(e)) {
                  setVerseRehidden(key, false);
                  onReveal(key, versePeekInfo(verse, script));
                }
              }
            : toggleBack
              ? (e) => {
                  const target = e.target as HTMLElement;
                  // Buttons, mistake tooltip and lit words keep
                  // precedence (they bubble to their own handlers /
                  // tap-to-play); anything else hides the ayah back.
                  if (target.closest('button') || target.closest('.mistake-word')
                    || target.closest('.highlight-green')) return;
                  if (consumeWordLongPress()) return;
                  e.stopPropagation();
                  if (guard.ok(e)) setVerseRehidden(key, true);
                }
              : undefined
        }
        style={
          hidden
            ? { filter: 'blur(7px)', cursor: 'pointer', userSelect: 'none' }
            : toggleBack
              ? { cursor: 'pointer' }
              : undefined
        }
      >
        <p
          dir="rtl"
          lang="ar"
          translate="no"
          className={`${scriptFontClass(script)} text-right leading-[2]`}
          style={{ fontSize: '1.5rem', color: INK }}
        >
          <AyahWords
            verse={verse}
            page={page}
            highlightedWords={highlightedWords}
            mistakes={mistakes}
            onMistakeWordClick={onMistakeWordClick}
            clickable={!hidden}
            script={script}
            tajweed={tajweed}
            tajweedOn={tajweedOn}
            onPlayWord={onPlayWord}
          />{' '}
          {onRosetteClick ? (
            <button
              type="button"
              aria-label={t('reader.tafsirFor').replace('{key}', verse.verse_key)}
              onPointerDown={guard.down}
              onClick={(e) => {
                if (guard.ok(e)) onRosetteClick(verse.verse_key);
              }}
              className="m-0 inline-flex items-center justify-center border-0 bg-transparent p-0 align-middle"
            >
              <ReaderRosette ayah={ayahNum} />
            </button>
          ) : (
            <ReaderRosette ayah={ayahNum} />
          )}
          {/* v1.7 (item 14/G11): one focusable "Ayah options" control
              per ayah — the accessible equivalent of the word tap /
              long-press actions. Visible here (block layout, not
              justified Mushaf lines). */}
          {' '}
          <AyahActionsMenu
            verseKey={verse.verse_key}
            page={page}
            surahId={sid}
            ayahNum={ayahNum}
            indopakText={verse.words
              .filter((w) => w.char_type_name !== 'end')
              .map((w) => w.text_indopak ?? w.text_uthmani ?? '')
              .join(' ')}
            mistakes={mistakes}
            onPlayFromVerse={onPlayFromVerse}
            onRosetteClick={onRosetteClick}
            onMistakeWordClick={onMistakeWordClick}
          />
        </p>
      </div>
      {/* Translation in the selected language — stays visible as the
          prompt. lang + translate="no" so the browser never
          machine-translates the app's own picked translation (an
          Urdu pick was being turned back into English). The v4
          text carries footnote markers as HTML
          (`<sup foot_note=…>1</sup>`, rendered literally before
          the Part 1 fix); cleanTranslationText strips the whole
          marker — tag and number — and nothing else. */}
      {translation ? (
        <p
          lang={translationLangTag(translationId)}
          dir={translationLangDir(translationId)}
          translate="no"
          className="pt-2 text-[15px] leading-relaxed [overflow-wrap:anywhere]"
          style={{ color: INK }}
        >
          {cleanTranslationText(translation)}
        </p>
      ) : translationFailed ? (
        /* Honest partial (v1.28): this ayah's translation did not
           arrive validated — say so here; the group banner above
           carries the Retry. Never another ayah's text. */
        <p className="pt-2 text-[14px] leading-relaxed [overflow-wrap:anywhere]" style={{ color: 'var(--reader-danger, #B91C1C)' }}>
          {t('reader.translationFailed')}
        </p>
      ) : (
        <p className="pt-2 text-[14px] leading-relaxed" style={{ color: MUTED }}>
          {t('reader.loadingTranslation')}
        </p>
      )}
      <p dir="ltr" className="pt-1 text-[12px]" style={{ color: MUTED }}>
        {verse.verse_key}
      </p>
    </div>
  );
}

export function ReaderTranslationMode({
  pages,
  hideVerses,
  revealed,
  onReveal,
  highlightedWords,
  mistakes,
  onMistakeWordClick,
  translationId = KHATTAB_TRANSLATION_ID,
  onRosetteClick,
  script = 'uthmani',
  tajweedOn = true,
  onPlayFromVerse,
  onPlayWord,
}: {
  /** The loaded page range, in order — the parent grows it as the
   *  user scrolls (same shape ReaderContinuousText takes). */
  pages: { page: number; verses: MushafVerse[]; meta: ReaderPageData['meta']; tajweed?: Record<number, TajweedSurah> }[];
  hideVerses: boolean;
  revealed: ReadonlySet<string>;
  /** Tap handler for a hidden verse (tap-to-peek). The second arg
   *  is the peek info (verse + its first words) so the reader can
   *  log the peek in a test take (Phase 6). */
  onReveal: (key: string, info?: PeekInfo) => void;
  /** Words spoken correctly this take (Phase 3): engine keys
   *  `surah:ayah:word` (1-based). */
  highlightedWords?: ReadonlySet<string>;
  /** Words the checker flagged this take (Phase 5). */
  mistakes?: ReadonlyMap<string, ReaderMistake>;
  onMistakeWordClick?: (mistake: ReaderMistake, rect: DOMRect) => void;
  /** The selected translation (Settings → Translations). Khattab
   *  (131) is the default — the mode showed Khattab before the
   *  picker existed. Any other id comes from Quran.com v4 through
   *  the same-origin proxy (cached a week by the service worker). */
  translationId?: number;
  /** An ayah-end rosette was tapped: open that verse's tafsir sheet. */
  onRosetteClick?: (verseKey: string) => void;
  /** Display script (Mushaf Type picker): the Arabic renders in the
   *  selected edition's script, like the Book reader. */
  script?: QuranScript;
  /** Show Tajweed Colors (the `tajweedColors` setting), from the
   *  parent — the Translation mode's Arabic ignored it until
   *  2026-11-26. */
  tajweedOn?: boolean;
  /** TAP TO PLAY (2026-11-27): tap an ayah to hear the recitation
   *  from there. Passed through to each TranslationAyahBlock. */
  onPlayFromVerse?: (verseKey: string, page: number, wordTarget?: { position: number; keys: string[] }, force?: boolean) => void;
  /** WORD PLAY (2026-11-27): press and hold a word to hear just
   *  that word. Passed through to each TranslationAyahBlock. */
  onPlayWord?: (verseKey: string, page: number, keys: string[], position?: number) => void;
}) {
  // Keyed by `${surah}:${translationId}` so switching translations
  // never shows the previous translation's text.
  const t = useT();
  type Slot = {
    status: 'loading' | 'ready' | 'partial' | 'failed';
    map: Record<number, string>;
    missing: number[];
  };
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  const controllersRef = useRef(new Map<string, AbortController>());
  const attemptedRef = useRef(new Map<string, string>());

  const loadSlot = useCallback(
    (sid: number, required: number[]) => {
      const loadKey = `${sid}:${translationId}`;
      if (controllersRef.current.has(loadKey)) return; // dedupe in-flight
      const ctrl = new AbortController();
      controllersRef.current.set(loadKey, ctrl);
      attemptedRef.current.set(loadKey, required.join(','));
      setSlots((prev) => ({
        ...prev,
        [loadKey]: {
          status: 'loading',
          map: prev[loadKey]?.map ?? {},
          missing: prev[loadKey]?.missing ?? [],
        },
      }));
      const khattab = translationId === KHATTAB_TRANSLATION_ID;
      const url = khattab
        ? `https://www.iloveislam.life/api/quran/khattab/${sid}`
        : `${API}/verses/by_chapter/${sid}?fields=text_uthmani&translations=${translationId}&per_page=all`;
      void fetchPageTranslation({
        url,
        surahId: sid,
        translationId,
        khattab,
        required,
        signal: ctrl.signal,
      }).then((result) => {
        // Stale-response guard: only the current controller for
        // this slot may write state.
        if (controllersRef.current.get(loadKey) !== ctrl) return;
        controllersRef.current.delete(loadKey);
        if (result.status === 'cancelled') {
          attemptedRef.current.delete(loadKey);
          setSlots((prev) => {
            const next = { ...prev };
            delete next[loadKey];
            return next;
          });
          return;
        }
        setSlots((prev) => ({
          ...prev,
          [loadKey]: { status: result.status as Slot['status'], map: result.map, missing: result.missing },
        }));
      });
    },
    [translationId],
  );

  // Required ayah set per surah from the verses actually loaded;
  // abort in-flight slots no longer on screen (or for a previous
  // translator); load slots whose required set is not yet covered.
  // Bounded automatic retry + honest partial live in
  // lib/page-translation.ts — a missing ayah never loops forever.
  useEffect(() => {
    const needed = new Map<number, Set<number>>();
    for (const { verses } of pages) {
      for (const v of verses) {
        const [sid, ayah] = v.verse_key.split(':').map(Number);
        if (!Number.isInteger(sid) || !Number.isInteger(ayah)) continue;
        if (!needed.has(sid)) needed.set(sid, new Set());
        needed.get(sid)!.add(ayah);
      }
    }
    const neededKeys = new Set([...needed.keys()].map((sid) => `${sid}:${translationId}`));
    for (const [key, ctrl] of [...controllersRef.current]) {
      if (!neededKeys.has(key)) {
        ctrl.abort();
        controllersRef.current.delete(key);
        attemptedRef.current.delete(key);
      }
    }
    for (const [sid, ayahs] of needed) {
      const loadKey = `${sid}:${translationId}`;
      const required = [...ayahs].sort((a, b) => a - b);
      const slot = slots[loadKey];
      const covered =
        slot &&
        slot.status !== 'loading' &&
        required.every((ayah) => ayah in slot.map || slot.missing.includes(ayah));
      if (covered) continue;
      if (controllersRef.current.has(loadKey)) continue;
      if (attemptedRef.current.get(loadKey) === required.join(',')) continue;
      loadSlot(sid, required);
    }
  }, [pages, translationId, slots, loadSlot]);

  // Abort everything on unmount.
  useEffect(() => {
    const controllers = controllersRef.current;
    return () => {
      for (const ctrl of controllers.values()) ctrl.abort();
      controllers.clear();
    };
  }, []);

  const retrySlot = useCallback(
    (sid: number) => {
      const required = new Set<number>();
      for (const { verses } of pages) {
        for (const v of verses) {
          const [vsid, ayah] = v.verse_key.split(':').map(Number);
          if (vsid === sid && Number.isInteger(ayah)) required.add(ayah);
        }
      }
      attemptedRef.current.delete(`${sid}:${translationId}`);
      loadSlot(sid, [...required].sort((a, b) => a - b));
    },
    [pages, translationId, loadSlot],
  );

  // A surah split across two mushaf pages gets ONE header ornament
  // (on its first appearance) — same as ReaderContinuousText.
  const seenSurahs = new Set<number>();
  const seenBanners = new Set<number>();
  return (
    <div className="w-full px-1 pb-4">
      {pages.map(({ page, verses, meta, tajweed }, pageIdx) => {
        const groups = groupBySurah(verses);
        return (
          <div key={page}>
            {groups.map((g) => {
              // Same as ReaderContinuousText: the intro belongs only
              // where the surah actually starts (first verse is ayah 1),
              // never at the top of a range that opens mid-surah.
              const startsHere = Number(g.verses[0]?.verse_key.split(':')[1]) === 1;
              const first = startsHere && !seenSurahs.has(g.sid);
              if (first) seenSurahs.add(g.sid);
              const slot = slots[`${g.sid}:${translationId}`];
              const showBanner =
                (slot?.status === 'partial' || slot?.status === 'failed') &&
                !seenBanners.has(g.sid);
              if (showBanner) seenBanners.add(g.sid);
              return (
                <div key={`${page}-${g.sid}`}>
                  {/* Bismillah at the ayah text size (1.5rem) so the intro
                      matches the verses below it. */}
                  {first && (
                    <SurahIntro
                      sid={g.sid}
                      arabicSize={1.5}
                      script={script}
                      hideVerses={hideVerses}
                      revealed={revealed}
                      onReveal={onReveal}
                    />
                  )}
                  {showBanner && (
                    <div
                      role="alert"
                      data-testid={`translation-retry-${g.sid}`}
                      className="mb-4 flex items-center gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2"
                    >
                      <p className="min-w-0 flex-1 text-[14px] leading-snug [overflow-wrap:anywhere]" style={{ color: '#991B1B' }}>
                        {t('reader.translationFailed')}
                      </p>
                      <button
                        type="button"
                        onClick={() => retrySlot(g.sid)}
                        className="min-h-12 shrink-0 rounded-full px-4 text-[14px] font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
                        style={{ color: INK }}
                      >
                        {t('common.retry')}
                      </button>
                    </div>
                  )}
                  {g.verses.map((v) => {
                    const ayahNum = Number(v.verse_key.split(':')[1]);
                    return (
                      <TranslationAyahBlock
                        key={v.verse_key}
                        verse={v}
                        page={page}
                        meta={meta}
                        translation={slot?.map[ayahNum]}
                        translationFailed={slot?.missing.includes(ayahNum) === true}
                        translationId={translationId}
                        hideVerses={hideVerses}
                        revealed={revealed}
                        onReveal={onReveal}
                        highlightedWords={highlightedWords}
                        mistakes={mistakes}
                        onMistakeWordClick={onMistakeWordClick}
                        onRosetteClick={onRosetteClick}
                        script={script}
                        tajweed={tajweed?.[g.sid]?.ayahs[ayahNum] ?? null}
                        tajweedOn={tajweedOn}
                        onPlayFromVerse={onPlayFromVerse}
                        onPlayWord={onPlayWord}
                      />
                    );
                  })}
                </div>
              );
            })}
            {/* Page boundary marker (not after the last loaded page):
                the number of the page that just ended, centred
                between hairlines — same as ReaderContinuousText. */}
            {pageIdx < pages.length - 1 && (
              <div aria-hidden="true" className="flex items-center gap-3 py-3">
                <div className="h-px flex-1" style={{ backgroundColor: '#E5E7EB' }} />
                <span className="text-[12px] font-semibold" style={{ color: MUTED }}>
                  {page}
                </span>
                <div className="h-px flex-1" style={{ backgroundColor: '#E5E7EB' }} />
              </div>
            )}
          </div>
        );
      })}
      <p dir="ltr" className="pt-1 text-center text-[12px] leading-snug" style={{ color: MUTED }}>
        {t('reader.translationLabel')}: {translationName(translationId)}.
      </p>
    </div>
  );
}
