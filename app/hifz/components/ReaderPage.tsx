// app/hifz/components/ReaderPage.tsx — the home reader's mushaf
// page. Since v1.15 this is a thin wrapper over the fixed-layout
// engine (MushafFixedPage): the page is laid out once at its
// edition's intrinsic design width in a fixed linesPerPage slot
// grid and scaled as a whole by the caller. The old renderer sized
// the frame to each page's longest line and let lines wrap inside
// it; that adaptive width is gone — every page of an edition now
// has the same scale, line count and boundaries at any zoom.

'use client';

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import type { MushafVerse } from '../lib/fetch';
import type { TajweedSurah } from '../lib/tajweed';
import type { PeekInfo, ReaderMistake } from '../lib/reader-mistakes';
import type { MushafEditionId } from '../lib/mushaf-edition';
import { mushafDesignSpec } from '../lib/mushaf-fixed-layout';
import { loadSimilarWordSet } from '../lib/similar-phrases';
import MushafFixedPage, { type MushafPageStatus } from './MushafFixedPage';
import { resolveStudioPrefs, type StudioPrefs } from '../lib/recitation-studio';
import { loadSettings } from '../progress';
import type { LineTapInfo, LineTapTarget } from '../lib/line-tap';

export { ReaderRosette } from './MushafFixedPage';

interface ReaderPageProps {
  page: number;
  verses: MushafVerse[];
  /** Tajweed data keyed by surah id. Missing surahs render black. */
  tajweed: Record<number, TajweedSurah>;
  /** The print being read — selects design geometry + script. */
  edition: MushafEditionId;
  hideVerses?: boolean;
  revealedLines?: ReadonlySet<number>;
  onRevealLine?: (lineNo: number, info?: PeekInfo) => void;
  highlightedWords?: ReadonlySet<string>;
  mistakes?: ReadonlyMap<string, ReaderMistake>;
  onMistakeWordClick?: (mistake: ReaderMistake, rect: DOMRect) => void;
  tajweedOn?: boolean;
  hideMarkers?: boolean;
  frequentMistakes?: ReadonlySet<string>;
  mistakeMarkingOn?: boolean;
  similarOn?: boolean;
  onRosetteClick?: (verseKey: string) => void;
  onPlayFromVerse?: (verseKey: string, page: number, wordTarget?: { position: number; keys: string[] }, force?: boolean) => void;
  /** Exact line-tap playback (v1.17): start at the line's first
   *  recitable word, which may sit mid-ayah. */
  onPlayFromLineWord?: (target: LineTapTarget, page: number) => void;
  onPlayWord?: (verseKey: string, page: number, keys: string[], position?: number) => void;
  /** Continuous mushaf mode: ayah anchors for position tracking. */
  showAyahAnchors?: boolean;
  onPageStatus?: (status: MushafPageStatus | null) => void;
}

function ReaderPage({
  page,
  verses,
  tajweed,
  edition,
  hideVerses,
  revealedLines,
  onRevealLine,
  highlightedWords,
  mistakes,
  onMistakeWordClick,
  tajweedOn = true,
  hideMarkers = false,
  frequentMistakes,
  mistakeMarkingOn = true,
  similarOn = false,
  onRosetteClick,
  onPlayFromVerse,
  onPlayFromLineWord,
  onPlayWord,
  showAyahAnchors = false,
  onPageStatus,
}: ReaderPageProps) {
  const spec = mushafDesignSpec(edition); // frozen singleton (v1.16)
  // v1.32 hide: studio hide option drives word masking (all /
  // alternate / first / letter / weak / ayah / pick), reveal-as-
  // recite via highlightedWords. Re-read whenever hide toggles so a
  // Studio change applies on the next hide.
  const [maskPrefs, setMaskPrefs] = useState<Pick<StudioPrefs, 'hide' | 'reveal' | 'focus' | 'pick'>>(
    () => resolveStudioPrefs(null),
  );
  const [weakWordKeys, setWeakWordKeys] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!hideVerses) return;
    try { setMaskPrefs(resolveStudioPrefs(loadSettings().mic31)); } catch { /* defaults */ }
    try {
      const book = JSON.parse(localStorage.getItem('ili_coach31_v1') ?? '{}') as Record<string, { failed?: boolean; errors?: Record<string, unknown> }>;
      const keys = new Set<string>();
      for (const [k, e] of Object.entries(book)) if (e?.failed) for (const pos of Object.keys(e.errors ?? {})) keys.add(`${k}:${pos}`);
      setWeakWordKeys(keys);
    } catch { setWeakWordKeys(new Set()); }
  }, [hideVerses]);
  /* "Color similar phrases" (Settings → Marking): loaded lazily per
   * ayah from /mutashabihat.json, as before. A background wash only,
   * so the fixed line's width never moves. */
  const [similarSets, setSimilarSets] = useState<Record<string, ReadonlySet<string>>>({});
  useEffect(() => {
    if (!similarOn) {
      setSimilarSets({});
      return;
    }
    let cancelled = false;
    const keys = [...new Set(verses.map((v) => v.verse_key))];
    void Promise.all(
      keys.map(async (k) => {
        const [s, a] = k.split(':').map(Number);
        return [k, await loadSimilarWordSet(s, a)] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<string, ReadonlySet<string>> = {};
      for (const [k, set] of pairs) next[k] = set;
      setSimilarSets(next);
    });
    return () => {
      cancelled = true;
    };
  }, [similarOn, verses]);

  // Line-tap recitation: tapping a whole line plays from the line's
  // FIRST RECITABLE WORD (v1.17 — may sit mid-ayah; v1.16 played
  // from the line's first ayah). Word taps stop propagation in
  // MushafFixedPage, so no double play; long-press word and rosette
  // tafsir keep their own gestures; pan/pinch are tap-guarded there.
  const onLineTap = useCallback(
    (info: LineTapInfo) => {
      if (info.firstWord && onPlayFromLineWord) {
        onPlayFromLineWord(info.firstWord, page);
        return;
      }
      const first = info.verses[0];
      if (first && onPlayFromVerse) onPlayFromVerse(first.key, page);
    },
    [onPlayFromLineWord, onPlayFromVerse, page],
  );
  const similarMap = useMemo(
    () => new Map(Object.entries(similarSets)),
    [similarSets],
  );
  return (
    <MushafFixedPage
      page={page}
      verses={verses}
      spec={spec}
      tajweed={tajweed}
      tajweedOn={tajweedOn}
      hideMode={hideVerses ? 'word-mask' : 'none'}
      maskPrefs={maskPrefs}
      weakWordKeys={weakWordKeys}
      revealedLines={revealedLines}
      onRevealLine={onRevealLine}
      highlightedWords={highlightedWords}
      mistakes={mistakes}
      onMistakeWordClick={onMistakeWordClick}
      hideMarkers={hideMarkers}
      frequentMistakes={frequentMistakes}
      mistakeMarkingOn={mistakeMarkingOn}
      similarWords={similarMap}
      onRosetteClick={onRosetteClick}
      onPlayFromVerse={onPlayFromVerse}
      onPlayWord={onPlayWord}
      onLineTap={onPlayFromLineWord || onPlayFromVerse ? onLineTap : undefined}
      showAyahAnchors={showAyahAnchors}
      onPageStatus={onPageStatus}
      ayahMenu
    />
  );
}

export default memo(ReaderPage);
