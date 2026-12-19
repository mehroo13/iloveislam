// tests/kashida-cache.test.mjs — v1.19 measured justification.
//
// v1.16 filled lines by inserting tatweel into the DOM text;
// v1.17 removed all fill and shrank the fonts (ragged, rejected).
// v1.19 justifies by presentation only: bounded CSS word-spacing
// + bounded whole-line horizontal scale, measured per line.
// Canonical text is never mutated. These tests lock that in with
// a minimal DOM shim: text byte-identical after any number of
// runs, presentation within caps, printed-short lines centre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTs } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/kashida.ts');
const {
  TATWEEL, stripTatweel, lineAlignment, fillMushafFrame,
  planJustification, countGaps,
  MAX_WORD_SPACING_EM, MIN_LINE_SCALE_X, MAX_LINE_SCALE_X,
} = load('app/hifz/lib/kashida.ts');

test('lineAlignment: only printed-short lines centre', () => {
  assert.equal(lineAlignment(true), 'center');
  assert.equal(lineAlignment(false), 'start');
});

test('stripTatweel is a comparison aid only', () => {
  assert.equal(stripTatweel(`a${TATWEEL}b`), 'ab');
  assert.equal(stripTatweel('abc'), 'abc');
});

// Minimal document for the off-screen measurement clone: natural
// width is stubbed at 18px per character.
globalThis.document = {
  body: { appendChild() {} },
};

function shimLine(text, { short = false, stale = false } = {}) {
  const line = {
    dataset: { baseFontSize: '41', ...(short ? { shortLine: '1' } : {}) },
    style: stale
      ? { wordSpacing: '9px', letterSpacing: '1px', fontSize: '33px' }
      : {},
    textContent: text,
    clientWidth: 748,
    querySelectorAll: () => [],
    cloneNode() {
      return {
        style: {},
        getBoundingClientRect: () => ({ width: [...text].length * 18 }),
        remove() {},
      };
    },
  };
  return line;
}

function shimFrame(lines) {
  return { querySelectorAll: (sel) => (sel === 'p.mushaf-line' ? lines : []) };
}

test('fillMushafFrame never mutates text, however often it runs', () => {
  const texts = [
    'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ',
    `مَ${TATWEEL}الِكِ يَوْمِ الدِّينِ`, // pre-existing tatweel preserved
    'short final line',
  ];
  const lines = texts.map((t, i) => shimLine(t, { short: i === 2, stale: true }));
  const frame = shimFrame(lines);
  for (let run = 0; run < 5; run++) fillMushafFrame(frame);
  lines.forEach((line, i) => {
    assert.equal(line.textContent, texts[i], 'canonical text byte-identical');
    const ws = line.style.wordSpacing === '' ? 0 : parseFloat(line.style.wordSpacing);
    assert.ok(ws >= 0 && ws <= MAX_WORD_SPACING_EM * 41 + 0.01, `word-spacing bounded: ${ws}`);
    assert.equal(line.style.letterSpacing, '', 'no letter separation');
    assert.equal(line.style.fontSize, '41px', 'font size never scaled per line');
    const m = /scaleX\(([\d.]+)\)/.exec(line.style.transform || '');
    if (m) {
      const sx = Number(m[1]);
      assert.ok(sx >= MIN_LINE_SCALE_X && sx <= MAX_LINE_SCALE_X, `scaleX bounded: ${sx}`);
    }
  });
  assert.equal(lines[0].style.textAlign, 'start');
  assert.equal(lines[0].style.textAlignLast, 'start');
  assert.equal(lines[2].style.textAlign, 'center', 'printed-short line centres');
  assert.equal(lines[2].style.textAlignLast, 'center');
});

test('fillMushafFrame is defensive on a broken root', () => {
  assert.doesNotThrow(() => fillMushafFrame({ querySelectorAll: () => { throw new Error('x'); } }));
  assert.doesNotThrow(() => fillMushafFrame(shimFrame([])));
});
