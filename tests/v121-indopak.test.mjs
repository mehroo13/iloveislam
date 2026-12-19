// tests/v121-indopak.test.mjs — v1.21 Indo-Pak truncation fix.
// Corpus: tests/fixtures/nastaleeq-corpus.json.gz.b64 — canonical
// Quran.com v4 text_indopak_nastaleeq for all 6,236 verses
// (fetched 2026-12-16 for the v1.21 audit) + canonical word counts
// + indices of canonical words containing a space.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/indopak-nastaleeq.ts');
const nast = load('app/hifz/lib/indopak-nastaleeq.ts');

const corpus = JSON.parse(
  gunzipSync(
    Buffer.from(
      readFileSync(join(repoRoot, 'tests/fixtures/nastaleeq-corpus.json.gz.b64'), 'utf8'),
      'base64',
    ),
  ).toString('utf8'),
);

function aligned(i) {
  const canon = Array.from({ length: corpus.c[i] }, (_, j) =>
    corpus.s[i].includes(j) ? 'بَ عَ' : 'بَ',
  );
  return nast.alignNastaleeqTokens(
    nast.splitNastaleeqVerse(corpus.t[i]),
    corpus.c[i],
    canon,
  );
}
const idxOf = (key) => corpus.keys.indexOf(key);
const displayed = (tokens, i) =>
  i === tokens.length - 1 ? nast.splitEndMarker(tokens[i]).word : tokens[i];

test('corpus: all 6,236 verses align, 77,429 words, none empty, displayed == source', () => {
  assert.equal(corpus.keys.length, 6236);
  let words = 0;
  let puaWords = 0;
  for (let i = 0; i < corpus.keys.length; i++) {
    const tokens = aligned(i);
    assert.ok(tokens, `${corpus.keys[i]} must align (no fallback)`);
    assert.equal(tokens.length, corpus.c[i], corpus.keys[i]);
    words += tokens.length;
    for (let j = 0; j < tokens.length; j++) {
      const disp = displayed(tokens, j);
      assert.ok(disp.trim().length > 0, `${corpus.keys[i]}:${j + 1} displayed empty`);
      if (/[\uE000-\uF8FF]/.test(tokens[j])) puaWords++;
      if (j < tokens.length - 1) {
        assert.equal(disp, tokens[j], `${corpus.keys[i]}:${j + 1} truncated`);
      } else {
        const { word, marker } = nast.splitEndMarker(tokens[j]);
        assert.equal([...marker].length, 1, `${corpus.keys[i]} marker is one PUA char`);
        assert.ok(/[\uE000-\uF8FF]/.test(marker), `${corpus.keys[i]} marker PUA`);
        // Word + marker together carry every non-space source char.
        const sort = (s) => [...s.replace(/\s+/g, '')].sort().join('');
        assert.equal(sort(word + marker), sort(tokens[j]), `${corpus.keys[i]} last word`);
      }
    }
  }
  assert.equal(words, 77429);
  assert.ok(puaWords > 800, `PUA-bearing words exercised: ${puaWords}`);
});

test('18:5:7 لِآبَائِهِمْ displays in full (Mehran report)', () => {
  const tokens = aligned(idxOf('18:5'));
  assert.equal(displayed(tokens, 6), tokens[6]);
  assert.ok(tokens[6].includes('\uF64B'), 'in-word PUA glyph kept');
  assert.ok([...tokens[6]].length > 8, 'letters after the glyph kept');
});

test('4:37:1 and 2:178:13 keep leading/in-word PUA glyphs', () => {
  const a = aligned(idxOf('4:37'));
  assert.ok(displayed(a, 0).startsWith('\uF61F'));
  assert.ok(displayed(a, 0).length > 1, 'not empty');
  const b = aligned(idxOf('2:178'));
  assert.ok(displayed(b, 12).includes('\uF664'), 'نثى glyph kept');
});

test('splitEndMarker: trailing only, 22:77 mark stays with word', () => {
  const t = aligned(idxOf('22:77'));
  const { word, marker } = nast.splitEndMarker(t[t.length - 1]);
  assert.equal(marker, '\uF693');
  assert.ok(word.endsWith('\u06DF'), 'trailing mark stays with the word');
  // In-word PUA with letters after it is never a marker.
  const mid = nast.splitEndMarker('لِاٰ\uF64Bبَآىِٕهِمْ');
  assert.equal(mid.marker, '');
  assert.equal(mid.word, 'لِاٰ\uF64Bبَآىِٕهِمْ');
  // PP ending: glyph + marker — only the final PUA splits off.
  const pp = nast.splitEndMarker('بِمُؤْمِنِیْنَ ۟ۘ\uF652\uF507');
  assert.equal(pp.marker, '\uF507');
  assert.ok(pp.word.includes('\uF652'));
});

test('7 former fallback verses align deterministically', () => {
  for (const key of ['2:181', '8:6', '13:37', '18:19', '37:130', '72:16', '73:20']) {
    const tokens = aligned(idxOf(key));
    assert.ok(tokens, key);
    assert.equal(tokens.length, corpus.c[idxOf(key)], key);
  }
  // 73:20 ثُلُثَيِ is the lone PUA glyph token at position 8.
  assert.equal(aligned(idxOf('73:20'))[7], '\uF666');
  // 18:19 وَلْيَتَلَطَّفْ glyph at position 34.
  assert.equal(aligned(idxOf('18:19'))[33], '\uF658');
  // Mismatch with no deterministic repair still falls back (null).
  assert.equal(nast.alignNastaleeqTokens(['a', 'b'], 3, ['x', 'x', 'x']), null);
  assert.equal(nast.alignNastaleeqTokens(['a', 'b', 'c'], 2, ['x', 'x']), null);
});

test('MushafFixedPage applies splitEndMarker only to the last token', () => {
  const src = readFileSync(
    join(repoRoot, 'app/hifz/components/MushafFixedPage.tsx'),
    'utf8',
  );
  assert.ok(src.includes('g.position === nastTokens.length'));
  assert.ok(!src.includes('content = splitEndMarker(nastToken).word;'));
});
