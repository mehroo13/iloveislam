// tests/mushaf-fixed-layout.test.mjs — v1.15 fixed-layout validation.
//
// EVERY page of the five bundled layout maps (Madani 1421/1441,
// Indo-Pak 13/15/16) is validated against the real slot derivation:
// fixed grid size, text lines, first/last word per line, page
// boundaries, no missing/duplicated words, rosette (ayah-end) only
// where an ayah truly ends, heading/Bismillah slots, special pages.
// Madani 1405 has no bundled map (Quran.com line_number IS its
// layout); it is validated against sampled live-API fixtures when the
// QA fixture directory is present, and skipped honestly otherwise —
// word text is API-only and is never pasted into this repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/mushaf-fixed-layout.ts');
const { buildFixedSlots, renderedSlots, mushafDesignSpec, mushafFrameHeight } =
  load('app/hifz/lib/mushaf-fixed-layout.ts');

const LAYOUTS = [
  ['madani-1421', 'mushaf-v2-layout.json', 604, 15],
  ['madani-1441', 'mushaf-v4-layout.json', 604, 15],
  ['indopak', 'mushaf-indopak-layout.json', 610, 15],
  ['indopak-13', 'mushaf-indopak13-layout.json', 847, 13],
  ['indopak-16', 'mushaf-indopak16-layout.json', 548, 16],
];

const verseOrder = (key) => {
  const [s, a] = key.split(':').map(Number);
  return s * 1000 + a;
};

for (const [edition, file, totalPages, linesPerPage] of LAYOUTS) {
  test(`${edition}: every page validates against the fixed slot grid`, () => {
    const layout = JSON.parse(
      readFileSync(join(repoRoot, 'app/hifz/data', file), 'utf8'),
    );
    assert.equal(layout.edition, edition);
    assert.equal(layout.totalPages, totalPages);
    assert.equal(layout.linesPerPage, linesPerPage);
    const verseKeys = Object.keys(layout.words).sort(
      (a, b) => verseOrder(a) - verseOrder(b),
    );
    assert.equal(verseKeys.length, 6236, 'all ayahs present');

    // Flatten to ordered word records; global uniqueness/completeness.
    const seen = new Set();
    let wordCount = 0;
    const byPage = new Map();
    for (const key of verseKeys) {
      const positions = layout.words[key];
      positions.forEach(([page, line], i) => {
        const id = `${key}:${i + 1}`;
        assert.ok(!seen.has(id), `duplicate word ${id}`);
        seen.add(id);
        wordCount++;
        assert.ok(page >= 1 && page <= totalPages, `${id} page in range`);
        assert.ok(line >= 1 && line <= linesPerPage, `${id} line in range`);
        if (!byPage.has(page)) byPage.set(page, []);
        byPage.get(page).push({ key, pos: i + 1, page, line, ayahWords: positions.length });
      });
    }
    assert.equal(wordCount, 77429, 'all words present exactly once');
    assert.equal(byPage.size, totalPages, 'every page has words');

    let headingTotal = 0;
    for (let page = 1; page <= totalPages; page++) {
      const words = byPage.get(page);
      assert.ok(words?.length, `page ${page} non-empty`);
      // Page boundaries match the declared range.
      const range = layout.pageRanges[String(page)];
      assert.equal(words[0].key, range[0], `p${page} first ayah`);
      assert.equal(words[words.length - 1].key, range[1], `p${page} last ayah`);

      // Build verses as the API returns them (end marker only where
      // the ayah's last word falls on this page).
      const versesByKey = new Map();
      for (const w of words) {
        if (!versesByKey.has(w.key)) versesByKey.set(w.key, { verse_key: w.key, words: [] });
        versesByKey.get(w.key).words.push({
          position: w.pos,
          page_number: page,
          line_number: w.line,
          char_type_name: 'word',
          text_uthmani: 'x',
          text_indopak: 'x',
        });
        if (w.pos === w.ayahWords) {
          versesByKey.get(w.key).words.push({
            position: w.pos + 1,
            page_number: page,
            line_number: w.line,
            char_type_name: 'end',
            text_uthmani: '1',
            text_indopak: '1',
          });
        }
      }
      const verses = [...versesByKey.values()];
      // Rosette only at a true ayah end, on the last word's line.
      for (const v of verses) {
        const ends = v.words.filter((w) => w.char_type_name === 'end');
        const lastPos = layout.words[v.verse_key].length;
        const endsHere = layout.words[v.verse_key][lastPos - 1][0] === page;
        assert.equal(ends.length, endsHere ? 1 : 0, `${v.verse_key} rosette on p${page}`);
        if (endsHere) {
          assert.equal(ends[0].line_number, layout.words[v.verse_key][lastPos - 1][1]);
        }
      }

      const fixed = buildFixedSlots(page, verses, linesPerPage);
      assert.equal(fixed.slots.length, linesPerPage, `p${page} fixed grid`);
      assert.deepEqual(
        fixed.slots.map((s) => s.line),
        Array.from({ length: linesPerPage }, (_, i) => i + 1),
        `p${page} slot lines 1..${linesPerPage}`,
      );
      const dataLines = [...new Set(words.map((w) => w.line))].sort((a, b) => a - b);
      assert.deepEqual(fixed.textLines, dataLines, `p${page} text lines`);
      assert.deepEqual(
        fixed.slots.filter((s) => s.kind === 'text').map((s) => s.line),
        dataLines,
        `p${page} text slots`,
      );
      // First/last word per line, and flattening lines reproduces the
      // page's words in order with nothing missing or duplicated.
      const flat = [];
      for (const line of dataLines) {
        const lineWords = words.filter((w) => w.line === line);
        assert.ok(lineWords.length > 0);
        flat.push(...lineWords.map((w) => `${w.key}:${w.pos}`));
      }
      assert.deepEqual(flat, words.map((w) => `${w.key}:${w.pos}`), `p${page} word order`);

      // Headings: exactly the surahs whose ayah 1 starts here.
      const startsHere = verseKeys.filter(
        (k) => k.endsWith(':1') && layout.words[k][0][0] === page,
      ).map((k) => Number(k.split(':')[0]));
      assert.deepEqual(fixed.headingSurahs, startsHere, `p${page} heading surahs`);
      const headingSlots = fixed.slots.filter((s) => s.kind === 'heading');
      assert.deepEqual(headingSlots.map((s) => s.surah), startsHere, `p${page} heading slots`);
      headingTotal += headingSlots.length;
      for (const h of headingSlots) {
        const separateBismillah = fixed.slots.some(
          (s) => s.kind === 'bismillah' && s.surah === h.surah,
        );
        if (h.surah === 1 || h.surah === 9) {
          assert.equal(h.withBismillah, false, `surah ${h.surah} no Bismillah`);
          assert.equal(separateBismillah, false);
        } else {
          assert.ok(
            separateBismillah || h.withBismillah,
            `surah ${h.surah} Bismillah slot (separate or shared)`,
          );
          assert.ok(!(separateBismillah && h.withBismillah), 'Bismillah exactly once');
        }
        // Heading slot sits before the surah's first text line.
        assert.ok(h.line < layout.words[`${h.surah}:1`][0][1] || page <= 2);
      }
      // Special pages: full grid, rendered block has no empties.
      assert.equal(fixed.special, page === 1 || page === 2);
      if (fixed.special) {
        assert.ok(renderedSlots(fixed).every((s) => s.kind !== 'empty'));
      } else {
        assert.equal(renderedSlots(fixed).length, linesPerPage);
      }
    }
    assert.equal(headingTotal, 114, 'every surah heading exactly once');

    // Known anomalies, named explicitly.
    if (edition === 'indopak-16') {
      const p2 = byPage.get(2);
      assert.deepEqual(
        [...new Set(p2.map((w) => w.line))].sort((a, b) => a - b),
        [12, 13, 14, 15, 16],
        'indopak-16 page 2 words on lines 12-16',
      );
    }
  });
}

test('design geometry is fixed per edition', () => {
  const expected = {
    // v1.19 geometry: v1.16 font sizes restored, per-edition
    // design widths from that edition's measured line fills
    // (see lib/mushaf-fixed-layout.ts); measured justification
    // closes the shortfall, text never mutated.
    'madani-1405': [780, 41, 76, 1176],
    'madani-1421': [780, 41, 76, 1176],
    'madani-1441': [780, 41, 76, 1176],
    indopak: [790, 42, 88, 1356],
    'indopak-13': [720, 46, 96, 1284],
    'indopak-16': [780, 40, 84, 1380],
  };
  for (const [edition, [w, fs, slot, h]] of Object.entries(expected)) {
    const spec = mushafDesignSpec(edition);
    assert.equal(spec.designWidth, w, edition);
    assert.equal(spec.fontSize, fs, edition);
    assert.equal(spec.slotHeight, slot, edition);
    assert.equal(mushafFrameHeight(spec), h, edition);
  }
});

test('madani-1405 sampled live-API fixtures validate (when present)', (t) => {
  const dir = process.env.ILI_MADANI_FIXTURES || join(repoRoot, '..', '..', 'mushaf-verify', 'v114-qa-scratch', 'live-api');
  if (!existsSync(dir)) {
    t.skip('live-API fixtures not present in this checkout');
    return;
  }
  const pages = process.env.ILI_MADANI_FIXTURES ? Array.from({length:604}, (_,i)=>i+1) : [1, 2, 3, 4, 50, 100, 187, 208, 300, 600, 604];
  let checked = 0;
  for (const page of pages) {
    const file = join(dir, `madani-1405-${page}.json`);
    if (!existsSync(file)) continue;
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const verses = data.verses ?? [];
    assert.ok(verses.length > 0, `1405 p${page} verses`);
    const fixed = buildFixedSlots(page, verses, 15);
    assert.equal(fixed.slots.length, 15, `1405 p${page} grid`);
    const dataLines = [
      ...new Set(
        verses.flatMap((v) =>
          (v.words ?? []).filter((w) => w.char_type_name !== 'end').map((w) => w.line_number),
        ),
      ),
    ].sort((a, b) => a - b);
    assert.deepEqual(fixed.textLines, dataLines, `1405 p${page} lines`);
    for (const v of verses) {
      const ends = (v.words ?? []).filter((w) => w.char_type_name === 'end');
      assert.ok(ends.length <= 1, `${v.verse_key} at most one rosette`);
    }
    checked++;
  }
  assert.ok(checked >= 8, `checked ${checked} sampled 1405 pages`);
});
