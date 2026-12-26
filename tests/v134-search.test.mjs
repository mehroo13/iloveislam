// v1.34 — fast offline search (mic frozen; this file touches no mic
// code). Every listed exact query must resolve from the local index
// in app/hifz/lib/search-jump.ts with NO network: parseSearchJump is
// pure, so a passing parse here is an offline result on device.
// Invalid input must degrade gracefully: null jump + (for jump-shaped
// input) an honest dead-end message, never a throw.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const compiled = compileTs(
  'app/hifz/lib/search-jump.ts',
  'app/hifz/surahs.ts',
);
const {
  parseSearchJump,
  deadEndFor,
  matchSurahsByName,
  normalizeArabic,
  normalizeDigits,
} = compiled.load('app/hifz/lib/search-jump.ts');
const { ALL_SURAHS } = compiled.load('app/hifz/surahs.ts');
test.after(() => compiled.cleanup());

const surahIds = (q, ctx) => {
  const j = parseSearchJump(q, ctx);
  assert.ok(j, `expected a jump for ${JSON.stringify(q)}`);
  assert.equal(j.kind, 'surahs', `${q} should be a surah jump`);
  assert.ok(!j.fuzzy, `${q} must be exact, not fuzzy`);
  return j.surahs.map((s) => s.id);
};
const ayahRef = (q, ctx) => {
  const j = parseSearchJump(q, ctx);
  assert.ok(j, `expected a jump for ${JSON.stringify(q)}`);
  assert.equal(j.kind, 'ayah', `${q} should be an ayah jump`);
  return `${j.surah.id}:${j.ayah}`;
};

test('listed transliteration queries resolve exact and offline', () => {
  assert.deepEqual(surahIds('Naziat'), [79]);
  assert.deepEqual(surahIds('Naziyat'), [79]);
  assert.deepEqual(surahIds('An Naziat'), [79]);
  assert.deepEqual(surahIds('An-Nazi\'at'), [79]);
  assert.deepEqual(surahIds('Surah Naziat'), [79]);
  assert.deepEqual(surahIds('Yaseen'), [36]);
  assert.deepEqual(surahIds('Ya-Sin'), [36]);
  assert.deepEqual(surahIds('Baqra'), [2]);
  assert.deepEqual(surahIds('Al-Baqarah'), [2]);
  assert.deepEqual(surahIds('baqarah'), [2]);
});

test('Ayatul Kursi resolves to 2:255 in every script', () => {
  assert.equal(ayahRef('Ayatul Kursi'), '2:255');
  assert.equal(ayahRef('Ayat al-Kursi'), '2:255');
  assert.equal(ayahRef('ayat-ul-kursi'), '2:255');
  assert.equal(ayahRef('آية الكرسي'), '2:255'); // Arabic, with diacritic letter
  assert.equal(ayahRef('اية الكرسي'), '2:255'); // Arabic, no diacritics
  assert.equal(ayahRef('آیت الکرسی'), '2:255'); // Urdu script
});

test('listed ayah references resolve exact and offline', () => {
  assert.equal(ayahRef('2 255'), '2:255');
  assert.equal(ayahRef('2:255'), '2:255');
  assert.equal(ayahRef('79:2'), '79:2');
  assert.equal(ayahRef('2.255'), '2:255');
  assert.equal(ayahRef('2-255'), '2:255');
  assert.equal(ayahRef('surah 79 ayah 2'), '79:2');
  assert.equal(ayahRef('79 ayah 2'), '79:2');
  assert.equal(ayahRef('Baqra 255'), '2:255');
  assert.equal(ayahRef('Naziat 2'), '79:2');
  assert.equal(ayahRef('Yaseen 1'), '36:1');
  // Arabic-Indic and Urdu digits.
  assert.equal(ayahRef('٢:٢٥٥'), '2:255');
  assert.equal(ayahRef('۷۹:۲'), '79:2');
  assert.equal(normalizeDigits('٢٥٥'), '255');
});

test('Arabic without diacritics resolves (surah names + variants)', () => {
  assert.deepEqual(surahIds('النازعات'), [79]);
  assert.deepEqual(surahIds('نازعات'), [79]); // no article
  assert.deepEqual(surahIds('سورة النازعات'), [79]);
  assert.deepEqual(surahIds('البقرة'), [2]);
  assert.deepEqual(surahIds('البقره'), [2]); // ة typed as ه
  assert.deepEqual(surahIds('بقره'), [2]);
  assert.deepEqual(surahIds('الفاتحه'), [1]);
  assert.deepEqual(surahIds('الاخلاص'), [112]); // إ typed as ا
  assert.deepEqual(surahIds('يس'), [36]);
  assert.equal(ayahRef('النازعات 2'), '79:2');
  assert.equal(ayahRef('البقرة ٢٥٥'), '2:255');
  // Normalisation itself: diacritics/tatweel stripped, variants folded.
  assert.equal(normalizeArabic('ٱلْبَقَـرَةِ'), 'البقره');
  assert.equal(normalizeArabic('ٱلنَّٰزِعَٰت'), 'النازعات');
});

test('Urdu-script queries resolve', () => {
  assert.deepEqual(surahIds('سورہ نازعات'), [79]);
  assert.deepEqual(surahIds('سورۃ نازعات'), [79]);
  assert.deepEqual(surahIds('سورہ بقرہ'), [2]);
  assert.deepEqual(surahIds('بقرہ'), [2]);
  assert.deepEqual(surahIds('یسین'), [36]);
  assert.deepEqual(surahIds('سورہ یٰسین'), [36]);
  assert.deepEqual(surahIds('سورہ ملک'), [67]);
  assert.deepEqual(surahIds('سورہ کہف'), [18]); // Urdu ک/ہ
  assert.deepEqual(surahIds('سورہ رحمن'), [55]);
  assert.equal(ayahRef('سورہ بقرہ آیت 255'), '2:255');
  assert.equal(ayahRef('سورہ 79 آیت 2'), '79:2');
});

test('every surah resolves exact by its own name and Arabic name', () => {
  assert.equal(ALL_SURAHS.length, 114);
  for (const s of ALL_SURAHS) {
    assert.equal(surahIds(s.name)[0], s.id, `name ${s.name}`);
    assert.equal(surahIds(s.arabic)[0], s.id, `arabic ${s.arabic}`);
  }
});

test('exact beats near: Nas is An-Nas alone, partial still lists', () => {
  assert.deepEqual(surahIds('Nas'), [114]);
  assert.deepEqual(surahIds('Saf'), [61]);
  const partial = matchSurahsByName('naz');
  assert.ok(partial.some((s) => s.id === 79));
  const listMode = matchSurahsByName('nas', 114, { exactOnly: false });
  assert.ok(listMode.some((s) => s.id === 110), 'list filter keeps An-Nasr visible');
});

test('existing jumps unchanged: page, juz, bare number, range, context ayah', () => {
  assert.deepEqual(parseSearchJump('pg 40'), { kind: 'page', page: 40 });
  assert.deepEqual(parseSearchJump('juz 30'), { kind: 'juz', juz: 30 });
  assert.equal(surahIds('67')[0], 67);
  assert.deepEqual(parseSearchJump('200'), { kind: 'page', page: 200 });
  const range = parseSearchJump('2:255-257');
  assert.equal(range.kind, 'ayahRange');
  assert.equal(`${range.surah.id}:${range.from}-${range.to}`, '2:255-257');
  assert.equal(ayahRef('ayah 4', 2), '2:4');
  const fuzzy = parseSearchJump('bakra');
  assert.equal(fuzzy.kind, 'surahs');
  assert.equal(fuzzy.fuzzy, true);
  assert.equal(fuzzy.surahs[0].id, 2);
});

test('offline ayah page resolution is local and correct', () => {
  // Overlay jumps use editionPageForVerse over the bundled page-range
  // data — no fetch (see source test). Verify the data it reads:
  // last page whose first verse is <= the ayah.
  const ranges = JSON.parse(readFileSync(join(repoRoot, 'app/hifz/data/mushaf-page-ranges.json'), 'utf8'));
  const firsts = ranges['madani-1405'].split(',');
  const pageFor = (key) => {
    const [s, a] = key.split(':').map(Number);
    let page = 1;
    firsts.forEach((f, i) => {
      const [fs, fa] = f.split(':').map(Number);
      if (fs < s || (fs === s && fa <= a)) page = i + 1;
    });
    return page;
  };
  assert.equal(pageFor('2:255'), 42);
  assert.equal(pageFor('79:2'), 583);
  assert.equal(pageFor('1:1'), 1);
});

test('invalid input: no crash, clear empty/dead-end state', () => {
  const invalid = [
    '', '   ', '🎉🎉', '!!!', '<script>alert(1)</script>', 'a',
    'xyzzyplugh', '2:255:1', '-5', '1e3', 'NaN', 'null', 'undefined',
    'a'.repeat(500), '🎉'.repeat(300), '\u0000\u0001', ':::', '2::255',
  ];
  for (const q of invalid) {
    assert.doesNotThrow(() => parseSearchJump(q), JSON.stringify(q));
    assert.doesNotThrow(() => deadEndFor(q), JSON.stringify(q));
    assert.doesNotThrow(() => matchSurahsByName(q), JSON.stringify(q));
  }
  // Runtime non-strings (voice/deep-link junk) never throw either.
  for (const q of [null, undefined, 42, {}, []]) {
    assert.equal(parseSearchJump(q), null);
    assert.equal(deadEndFor(q), null);
    assert.deepEqual(matchSurahsByName(q), []);
  }
  // Jump-shaped but nonexistent: honest dead end, no jump.
  for (const q of ['2:999', '999:1', '0:0', '2:0', '79:47', 'pg 9999', 'juz 31', 'Baqra 999', 'ayah 4', '1000:1', '9999']) {
    assert.equal(parseSearchJump(q), null, q);
    const dead = deadEndFor(q);
    assert.ok(typeof dead === 'string' && dead.length > 0, `${q} needs a dead-end message`);
  }
  // Plain nonsense is not jump-shaped: caller shows its empty state.
  assert.equal(parseSearchJump('xyzzyplugh'), null);
  assert.equal(deadEndFor('xyzzyplugh'), null);
});

test('index is fast: 2000 mixed parses, no pathological scan', () => {
  const queries = ['Naziat', 'Ayatul Kursi', '2:255', 'سورہ یٰسین', 'xyzzy', 'البقره'];
  const t0 = Date.now();
  for (let i = 0; i < 2000; i++) parseSearchJump(queries[i % queries.length]);
  assert.ok(Date.now() - t0 < 5000, 'offline index must stay instant (<2.5ms/query even loaded)');
});

test('wiring: offline note in all 13 languages, no new dependency, local page jump', () => {
  const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
  const i18n = readI18nSource();
  assert.equal((i18n.match(/'search\.offlineWords':/g) ?? []).length, 13);
  const ui = read('app/hifz/components/UnifiedSearch.tsx');
  assert.match(ui, /t\('search\.offlineWords'\)/);
  assert.match(ui, /editionPageForVerse\(edition/);
  assert.doesNotMatch(ui, /word-search\?verse=/, 'ayah page must not be fetched');
  assert.match(ui, /queryTrim\.length > 200/, 'overlong refused locally');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(!('minisearch' in { ...pkg.dependencies, ...pkg.devDependencies }),
    'no MiniSearch dependency added');
  // Surah list shares the one matcher.
  assert.match(read('app/hifz/components/SurahList.tsx'), /matchSurahsByName\(q, ALL_SURAHS\.length/);
});
