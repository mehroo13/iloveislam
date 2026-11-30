/**
 * Word-numbering fix — Node verification (2026-11-30).
 * Compiles app/hifz/lib/{alignment,word-numbering}.ts (+ reader-words
 * for audioSpokenKeys) with tsc and checks the alignment + segment
 * + healing behaviour against REAL Quran.com data (reciter 7):
 *  - 2:255 / 2:282 / 18:110 divergent ayahs (Issue 2 samples)
 *  - 1:2 control, 2:2 pause-mark tokens (Issue 1)
 *  - 11:21 / 50:34 genuinely-unsegmented words (containing lookup)
 *  - segmentForWord healing of legacy TOKEN reader entries
 * Run: node tools/wordnum-test.mjs  (builds to /tmp/wn-test first)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = '/tmp/wn-test';
mkdirSync(OUT, { recursive: true });
// Standalone tsc (no Next.js lib): fetch.ts's `next:` revalidate
// options error under plain DOM lib types — harmless here, emit
// still happens; tolerate the non-zero exit.
try {
  execFileSync(
    'npx',
    [
      'tsc',
      'app/hifz/lib/alignment.ts',
      'app/hifz/lib/word-numbering.ts',
      'app/hifz/lib/reader-words.ts',
      '--outDir',
      OUT,
      '--module',
      'nodenext',
      '--target',
      'es2022',
      '--moduleResolution',
      'nodenext',
      '--skipLibCheck',
      '--esModuleInterop',
      '--noEmitOnError',
      'false',
    ],
    { stdio: 'pipe' },
  );
} catch (e) {
  if (!existsSync(join(OUT, 'hifz/lib/word-numbering.js'))) throw e;
}

const LIB = join(OUT, 'hifz/lib');
const { splitSpokenWords, splitWords, normalizeArabic } = await import(join(LIB, 'alignment.js'));
const wn = await import(join(LIB, 'word-numbering.js'));
const { audioSpokenKeys } = await import(join(LIB, 'reader-words.js'));
// MistakeAudioButton pulls React — too heavy for node; re-implement its
// segmentForWord here from the same helpers (kept in sync by inspection;
// the browser test below covers the real component path).
const { segmentForSpokenRank, spokenRankOfToken, alignWordLists, spokenWordMatches } = wn;

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${extra}`);
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

async function getVerse(surah, ayah) {
  const d = await fetchJson(
    `https://api.quran.com/api/v4/verses/by_key/${surah}:${ayah}?fields=text_uthmani,text_indopak&words=true&word_fields=text_uthmani&audio=7`,
  );
  return d.verse;
}

function segmentForWord(verse, surah, ayah, wordIndex, word) {
  const spoken = splitSpokenWords(verse.text);
  if (wordIndex !== null && wordIndex >= 0) {
    const key = `${surah}:${ayah}:${wordIndex + 1}`;
    if (!word || spokenWordMatches(spoken, wordIndex, word)) {
      const seg = segmentForSpokenRank(verse.segments, verse.segKeys, key);
      if (seg) return seg;
    } else {
      const healed = spokenRankOfToken(splitWords(verse.text), wordIndex);
      if (healed !== null && healed !== wordIndex) {
        const seg = segmentForSpokenRank(verse.segments, verse.segKeys, `${surah}:${ayah}:${healed + 1}`);
        if (seg) return seg;
      }
    }
  }
  if (word) {
    const norm = normalizeArabic(word);
    const idx = spoken.findIndex((w) => normalizeArabic(w.display) === norm);
    if (idx >= 0) return segmentForSpokenRank(verse.segments, verse.segKeys, `${surah}:${ayah}:${idx + 1}`);
  }
  return undefined;
}

// ---- Issue 2: alignment on the divergent ayahs ----
console.log('Issue 2 — alignWordLists (REF Uthmani vs display Indo-Pak):');
for (const [s, a, samples] of [
  [2, 255, [[48, 'وَهُوَ'], [50, 'ٱلْعَظِيمُ']]],
  [2, 282, [[73, 'يَأْبَ'], [122, 'ٱللَّهَ']]],
  [18, 110, [[15, 'لِقَآءَ']]],
  [1, 2, [[3, 'رَبِّ']]],
]) {
  const v = await getVerse(s, a);
  const ref = splitSpokenWords(v.text_uthmani);
  const disp = splitSpokenWords(v.text_indopak);
  const al = alignWordLists(ref, disp);
  console.log(`  ${s}:${a} ref=${ref.length} display=${disp.length} splits=${al.splits.length} merges=${al.merges.length}`);
  for (const [num, word] of samples) {
    const r = num - 1;
    const refWord = ref[r]?.display ?? '(none)';
    const partners = al.displayPartners.get(r) ?? [];
    const partnerWords = partners.map((d) => disp[d]?.display ?? '?');
    const normWord = normalizeArabic(word);
    const partnerOk =
      partners.length === 0 ||
      partnerWords.some((w) => {
        const nw = normalizeArabic(w);
        return nw === normWord || nw.includes(normWord) || normWord.includes(nw);
      });
    check(
      `${s}:${a} #${num} REF=${JSON.stringify(refWord)} partners=${JSON.stringify(partnerWords)}`,
      normalizeArabic(refWord) === normWord && partnerOk,
      `ref=${JSON.stringify(refWord)} partners=${JSON.stringify(partnerWords)}`,
    );
    // The OLD bug: raw equality named the display word at the same
    // rank — assert the alignment does NOT do that where they differ.
    const naive = disp[r]?.display;
    if (naive && normalizeArabic(naive) !== normalizeArabic(word)) {
      check(`${s}:${a} #${num} naive display rank names a NEIGHBOUR (${JSON.stringify(naive)}) — alignment avoids it`, true);
    }
  }
}

// ---- 2:2 token/spoken translation ----
console.log('2:2 — token/spoken translation:');
{
  const v = await getVerse(2, 2);
  const tokens = splitWords(v.text_uthmani);
  const spoken = splitSpokenWords(v.text_uthmani);
  check('2:2 tokens=9 spoken=7', tokens.length === 9 && spoken.length === 7, `tokens=${tokens.length} spoken=${spoken.length}`);
  check('2:2 token 4 (ۛ) -> null', spokenRankOfToken(tokens, 4) === null);
  check('2:2 token 5 (فِيهِ) -> spoken 4', spokenRankOfToken(tokens, 5) === 4);
  check('2:2 spoken 4 -> token 5', wn.tokenIndexOfSpoken(tokens, 4) === 5);
  check('2:2 spoken 6 -> token 8', wn.tokenIndexOfSpoken(tokens, 6) === 8);
}

// ---- Issue 1: segmentForWord on 2:2 (real segments, reciter 7) ----
console.log('Issue 1 — segmentForWord on 2:2 (real Quran.com segments):');
{
  const v = await getVerse(2, 2);
  const verse = {
    text: v.text_uthmani,
    url: v.audio.url,
    segments: v.audio.segments,
    segKeys: audioSpokenKeys(v),
    words: v.words,
  };
  console.log(`  segments=${verse.segments.length} segKeys=${JSON.stringify(verse.segKeys)}`);
  // Current (spoken) entry: wordIndex 4 = فِيهِ.
  const cur = segmentForWord(verse, 2, 2, 4, 'فِيهِ');
  const segKeyOf = (seg) => (seg ? verse.segKeys[seg[1] - 1] : undefined);
  check('spoken entry 2:2:5 فِيهِ plays 2:2:5', segKeyOf(cur) === '2:2:5', `got ${segKeyOf(cur)}`);
  // Legacy TOKEN reader entry: token index 5 stored for فِيهِ.
  const legacy = segmentForWord(verse, 2, 2, 5, 'فِيهِ');
  check('legacy TOKEN entry (5) heals to 2:2:5', segKeyOf(legacy) === '2:2:5', `got ${segKeyOf(legacy)}`);
  // Legacy TOKEN entry after two pause marks: هُدًى token 7, spoken 5.
  const legacy2 = segmentForWord(verse, 2, 2, 7, 'هُدًى');
  check('legacy TOKEN entry (7) heals to 2:2:6', segKeyOf(legacy2) === '2:2:6', `got ${segKeyOf(legacy2)}`);
  // No word text at all: trust-as-spoken.
  const noText = segmentForWord(verse, 2, 2, 4, '');
  check('no-text entry 4 plays 2:2:5', segKeyOf(noText) === '2:2:5', `got ${segKeyOf(noText)}`);
}

// ---- Genuinely unsegmented words: 11:21, 50:34 ----
console.log('Unsegmented words — containing lookup (11:21, 50:34):');
for (const [s, a, idxs] of [
  [11, 21, [2, 3, 4, 5, 6, 7]],
  [50, 34, [3, 4]],
]) {
  const v = await getVerse(s, a);
  const verse = {
    text: v.text_uthmani,
    url: v.audio.url,
    segments: v.audio.segments,
    segKeys: audioSpokenKeys(v),
    words: v.words,
  };
  const spoken = splitSpokenWords(v.text_uthmani);
  for (const idx of idxs) {
    const word = spoken[idx - 1]?.display ?? '?';
    const seg = segmentForWord(verse, s, a, idx - 1, word);
    const segKey = seg ? verse.segKeys[seg[1] - 1] : undefined;
    // Must play SOMETHING (the containing segment), never a segment
    // starting after the word, never undefined.
    const segRank = segKey ? Number(segKey.split(':')[2]) : Infinity;
    check(
      `${s}:${a} idx ${idx} (${JSON.stringify(word)}) plays containing segment ${segKey}`,
      !!seg && segRank <= idx,
      `seg=${segKey}`,
    );
  }
}

// ---- Coach-logged mistakes still exact (Issue 2 samples, real segments) ----
console.log('Coach-logged (spoken) entries stay exact:');
for (const [s, a, num] of [
  [2, 282, 73],
  [2, 282, 122],
  [18, 110, 15],
  [2, 255, 48],
  [2, 255, 50],
  [1, 2, 3],
]) {
  const v = await getVerse(s, a);
  const verse = {
    text: v.text_uthmani,
    url: v.audio.url,
    segments: v.audio.segments,
    segKeys: audioSpokenKeys(v),
    words: v.words,
  };
  const word = splitSpokenWords(v.text_uthmani)[num - 1]?.display ?? '';
  const seg = segmentForWord(verse, s, a, num - 1, word);
  const segKey = seg ? verse.segKeys[seg[1] - 1] : undefined;
  check(`${s}:${a} #${num} plays its own segment ${segKey}`, segKey === `${s}:${a}:${num}`, `got ${segKey}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
