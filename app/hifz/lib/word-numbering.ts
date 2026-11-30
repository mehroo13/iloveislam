/**
 * app/hifz/lib/word-numbering.ts — the ONE shared word-numbering
 * conversion point (2026-11-30, word-numbering fix).
 *
 * THE THREE NUMBERINGS (see also lib/alignment.ts):
 *  - REF: Tilawa's own word number — 1-based, Uthmani SPOKEN words,
 *    pause-mark tokens EXCLUDED. Proven 2026-11-30 by re-running
 *    tools/wordmap-probe.mjs with the display taken from the REF
 *    (spoken) list: on real Alafasy audio for 2:2 the tracker locks
 *    onto 2:2:5 = فِيهِ, never onto the pause mark 'ۛ' — the old
 *    probe's TOKEN display made the same observation read as "the
 *    engine locked onto the pause mark". 1:7 = 9 words, 2:2 = 7,
 *    18:56 = 18.
 *  - SPOKEN: 0-based rank in a script's spoken-word list (whitespace
 *    tokens minus non-spoken tokens). Script-relative: Uthmani and
 *    Indo-Pak spoken lists agree in count for many ayahs but DIFFER
 *    where word boundaries differ (2:255: 50 REF vs 51 Indo-Pak
 *    spoken; 2:282: 128 vs 131; 18:110: 24 vs 21).
 *  - TOKEN: 0-based index in splitWords(text) — raw whitespace
 *    split, pause-mark tokens INCLUDED (2:2 = 9 tokens).
 *
 * RULE: downstream of lib/tilawa.ts, every word number is a REF
 * number (1-based Uthmani spoken) or a 0-based SPOKEN rank derived
 * from it. TOKEN numbering never leaves this module — except for
 * the reader's display keys (lib/reader-words.ts), which are
 * token-numbered by construction and translated at the reader
 * boundary with tokenIndexOfSpoken().
 *
 * CANONICAL STORED NUMBERING: MistakeEntry.wordIndex is the
 * 0-based Uthmani SPOKEN rank (REF - 1) and MistakeEntry.word is
 * the Uthmani word. Legacy entries (reader TOKEN, coach Indo-Pak
 * spoken, TestClient TOKEN Indo-Pak) are healed, never rewritten,
 * by the trust-as-spoken-first / retry-as-token / text-match
 * heuristic in MistakeAudioButton.segmentForWord.
 *
 * Pure functions, no browser APIs: safe to import from client
 * components, server components and Node test scripts alike.
 */

import {
  isNonSpokenToken,
  normalizeArabic,
  splitSpokenWords,
  splitWords,
  substitutionCost,
  type RefWord,
} from './alignment';

/** Branded ranks so a bare `number` can never silently cross a boundary. */
/** 1-based Uthmani spoken (= engine WordRef.word). */
export type RefWordNum = number & { readonly __brand: 'ref1' };
/** 0-based, script-relative spoken rank. */
export type SpokenRank = number & { readonly __brand: 'spoken0' };
/** 0-based splitWords index (pause marks included). */
export type TokenIndex = number & { readonly __brand: 'token0' };

/**
 * REF -> display-spoken alignment between two complete word lists.
 *
 * Sequence alignment (Needleman-Wunsch) over normalizeArabic forms,
 * substitution cost from alignment.ts; NO duplicate collapse, NO
 * not-reached semantics (both lists are complete references, unlike
 * alignRecitation's recognised-words input). Splits/merges are
 * first-class results: a REF word with no 1:1 partner yields null
 * in the 1:1 maps, and its partner set (the display words it
 * realises as, or the REF words a display word realises) is in
 * displayPartners / refPartners. Callers must show the REF
 * (Uthmani) word when there is no 1:1 partner, never a neighbour.
 */
export interface WordAlignment {
  /** Ref 0-based rank -> display spoken rank, or null (split/merge, no 1:1 partner). */
  refToSpoken: Map<number, number | null>;
  /** Display spoken rank -> ref 0-based rank, or null. */
  spokenToRef: Map<number, number | null>;
  /** Display spoken rank -> the REF ranks it realises (partner set). */
  refPartners: Map<number, number[]>;
  /** Ref 0-based rank -> the display spoken ranks realising it (partner set). */
  displayPartners: Map<number, number[]>;
  /** One REF word realised as 0 or 2+ display words (e.g. 2:255 #48 وَهُوَ -> وَ + هُوَ). */
  splits: { ref: number; spoken: number[] }[];
  /** One display word realised from 2+ REF words (e.g. 18:110 merges). */
  merges: { spoken: number; ref: number[] }[];
}

export function alignWordLists(
  ref: RefWord[],
  spoken: RefWord[],
): WordAlignment {
  const m = ref.length;
  const n = spoken.length;
  const refToSpoken = new Map<number, number | null>();
  const spokenToRef = new Map<number, number | null>();
  const refPartners = new Map<number, number[]>();
  const displayPartners = new Map<number, number[]>();
  for (let i = 0; i < m; i++) {
    refToSpoken.set(i, null);
    displayPartners.set(i, []);
  }
  for (let j = 0; j < n; j++) {
    spokenToRef.set(j, null);
    refPartners.set(j, []);
  }
  if (m === 0 || n === 0) {
    return { refToSpoken, spokenToRef, refPartners, displayPartners, splits: [], merges: [] };
  }

  // Needleman-Wunsch. Deletion cost mirrors alignment.ts (long words
  // anchor); insertion stays flat. Ties prefer the diagonal, so a
  // near-identical pair stays a 1:1 partner instead of a gap pair.
  const delCost = (w: string): number => (w.length >= 5 ? 1.5 : 1);
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  const back: ('diag' | 'up' | 'left')[][] = Array.from({ length: m + 1 }, () =>
    new Array<'diag' | 'up' | 'left'>(n + 1).fill('diag'),
  );
  for (let i = 1; i <= m; i++) {
    dp[i][0] = dp[i - 1][0] + delCost(ref[i - 1].normalised);
    back[i][0] = 'up';
  }
  for (let j = 1; j <= n; j++) {
    dp[0][j] = dp[0][j - 1] + 1;
    back[0][j] = 'left';
  }
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const sub = dp[i - 1][j - 1] + substitutionCost(ref[i - 1].normalised, spoken[j - 1].normalised);
      const del = dp[i - 1][j] + delCost(ref[i - 1].normalised);
      const ins = dp[i][j - 1] + 1;
      if (sub <= del && sub <= ins) {
        dp[i][j] = sub;
        back[i][j] = 'diag';
      } else if (del <= ins) {
        dp[i][j] = del;
        back[i][j] = 'up';
      } else {
        dp[i][j] = ins;
        back[i][j] = 'left';
      }
    }
  }

  // Trace back: 1:1 pairs, unpaired REF words (deletions) and
  // unpaired display words (insertions).
  const pairs: [number, number][] = [];
  const unpairedRef: number[] = [];
  const unpairedSpoken: number[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    const step = back[i][j];
    if (i > 0 && j > 0 && step === 'diag') {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (i > 0 && (j === 0 || step === 'up')) {
      unpairedRef.push(i - 1);
      i--;
    } else {
      unpairedSpoken.push(j - 1);
      j--;
    }
  }
  pairs.reverse();
  unpairedRef.reverse();
  unpairedSpoken.reverse();

  const pairedRef = new Set(pairs.map(([r]) => r));
  const pairedSpoken = new Set(pairs.map(([, s]) => s));
  for (const [r, s] of pairs) {
    refToSpoken.set(r, s);
    spokenToRef.set(s, r);
    refPartners.get(s)!.push(r);
    displayPartners.get(r)!.push(s);
  }

  // Attach each unpaired word to its nearest PAIRED neighbour, so a
  // split/merge becomes a partner set instead of a hole. Attach by
  // CONTENT, not by raw index distance (the lists are shifted past a
  // split, so index distance picks the wrong neighbour — 2:255's
  // split وَهُوَ -> وَ + هُوَ attached the stray وَ to the previous
  // REF word by distance): the neighbour whose normalised form is
  // closest, with a containment bonus (a split half is contained in
  // its REF word; a merged display token contains its REF words).
  // Only attach on a real resemblance (cost <= 0.5); a word with no
  // resembling neighbour keeps an empty partner set, and the UI shows
  // the REF word rather than a neighbour.
  const attachCost = (a: string, b: string): number => {
    if (a === b) return 0;
    if (a.length > 0 && b.length > 0 && (a.includes(b) || b.includes(a))) return 0.25;
    return substitutionCost(a, b);
  };
  const nearestPairedByContent = (
    idx: number,
    paired: Set<number>,
    own: RefWord[],
    other: RefWord[],
  ): number | null => {
    let best: number | null = null;
    let bestCost = Infinity;
    // Neighbouring pairs only: the unpaired word sits between two
    // pairs in alignment order (or at an end, next to one) — or at
    // the SAME index as its owning pair (a split's first half, whose
    // REF word paired with the second half). d starts at 0.
    const candidates: number[] = [];
    for (let d = 0; d <= own.length; d++) {
      if (paired.has(idx - d)) candidates.push(idx - d);
      if (d > 0 && paired.has(idx + d)) candidates.push(idx + d);
      if (candidates.length >= 2) break;
    }
    for (const c of candidates) {
      const cost = attachCost(own[idx].normalised, other[c].normalised);
      if (cost < bestCost) {
        bestCost = cost;
        best = c;
      }
    }
    return bestCost <= 0.5 ? best : null;
  };
  for (const s of unpairedSpoken) {
    const r = nearestPairedByContent(s, pairedRef, spoken, ref);
    if (r === null) continue;
    // The display word belongs to REF r's partner set; REF r keeps
    // its 1:1 partner (null when it has none) — the set is what the
    // UI highlights.
    refPartners.get(s)!.push(r);
    if (!displayPartners.get(r)!.includes(s)) displayPartners.get(r)!.push(s);
  }
  for (const r of unpairedRef) {
    const s = nearestPairedByContent(r, pairedSpoken, ref, spoken);
    if (s === null) continue;
    displayPartners.get(r)!.push(s);
    if (!refPartners.get(s)!.includes(r)) refPartners.get(s)!.push(r);
  }
  // Keep partner sets in order.
  for (const list of [...refPartners.values(), ...displayPartners.values()]) list.sort((a, b) => a - b);

  const splits = [...displayPartners.entries()]
    .filter(([, ss]) => ss.length !== 1)
    .map(([r, ss]) => ({ ref: r, spoken: ss }));
  const merges = [...refPartners.entries()]
    .filter(([, rs]) => rs.length > 1)
    .map(([s, rs]) => ({ spoken: s, ref: rs }));
  return { refToSpoken, spokenToRef, refPartners, displayPartners, splits, merges };
}

/**
 * TOKEN -> SPOKEN translation for already-stored reader mistakes.
 * `tokens` is splitWords(uthmaniText) for the ayah; counts spoken
 * tokens strictly before `tokenIndex`. Returns null when the token
 * itself is non-spoken (a stored pause-mark "word" has no spoken
 * rank) or the index is out of range.
 */
export function spokenRankOfToken(tokens: RefWord[], tokenIndex: number): number | null {
  if (!Number.isInteger(tokenIndex) || tokenIndex < 0 || tokenIndex >= tokens.length) return null;
  if (isNonSpokenToken(tokens[tokenIndex].display)) return null;
  let rank = 0;
  for (let k = 0; k < tokenIndex; k++) {
    if (!isNonSpokenToken(tokens[k].display)) rank++;
  }
  return rank;
}

/**
 * SPOKEN -> TOKEN (inverse, for display-key mapping only — the
 * reader's display entries are token-numbered). Returns null when
 * the spoken rank is out of range.
 */
export function tokenIndexOfSpoken(tokens: RefWord[], spokenRank: number): number | null {
  if (!Number.isInteger(spokenRank) || spokenRank < 0) return null;
  let rank = -1;
  for (let k = 0; k < tokens.length; k++) {
    if (isNonSpokenToken(tokens[k].display)) continue;
    rank++;
    if (rank === spokenRank) return k;
  }
  return null;
}

/** One Quran.com audio segment: [wordIndex0, wordPosition1, startMs, endMs]. */
export type WordAudioSegment = [number, number, number, number];

/**
 * Segment lookup replacing BOTH blind positional fallbacks
 * (MistakeAudioButton.tsx:333, RecitationCoach.tsx:1033).
 *  1. Exact: the segment whose segKeys[s[1]-1] === key.
 *  2. Containing/preceding: the segment with the greatest spoken
 *     rank below the word's rank — i.e. the segment sounding at the
 *     word's position. This is what makes the genuinely-unsegmented
 *     words audible (they live inside a merged segment: 11:21 words
 *     2-7 and 50:34 words 3-4 share one segment) — the caller plays
 *     from its startMs to its endMs, i.e. the passage around the
 *     word, and must say so honestly in the UI.
 *  3. Never: a segment starting after the word; never invent audio.
 *     Returns undefined -> the existing honest `none` state.
 */
export function segmentForSpokenRank(
  segments: WordAudioSegment[],
  segKeys: string[],
  key: string,
): WordAudioSegment | undefined {
  if (segments.length === 0) return undefined;
  const exact = segments.find((s) => segKeys[s[1] - 1] === key);
  if (exact) return exact;
  const targetRank = Number(key.split(':')[2]);
  if (!Number.isFinite(targetRank)) return undefined;
  let best: WordAudioSegment | undefined;
  let bestRank = -Infinity;
  let maxRank = -Infinity;
  for (const s of segments) {
    const k = segKeys[s[1] - 1];
    if (!k) continue;
    const rank = Number(k.split(':')[2]);
    if (!Number.isFinite(rank)) continue;
    if (rank > maxRank) maxRank = rank;
    if (rank < targetRank && rank > bestRank) {
      bestRank = rank;
      best = s;
    }
  }
  // A rank beyond every segment is not a word in this ayah — do not
  // play the last word for a bogus rank.
  if (targetRank > maxRank + 1) return undefined;
  return best;
}

/** True when `seg` is the word's own segment (exact segKeys hit), not a containing/preceding one. */
export function isExactSegment(
  segments: WordAudioSegment[],
  segKeys: string[],
  key: string,
  seg: WordAudioSegment,
): boolean {
  return segKeys[seg[1] - 1] === key;
}

/**
 * The REF (Uthmani spoken) word list for one ayah text, and the
 * display spoken list for the same ayah in another script — the two
 * inputs every alignment site needs, from the texts the callers
 * already fetch. `uthmaniText` falls back to `text` when absent.
 */
export function refAndDisplayLists(
  text: string,
  uthmaniText?: string,
): { ref: RefWord[]; display: RefWord[] } {
  const refText = uthmaniText ?? text;
  return {
    ref: splitSpokenWords(refText),
    display: splitSpokenWords(text),
  };
}

/** Normalised match of `word` against the spoken word at `rank`, or false when out of range. */
export function spokenWordMatches(spoken: RefWord[], rank: number, word: string): boolean {
  if (!word || rank < 0 || rank >= spoken.length) return false;
  return normalizeArabic(spoken[rank].display) === normalizeArabic(word);
}
