/**
 * app/hifz/lib/line-tap.ts — exact line-tap recitation target (v1.17).
 *
 * Tapping a printed mushaf line must start playback at the line's
 * FIRST RECITABLE WORD — which may sit mid-ayah — not at the ayah
 * start (the v1.16 behaviour: the line tap played from the line's
 * first ayah, so a line beginning mid-ayah replayed words above it).
 *
 * Word identity: the display entry carries the raw word `position`
 * (1-based inside its ayah, the Quran.com word ordinal) and its
 * display keys. Audio segments are keyed by that same raw position
 * ([index, position, startMs, endMs]), so the seek is exact when a
 * segment exists for the position.
 *
 * Honest degradation: some reciters' segment lists merge words
 * (measured 2026-12-15 across all 12 reciters: e.g. Abdul Basit
 * Mujawwad 2:255 has no segment for positions 12/20; al-Minshawi
 * Mujawwad 2:255 starts at position 3; as-Sudais 1:1 only positions
 * 1/4). Then playback starts at the nearest EARLIER segment (the
 * containing passage) or at the ayah start, and the caller must say
 * so — never claim an exact line start that did not happen.
 *
 * Pure functions, no browser APIs: Node-testable.
 */

/** One display entry, reduced to what line-tap needs. */
export interface LineTapEntry {
  isEnd: boolean;
  verseKey: string;
  /** Display keys this entry covers (empty for rosettes). */
  keys: string[];
  /** Raw word position inside its ayah (1-based); 0 when unknown. */
  position: number;
}

/** What a line tap reports: the line, its ayahs, and its first word. */
export interface LineTapInfo {
  line: number;
  verses: { key: string; arabic: string }[];
  /** First recitable word of the line (v1.17); null when none. */
  firstWord: LineTapTarget | null;
}

export interface LineTapTarget {
  verseKey: string;
  /** Raw word position of the line's first recitable word. */
  position: number;
  /** Display keys of that word (for highlight identity). */
  keys: string[];
}

/**
 * The line's first recitable word: the first non-rosette entry with
 * display keys and a known raw position. Null for a line with no
 * recitable word (heading/Bismillah slots never reach here).
 */
export function firstRecitableWord(entries: LineTapEntry[]): LineTapTarget | null {
  for (const e of entries) {
    if (e.isEnd || e.keys.length === 0 || !(e.position >= 1)) continue;
    return { verseKey: e.verseKey, position: e.position, keys: [...e.keys] };
  }
  return null;
}

/** One Quran.com audio segment; fields may arrive as strings (as-Sudais). */
export type LineTapSegment = readonly [unknown, unknown, unknown, unknown];

export interface SegmentSeek {
  /**
   * exact: a segment starts at the tapped word.
   * earlier: no segment for the word; seek to the nearest earlier
   *   segment (the word sounds inside that passage).
   * start: segments exist but all start after the word; play the
   *   ayah from its start.
   * none: no usable segments for this reciter/ayah at all.
   */
  kind: 'exact' | 'earlier' | 'start' | 'none';
  /** Seek target inside the ayah MP3, ms. */
  startMs: number;
  /** Raw position of the segment actually seeked to, when any. */
  segmentPosition: number | null;
}

/** Normalise a segment list: numeric fields, finite, sorted by position. */
export function normaliseSegments(
  segments: readonly LineTapSegment[] | undefined | null,
): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (const seg of segments ?? []) {
    const [a, b, c, d] = seg.map((v) => Number(v));
    if (![a, b, c, d].every(Number.isFinite)) continue;
    if (b < 1 || c < 0 || d < c) continue;
    out.push([a, b, c, d]);
  }
  out.sort((x, y) => x[1] - y[1] || x[2] - y[2]);
  return out;
}

/** Where to seek in an ayah MP3 to start at raw word `position`. */
export function segmentSeekForPosition(
  segments: readonly LineTapSegment[] | undefined | null,
  position: number,
): SegmentSeek {
  const segs = normaliseSegments(segments);
  if (segs.length === 0 || !(position >= 1)) {
    return { kind: 'none', startMs: 0, segmentPosition: null };
  }
  let earlier: [number, number, number, number] | null = null;
  for (const seg of segs) {
    if (seg[1] === position) {
      return { kind: 'exact', startMs: seg[2], segmentPosition: seg[1] };
    }
    if (seg[1] < position) earlier = seg;
  }
  if (earlier) {
    return { kind: 'earlier', startMs: earlier[2], segmentPosition: earlier[1] };
  }
  return { kind: 'start', startMs: 0, segmentPosition: null };
}

/**
 * Honest limitation copy for a non-exact line start, or null when the
 * start was exact. The UI shows this instead of silently playing
 * from somewhere else.
 */
export function lineTapLimitationMessage(
  seek: SegmentSeek,
  verseKey: string,
  reciterName?: string,
): string | null {
  const who = reciterName ? ` for ${reciterName}` : '';
  if (seek.kind === 'exact') return null;
  if (seek.kind === 'earlier') {
    return `Exact word timing isn't available${who} for that line — playing from just before it in ayah ${verseKey}.`;
  }
  if (seek.kind === 'start') {
    return `Exact word timing isn't available${who} for that line — playing ayah ${verseKey} from its start.`;
  }
  return `Word timing isn't available${who} — playing ayah ${verseKey} from its start.`;
}
