// app/hifz/lib/reader-mistakes.ts — Phase 5: mistake identity for the
// reader.
//
// One mistake = one expected word the Tilawa checker confirmed as
// wrong (`wrong_word`) or missed (`omitted_word` / `skipped_passage`),
// or a word the final result marks 'wrong' / 'missed' because the
// reciter demonstrably went past it. The key is the DISPLAY key
// `surah:ayah:word` (1-based TOKEN index — the rendered spans are
// token-numbered), the same scheme as Phase 3 highlighting — so a
// mistake paints exactly the word it is about, never a neighbour.
// `word` itself is the engine's REF number (Uthmani spoken). The
// two numberings are translated at the session boundary
// (ReaderScreen displayKeyForRef, word-numbering fix 2026-11-30).
//
// Phase 6 (Testing Mode): a peek — tapping a blurred line/verse to
// reveal it during a test take — is also a mistake, kind `peek`.
// Its key is `peek:L{page}:{line}` (Madani page) or `peek:V{surah}:{ayah}`
// (text/translation views), `word` is 0 (a whole verse/line, not one
// word), and `display` is the first few words of the peeked text. A
// peek key never matches a word span, so it never paints a word red;
// it only shows in the Mistakes modal, the live count, the final
// score, and the saved session.
//
// HONESTY: Tilawa is a tracker, not a transcriber. It knows the
// expected word and that the user said something else (or skipped
// it), but it cannot supply the actual spoken word — the adapter
// never populates `heard` (lib/tilawa.ts). The UI therefore NEVER
// shows an invented "you said X": a wrong word says "something
// else", a missed word says "skipped". Only a real transcription
// engine (the pending FastConformer Tashkeel pass) can supply the
// spoken words, and it is not wired up — see the header of
// ReaderScreen's mistake handling.

/** The mistake kinds: word-level (Tilawa checker) + test-mode peek. */
export type ReaderMistakeType = 'wrong' | 'missed' | 'extra' | 'peek' | 'uncertain' | 'provisional' | 'tracking';

export interface ReaderMistake {
  /**
   * Display key `surah:ayah:word` (1-based TOKEN index in the ayah)
   * — the key of the span that renders the word, so the mistake
   * paints exactly the word it is about, never a neighbour — or a
   * peek key `peek:L{page}:{line}` / `peek:V{surah}:{ayah}`.
   * (Word-numbering fix, 2026-11-30: the key is TOKEN-numbered
   * because the rendered spans are; `word` below is the REF number.)
   */
  key: string;
  surah: number;
  ayah: number;
  /** 1-based REF word number inside the ayah (Uthmani spoken);
   *  0 for a peek (whole verse/line, not a single word). */
  word: number;
  /** Display form of the EXPECTED word (Uthmani, as rendered) — or,
   *  for a peek, the first few words of the peeked text. */
  display: string;
  type: ReaderMistakeType;
}

/** Info about a peeked line/verse, passed up from the page renderer
 *  so the reader can log the peek in the test-mode mistake list. */
export interface PeekInfo {
  surah: number;
  ayah: number;
  /** First few words of the peeked text, for the mistake row. */
  display: string;
}

/** Badge text for a mistake kind. */
export function mistakeTypeLabel(type: ReaderMistakeType): string {
  if (type === 'peek') return 'Peeked';
  // Phase 1 (mic upgrade): 'uncertain' is not a mistake — the checker
  // flagged the word and then doubted it. Neutral label, never "wrong".
  if (type === 'uncertain') return 'Not sure';
  // v1.17: a due omission, still owed — provisional, not a mistake yet.
  if (type === 'provisional') return 'Still owed';
  if (type === 'tracking') return 'Tracking';
  if (type === 'extra') return 'Extra word';
  return type === 'wrong' ? 'Wrong word' : 'Skipped word';
}

/** Translated badge text for a mistake kind (H-02, v1.7) — the
 *  reader's labels ("Wrong word" / "Skipped word") are different
 *  from the progress-taxonomy labels in MistakeAudioButton and
 *  must NOT be swapped for them. */
export function readerMistakeTypeLabelT(type: ReaderMistakeType, t: (key: string) => string): string {
  if (type === 'peek') return t('mistakes.labelPeeked');
  if (type === 'uncertain') return t('mistakes.labelNotSure');
  if (type === 'provisional') return t('mistakes.labelStillOwed');
  if (type === 'tracking') return t('studio.trackingBlue');
  if (type === 'extra') return t('mistakes.labelExtra');
  return type === 'wrong' ? t('mistakes.labelWrong') : t('mistakes.labelSkipped');
}

import { loadMistakes } from '../progress';
import { normalizeArabic } from './alignment';

/** Words the user has missed 2+ times (same rule MushafPageView's
 *  frequent marking uses): key `surah:ayah:normalisedWord`. A word
 *  missed once does not count — the threshold keeps one-off slips
 *  from painting the page. */
export function loadFrequentMistakeKeys(): ReadonlySet<string> {
  const counts = new Map<string, number>();
  try {
    for (const m of loadMistakes()) {
      const word = normalizeArabic(m.expected || m.word || '');
      if (!word || typeof m.surah !== 'number' || typeof m.ayah !== 'number') continue;
      const key = `${m.surah}:${m.ayah}:${word}`;
      counts.set(key, (counts.get(key) ?? 0) + Math.max(1, m.attempts || 1));
    }
  } catch {
    return new Set();
  }
  const frequent = new Set<string>();
  for (const [key, total] of counts) {
    if (total >= 2) frequent.add(key);
  }
  return frequent;
}

/** The mistake covering a display word, if any. A display word can
 *  cover two engine keys (base word + an attached pause mark, e.g.
 *  2:2 'رَيْبَ ۛ') — a mistake on either key marks the word. */
export function mistakeForKeys(
  keys: string[],
  mistakes: ReadonlyMap<string, ReaderMistake>,
): ReaderMistake | undefined {
  for (const k of keys) {
    const m = mistakes.get(k);
    if (m) return m;
  }
  return undefined;
}
