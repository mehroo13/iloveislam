// app/hifz/lib/reader-words.ts — word identity for Phase 3 highlighting.
//
// The reader's mic runs the Tilawa engine, whose WordRef is
// `surah:ayah:word` (1-based word index inside the ayah). The
// engine's numbering is REF: Uthmani SPOKEN words, pause-mark tokens
// EXCLUDED (proven 2026-11-30 by re-running tools/wordmap-probe.mjs
// with the display taken from the REF list: on real Alafasy audio
// for 2:2 the tracker locks onto 2:2:5 = فِيهِ, never onto the pause
// mark 'ۛ' — the old probe's TOKEN display made the same observation
// read as "the engine locked onto the pause mark", which was a
// display artefact, not what the engine counts).
//
// The page RENDERS words differently: cleanMushafUthmani() cleans each
// raw word, and pause-mark-only words merge into the previous display
// word. A display word can therefore cover TWO engine words (e.g.
// 'رَيْبَ ۛ' renders as one word 'رَيْبَۛ' but is engine tokens
// 'رَيْبَ' + 'ۛ'). This helper walks the raw words once and produces
// display entries carrying the engine word keys each covers, mirroring
// BOTH pipelines exactly — so a highlight lands on the word that was
// actually spoken, never a neighbour.
//
// KEY NUMBERING: display entries are TOKEN-numbered (whitespace
// tokens of the joined Uthmani text, pause marks included), while
// the engine speaks REF (spoken). The reader translates REF -> TOKEN
// at the session boundary (ReaderScreen displayKeyForRef, via
// lib/word-numbering.ts tokenIndexOfSpoken) — the keys in this file
// are display keys, not engine keys.

import { isNonSpokenToken, splitSpokenWords, splitWords } from './alignment';
import {
  cleanMushafIndopak,
  cleanMushafUthmani,
  isPauseMarkOnly,
  type MushafVerse,
  type MushafWord,
} from './fetch';
import type { QuranScript } from '../../quran/lib';

/** Key for one engine word: `surah:ayah:word`, word 1-based inside the
 *  ayah — the same scheme as the coach's liveWords and the adapter's
 *  WordEvent.word. NOTE (word-numbering fix, 2026-11-30): display
 *  keys built by this file are TOKEN-numbered; the engine speaks REF
 *  (spoken). Callers translating an engine word to a display key must
 *  go through ReaderScreen's displayKeyForRef, never this function
 *  with a REF number directly. */
export function readerWordKey(surah: number, ayah: number, word: number): string {
  return `${surah}:${ayah}:${word}`;
}

/**
 * TOKEN index (0-based) of raw word `position` (1-based) in a full
 * ayah's Uthmani text (v1.17 canonical identity).
 *
 * Display keys are TOKEN-numbered (pause-mark tokens included), but
 * a page only carries the words printed on it: an ayah continuing
 * from the previous page (e.g. Indo-Pak 13 p4, 2:13 words 18-19)
 * must keep the keys it had on the earlier page. Seeding the token
 * cursor from `position - 1` (the v1.16 fix) is exact only when no
 * pause-mark token precedes the split — each earlier "word ۚ" raw
 * word is TWO tokens, so the continuation keys then collided with
 * earlier words' keys and mic/audio/mistake highlights named the
 * wrong span. The raw word's first token is the position-th SPOKEN
 * token (pause marks ride after their word), so walk the full text
 * counting spoken tokens. Null when the text is absent/short —
 * callers fall back to `position - 1`.
 */
export function tokenIndexForRawPosition(
  fullUthmaniText: string | undefined | null,
  position: number,
): number | null {
  if (!fullUthmaniText || !(position >= 1)) return null;
  const tokens = splitWords(fullUthmaniText);
  let spoken = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (isNonSpokenToken(tokens[i].display)) continue;
    spoken++;
    if (spoken === position) return i;
  }
  return null;
}

/** Display key to light for each Quran.com audio segment of one verse.
 *  Returns one key per spoken word, in segment order: entry [i] is the
 *  key for the verse's (i+1)-th raw word — i.e. for the audio segment
 *  whose 1-based position is i+1.
 *
 *  WHY THIS EXISTS (2026-11-27): a Quran.com segment position counts
 *  RAW words — the verse's `words` entries, pause mark included in its
 *  word ('وَمُنذِرِينَ ۚ' is one word, position 6 of 18:56). The
 *  engine/display index counts WHITESPACE TOKENS — the same raw word
 *  is two tokens ('وَمُنذِرِينَ' + 'ۚ'), so every display key after
 *  such a word sits one higher than the segment position (two higher
 *  after a second one). The old audio highlight did
 *  `readerWordKey(surah, ayah, segmentPosition)` — treating a segment
 *  position as an engine index — so from the first pause-mark word on,
 *  the green word was the PREVIOUS word (18:56: segment 7 sounds
 *  'وَيُجَـٰدِلُ' while the span for 'وَمُنذِرِينَ' stayed green, and
 *  every later word lit its predecessor). This walks the raw words
 *  with the SAME cursor displayEntriesForLine uses (tokenCount per
 *  raw word) and returns each raw word's FIRST engine index — the key
 *  of the span that displays that word — so the segment and the span
 *  agree. The mic is untouched: its REF indices are translated to
 *  these TOKEN keys at the session boundary (ReaderScreen
 *  displayKeyForRef), never used as keys directly. */
export function audioDisplayKeys(verse: {
  verse_key: string;
  text_uthmani?: string;
  words?: { text_uthmani?: string; text?: string; char_type_name?: string; position?: number }[];
}): string[] {
  const [sidStr, ayahStr] = verse.verse_key.split(':');
  const sid = Number(sidStr);
  const ayahNum = Number(ayahStr);
  const keys: string[] = [];
  // v1.17: a page-subset verse (continuation ayah) seeds the token
  // cursor from the full ayah text, never restarts at 1 — otherwise
  // Listen highlighting and word-play named the ayah's first words
  // while the continuation words sounded. The returned array stays
  // indexed by (segment position - 1) for a full verse; for a subset
  // the caller maps by raw position, so pad to that index.
  const firstWord = (verse.words ?? []).find((w) => w.char_type_name !== 'end');
  const firstPos = firstWord?.position ?? 1;
  let cursor =
    firstPos > 1
      ? (tokenIndexForRawPosition(verse.text_uthmani, firstPos) ?? firstPos - 1)
      : 0;
  // v1.36: padding keys are TOKEN-correct too (pause-mark tokens
  // before the split counted) — plain positions made a pressed
  // word's token key match the NEXT segment's padded key.
  for (let i = 1; i < firstPos; i++) {
    const tok = tokenIndexForRawPosition(verse.text_uthmani, i);
    keys.push(readerWordKey(sid, ayahNum, (tok ?? i - 1) + 1));
  }
  for (const w of verse.words ?? []) {
    if (w.char_type_name === 'end') continue;
    // First engine index of this raw word; the pause mark riding in
    // its text (if any) is the following token(s) of the same word.
    keys.push(readerWordKey(sid, ayahNum, cursor + 1));
    // Fall back to the code-font `text` glyph when a payload carries
    // no per-word text_uthmani (a by_key/by_chapter call without
    // word_fields): it is one glyph per word entry, so the cursor
    // still advances one per word instead of collapsing every key
    // onto the first word — the silent failure the coach's Listen
    // lighting hit on 2026-11-27 (segKeys were ['1:7:1' × 9]).
    cursor += splitWords(w.text_uthmani ?? w.text ?? '').length;
  }
  return keys;
}

/** Display key to light for each Quran.com audio segment of one verse,
 *  in SPOKEN numbering: entry [i] is the key for the verse's (i+1)-th
 *  spoken word — the engine's numbering, not the raw-token numbering
 *  of audioDisplayKeys. Same walk, but the cursor advances only by
 *  spoken tokens (splitSpokenWords), so a pause-mark-only token inside
 *  a raw word ("وَمُنذِرِينَ ۚ", 18:56) does not shift every later
 *  segment's key. The coach uses this for its segKeys: its word list
 *  is the spoken list, and its chip playback looks a segment up by
 *  engine key. The reader keeps audioDisplayKeys — its display
 *  entries are token-numbered. A raw word with no spoken token at all
 *  still pushes a key (its predecessor's) so the segment↔key positions
 *  stay 1:1. */
export function audioSpokenKeys(verse: {
  verse_key: string;
  words?: { text_uthmani?: string; text?: string; char_type_name?: string; position?: number }[];
}): string[] {
  const [sidStr, ayahStr] = verse.verse_key.split(':');
  const sid = Number(sidStr);
  const ayahNum = Number(ayahStr);
  const keys: string[] = [];
  // v1.17 continuation seeding, as audioDisplayKeys: spoken rank of
  // raw word p is p-1 (pause marks ride inside raw words).
  const firstWord = (verse.words ?? []).find((w) => w.char_type_name !== 'end');
  const firstPos = firstWord?.position ?? 1;
  let cursor = firstPos > 1 ? firstPos - 1 : 0;
  for (let i = 1; i < firstPos; i++) keys.push(readerWordKey(sid, ayahNum, i));
  for (const w of verse.words ?? []) {
    if (w.char_type_name === 'end') continue;
    // First SPOKEN index of this raw word; a pause mark riding in its
    // text (if any) consumes no spoken index.
    keys.push(readerWordKey(sid, ayahNum, cursor + 1));
    // Without per-word text_uthmani (a payload fetched without
    // word_fields) the code-font `text` glyph must NOT go through
    // splitSpokenWords: normalizeArabic strips presentation forms, so
    // the glyph reads as non-spoken, the cursor never advances and
    // every key collapses onto the first word — the silent failure
    // the coach's Listen lighting hit on 2026-11-27 (segKeys were
    // ['1:7:1' × 9]). A word entry with no text_uthmani is one spoken
    // word: pause marks are never separate entries in this API's word
    // list, they ride inside a word's text.
    const uth = w.text_uthmani;
    cursor += uth !== undefined ? splitSpokenWords(uth).length : w.text ? 1 : 0;
  }
  return keys;
}

/** One rendered word: its display text plus the engine word keys it
 *  covers (usually one; two when a pause mark rides inside the raw
 *  word, e.g. 'رَيْبَ ۛ'). Rosette entries (ayah-end ornaments) have
 *  no keys. */
export interface ReaderDisplayEntry {
  text: string;
  isEnd: boolean;
  verseKey: string;
  keys: string[];
  /** Index of this entry's last raw word within its verse, counting
   *  non-end raw words in the order the caller feeds them (the
   *  fixed-layout engine feeds a whole page, line by line, so this
   *  is the page-local raw index the Listen activeWord highlight
   *  uses — a merged pause mark takes the mark's index, exactly as
   *  MushafPageFrame counted it). -1 for rosette entries. */
  verseWordIdx: number;
  /** Raw word position inside its verse (1-based; end marker =
   *  words+1). v1.16: maps the entry to its QPC glyph code /
   *  Nastaleeq token. 0 when the caller did not supply positions. */
  position: number;
}

/**
 * Build display entries for one ordered run of raw words (one Madani
 * line, or one whole ayah for the flowing views), carrying the engine
 * word keys each entry covers.
 *
 * `cursors` is the per-ayah engine-word cursor (0-based index to
 * continue from); it is advanced as words are consumed, so a caller
 * rendering one ayah across several lines passes the same map for
 * every line and the indices stay continuous. The map is mutated.
 *
 * Mirrors the display pipeline (clean + pause-mark-only merge into the
 * previous entry, same scope as the passed list) and the engine
 * tokenisation (splitWords on each raw word — equivalent to splitting
 * the joined text, since the join uses single spaces and the split
 * collapses whitespace). 'end' words pass through as rosette entries
 * with no keys and do not advance the cursor.
 *
 * SCRIPT (fourth refinement, 2026-11-25): `text` is the raw word in
 * the DISPLAY script; `keyText` (optional) is the same word in
 * Uthmani, used ONLY for the engine token count. The coach engine's
 * word list is built on Uthmani text, and Uthmani/Indo-Pak word
 * breaks differ, so counting tokens on Indo-Pak text could shift
 * every later highlight by one. Keys always count Uthmani tokens;
 * `clean` (default Uthmani) cleans the display text. */
export function displayEntriesForLine(
  words: {
    text: string;
    keyText?: string;
    isEnd: boolean;
    verseKey: string;
    position?: number;
    /** TOKEN cursor seed for a continuation word (v1.17): the token
     *  index of this raw word in the full ayah, from
     *  tokenIndexForRawPosition. Falls back to position - 1. */
    tokenSeed?: number;
  }[],
  cursors: Map<string, number>,
  clean: (text: string) => string = cleanMushafUthmani,
  rawCursors: Map<string, number> = new Map(),
): ReaderDisplayEntry[] {
  const entries: ReaderDisplayEntry[] = [];
  for (const w of words) {
    if (w.isEnd) {
      entries.push({ text: w.text, isEnd: true, verseKey: w.verseKey, keys: [], verseWordIdx: -1, position: w.position ?? 0 });
      continue;
    }
    // Page-continuation seeding (P0, 2026-12-15): an ayah split
    // across pages (e.g. Indo-Pak 13 p4, 2:13 words 18-19) must keep
    // its identity — cursors seeded from the raw word position, not
    // restarted at 1 on the continuation page. Without this the
    // continuation words carried ids/keys 2:13:1-2, so mic
    // highlight, mistakes and audio lit the wrong words.
    const seed = w.position && w.position > 1 ? w.position - 1 : 0;
    const verseWordIdx = rawCursors.get(w.verseKey) ?? seed;
    rawCursors.set(w.verseKey, verseWordIdx + 1);
    const [sidStr, ayahStr] = w.verseKey.split(':');
    const sid = Number(sidStr);
    const ayahNum = Number(ayahStr);
    // TOKEN seed (v1.17): pause-mark tokens before a page split make
    // position-1 undercount; the caller supplies the exact token
    // index from the full ayah text when it has it.
    const tokenSeed = w.tokenSeed !== undefined && w.tokenSeed >= 0 ? w.tokenSeed : seed;
    const cursor = cursors.get(w.verseKey) ?? tokenSeed;
    const tokenCount = splitWords(w.keyText ?? w.text).length;
    const keys: string[] = [];
    for (let i = 0; i < tokenCount; i++) {
      keys.push(readerWordKey(sid, ayahNum, cursor + i + 1));
    }
    cursors.set(w.verseKey, cursor + tokenCount);
    const text = clean(w.text);
    if (!text) continue;
    if (isPauseMarkOnly(text) && entries.length > 0) {
      entries[entries.length - 1].text += text;
      entries[entries.length - 1].keys.push(...keys);
      entries[entries.length - 1].verseWordIdx = verseWordIdx;
      continue;
    }
    entries.push({ text, isEnd: false, verseKey: w.verseKey, keys, verseWordIdx, position: w.position ?? 0 });
  }
  return entries;
}

/** Display words of one whole verse (flowing views): the same pipeline
 *  over the verse's words, so the merge scope is the ayah — exactly
 *  what versePlainText() did. 'end' words are skipped (no rosette
 *  here; the caller renders it separately).
 *
 *  SCRIPT: `script` selects the display text — 'indopak' renders the
 *  Indo-Pak word forms (cleaned with cleanMushafIndopak) while the
 *  engine keys still count Uthmani tokens (keyText), exactly as the
 *  Book reader does (displayEntriesForLine). So the mic's green
 *  highlighting and the red mistake marks land on the right word in
 *  either script. */
export function verseDisplayWords(
  verse: MushafVerse,
  script: QuranScript = 'uthmani',
): { text: string; keys: string[]; position: number }[] {
  const indopak = script === 'indopak';
  const entries = displayEntriesForLine(
    (verse.words ?? [])
      .filter((w) => w.char_type_name !== 'end')
      .map((w: MushafWord) => ({
        text: indopak ? (w.text_indopak ?? w.text_uthmani ?? '') : (w.text_uthmani ?? ''),
        keyText: w.text_uthmani ?? '',
        isEnd: false,
        verseKey: verse.verse_key,
        position: w.position,
        tokenSeed: w.position === verse.words[0]?.position && w.position > 1
          ? (verse.readerFirstToken ?? tokenIndexForRawPosition(verse.text_uthmani,w.position) ?? undefined)
          : undefined,
      })),
    new Map(),
    indopak ? cleanMushafIndopak : cleanMushafUthmani,
  );
  return entries.map((e) => ({ text: e.text, keys: e.keys, position: e.position }));
}
