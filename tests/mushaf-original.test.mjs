// tests/mushaf-original.test.mjs — mushaf editions guard (v1.14).
//
// v1.19: the Mushaf Type selector lists all six editions (Madani
// 1405/1421/1441 + Indo-Pak Qudratullah 15 + Taj 13/16) with
// truthful name/script/lines/pages previews. Lines per page also
// remains a Settings option: default 15 for every script; 13/16
// are the genuine QUL Indo-Pak prints (847/548 pages); Madani is
// real 15 only, never reflowed. The removed
// 9-line format normalises to Indo-Pak 15. Every layout is
// complete: all 6,236 ayahs / 77,429 words, monotonic pages, exact
// page ranges, line numbers within the printed format.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, readI18nSource } from './helpers.mjs';

const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const SELECTOR = [
  { id: 'madani-1405', totalPages: 604, file: null, lines: 15 },
  { id: 'madani-1421', totalPages: 604, file: 'mushaf-v2-layout.json', lines: 15 },
  { id: 'madani-1441', totalPages: 604, file: 'mushaf-v4-layout.json', lines: 15 },
  { id: 'indopak', totalPages: 610, file: 'mushaf-indopak-layout.json', lines: 15 },
];
const LINE_FORMATS = [
  { id: 'indopak-13', totalPages: 847, file: 'mushaf-indopak13-layout.json', lines: 13 },
  { id: 'indopak-16', totalPages: 548, file: 'mushaf-indopak16-layout.json', lines: 16 },
];
const ALL = [...SELECTOR, ...LINE_FORMATS];
const vt = (key) => key.split(':').map(Number);
const cmpVerse = (a, b) => {
  const [as, aa] = vt(a);
  const [bs, ba] = vt(b);
  return as - bs || aa - ba;
};

test('selector contains all six editions with correct labels (v1.19)', () => {
  const src = read('app/hifz/lib/mushaf-edition.ts');
  for (const ed of ALL) {
    assert.ok(src.includes(`id: '${ed.id}'`), ed.id);
    assert.ok(src.includes(`totalPages: ${ed.totalPages}`), ed.id);
  }
  // Truthful script labels: Indo-Pak renders Nastaleeq, never Naskh.
  assert.ok(!src.includes('(Naskh)'), 'no incorrect Naskh label');
  assert.ok(src.includes('Indo-Pak Qudratullah (Nastaleeq)'));
  assert.ok(src.includes('Indo-Pak Taj Company (Nastaleeq)'));
  assert.ok(src.includes("linesKey: 'rb.mushafType.lines13'"));
  assert.ok(src.includes("linesKey: 'rb.mushafType.lines16'"));
  assert.ok(src.includes('DEFAULT_MUSHAF_LINES: MushafLinesPerPage = 15'));
  const type = read('app/hifz/components/MushafTypeScreen.tsx');
  assert.ok(type.includes('t(ed.linesKey)'), 'per-edition line count label');
  assert.ok(!type.includes('settings-lines'), 'no lines option in mushaf selector');
});

test('13/16 are real Indo-Pak formats in Settings and previews; 9 stays removed', () => {
  assert.ok(!existsSync(join(repoRoot, 'app/hifz/data/mushaf-indopak9-layout.json')));
  const ranges = readJson('app/hifz/data/mushaf-page-ranges.json');
  const surah = readJson('app/hifz/data/mushaf-surah-pages.json');
  assert.ok(!('indopak-9' in ranges));
  assert.ok(!('indopak-9' in surah));
  for (const ed of LINE_FORMATS) {
    assert.ok(existsSync(join(repoRoot, 'app/hifz/data', ed.file)), ed.file);
    assert.equal(ranges[ed.id].split(',').length, ed.totalPages, ed.id);
    assert.ok(ed.id in surah, ed.id);
  }
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  assert.ok(settings.includes('settings-lines-${n}'), 'lines option in Settings');
  assert.ok(settings.includes('set.linesNote'), 'honest Madani note via i18n key');
  assert.ok(readI18nSource().includes('Madani is printed in 15 lines only'), 'Madani note copy in dictionary');
  const client = read('app/hifz/settings/page.tsx');
  assert.ok(client.includes('SettingsStandalone'), 'route Settings is the unified surface (lines option inside it)');
  const edition = read('app/hifz/lib/mushaf-edition.ts');
  assert.ok(edition.includes("if (id === 'indopak-9') return 'indopak';"));
});

for (const ed of ALL.filter((e) => e.file)) {
  test(`layout ${ed.id}: complete words, ${ed.lines} lines, exact ranges`, () => {
    const data = readJson(`app/hifz/data/${ed.file}`);
    assert.equal(data.edition, ed.id);
    assert.equal(data.totalPages, ed.totalPages);
    assert.equal(data.linesPerPage, ed.lines);
    assert.equal(Object.keys(data.words).length, 6236);
    let wordCount = 0;
    const pageVerses = new Map();
    for (const [vk, arr] of Object.entries(data.words)) {
      let previousPage = 0;
      for (const [page, line] of arr) {
        wordCount += 1;
        assert.ok(page >= 1 && page <= ed.totalPages);
        assert.ok(line >= 1 && line <= ed.lines, `${vk} line ${line}`);
        assert.ok(page >= previousPage, `${vk} pages monotonic`);
        previousPage = page;
        if (!pageVerses.has(page)) pageVerses.set(page, new Set());
        pageVerses.get(page).add(vk);
      }
    }
    assert.equal(wordCount, 77429);
    assert.equal(pageVerses.size, ed.totalPages);
    for (let p = 1; p <= ed.totalPages; p += 1) {
      const vs = [...pageVerses.get(p)].sort(cmpVerse);
      assert.deepEqual(data.pageRanges[String(p)], [vs[0], vs[vs.length - 1]], `page ${p}`);
      // No omission across the boundary: next page starts at or
      // after this page's last ayah (equal only for a split ayah
      // continuing, as the printed book does).
      if (p < ed.totalPages) {
        const next = [...pageVerses.get(p + 1)].sort(cmpVerse);
        assert.ok(cmpVerse(next[0], vs[vs.length - 1]) >= 0, `boundary ${p}`);
        assert.ok(cmpVerse(next[0], vs[vs.length - 1]) <= 1 || vt(next[0])[0] !== vt(vs[vs.length - 1])[0] || vt(next[0])[1] === vt(vs[vs.length - 1])[1] + 1, `no skipped ayah ${p}`);
      }
    }
    assert.deepEqual(data.pageRanges['1'], ['1:1', '1:7']);
    assert.equal(data.pageRanges[String(ed.totalPages)][1], '114:6');
  });
}

test('page 2 to page 3 boundaries match the prints', () => {
  const ranges = readJson('app/hifz/data/mushaf-page-ranges.json');
  const first = (id, page) => ranges[id].split(',')[page - 1];
  for (const id of ['madani-1405', 'madani-1421', 'madani-1441']) {
    assert.equal(first(id, 2), '2:1', id);
    assert.equal(first(id, 3), '2:6', id);
  }
  assert.equal(first('indopak', 2), '2:1');
  assert.equal(first('indopak', 3), '2:5');
  assert.equal(first('indopak-13', 2), '2:1');
  assert.equal(first('indopak-16', 2), '2:1');
  const indopak = readJson('app/hifz/data/mushaf-indopak-layout.json');
  assert.deepEqual(indopak.pageRanges['2'], ['2:1', '2:4']);
  assert.equal(indopak.pageRanges['3'][0], '2:5');
});

test('client maps cover all editions and stay monotonic', () => {
  const ranges = readJson('app/hifz/data/mushaf-page-ranges.json');
  assert.deepEqual(Object.keys(ranges).sort(), ALL.map((e) => e.id).sort());
  for (const ed of ALL) {
    const firsts = ranges[ed.id].split(',');
    assert.equal(firsts.length, ed.totalPages);
    assert.equal(firsts[0], '1:1');
    for (let i = 1; i < firsts.length; i += 1) {
      assert.ok(cmpVerse(firsts[i], firsts[i - 1]) >= 0);
    }
  }
});

test('stored edition/lines migration keeps the reader placed', () => {
  const pos = read('app/hifz/lib/reader-position.ts');
  assert.ok(pos.includes('normalizeMushafEditionId'));
  assert.ok(pos.includes('totalPagesForEdition(edition)'));
  const layouts = read('app/hifz/lib/mushaf-layouts.ts');
  assert.ok(layouts.includes('mushaf-indopak13-layout.json'));
  assert.ok(layouts.includes('mushaf-indopak16-layout.json'));
  assert.ok(!layouts.includes('indopak9'));
  const edition = read('app/hifz/lib/mushaf-edition.ts');
  assert.ok(edition.includes("stored === 'indopak-13' || stored === 'indopak-16'"));
  assert.ok(edition.includes('settings.mushafLinesPerPage'));
});
