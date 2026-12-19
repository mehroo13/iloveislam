// tests/practice.test.mjs — v1.11 practice tools pure logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTs } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/practice.ts');
const {
  daysUntilRamadan, khatmDailyPages, weakWords, surahStrengthMap,
  dueRevision, encodeShareCode, decodeShareCode, practicePoints, seededPick,
  RAMADAN_1448_FIRST_FAST,
} = load('app/hifz/lib/practice.ts');

test('Ramadan 1448 first fast is 8 Feb 2027 and countdown maths holds', () => {
  assert.equal(RAMADAN_1448_FIRST_FAST, '2027-02-08');
  assert.equal(daysUntilRamadan('2026-12-13'), 57);
  assert.equal(daysUntilRamadan('2027-02-08'), 0);
  assert.equal(daysUntilRamadan('2027-02-09'), -1);
});

test('khatm daily pages + catch-up', () => {
  assert.deepEqual(khatmDailyPages(604, 30), { pagesPerDay: 21, catchUpPerDay: 21, pagesLeft: 604 });
  const behind = khatmDailyPages(604, 30, 100, 10);
  assert.equal(behind.pagesLeft, 504);
  assert.equal(behind.catchUpPerDay, 26); // ceil(504/20)
  assert.equal(khatmDailyPages(604, 30, 604, 5).catchUpPerDay, 0);
});

test('weak words group uncorrected mistakes, most-missed first', () => {
  const w = weakWords([
    { surah: 2, ayah: 255, word: 'a', attempts: 2, date: '2026-12-01', wordIndex: 3 },
    { surah: 2, ayah: 255, word: 'a', attempts: 3, date: '2026-12-05', wordIndex: 3 },
    { surah: 1, ayah: 2, word: 'b', attempts: 1, date: '2026-12-06', wordIndex: 0 },
    { surah: 1, ayah: 3, word: 'c', attempts: 9, date: '2026-12-06', corrected: true },
  ]);
  assert.equal(w.length, 2);
  assert.equal(w[0].misses, 5);
  assert.equal(w[0].wordIndex, 3);
});

test('surah strength bands from real progress only', () => {
  const ayahs = {};
  for (let a = 1; a <= 7; a++) ayahs[`1:${a}`] = { status: 'memorised', lastPractised: null, attempts: 3 };
  ayahs['2:1'] = { status: 'learning', lastPractised: null, attempts: 1 };
  const map = surahStrengthMap(ayahs, [
    { surah: 2, ayah: 1, word: 'x', attempts: 6, date: '2026-12-01' },
  ], [7, 286, 200]);
  assert.equal(map[0].band, 'strong');
  assert.equal(map[1].band, 'weak');
  assert.equal(map[2].band, 'none');
});

test('due revision: peeked first, then mistakes, then stale memorised', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  const due = dueRevision({
    '1:1': { status: 'learning', lastPractised: '2026-12-12T10:00:00Z', attempts: 1, lastPeekAt: '2026-12-12T10:00:00Z' },
    '1:2': { status: 'learning', lastPractised: '2026-12-12T10:00:00Z', attempts: 1 },
    '1:3': { status: 'memorised', lastPractised: '2026-11-20T10:00:00Z', attempts: 3 },
    '1:4': { status: 'memorised', lastPractised: '2026-12-12T10:00:00Z', attempts: 3 },
  }, [{ surah: 1, ayah: 2, word: 'x', attempts: 1, date: '2026-12-12' }], now);
  assert.deepEqual(due.map((d) => `${d.ayah}:${d.reason}`), ['1:peeked', '2:mistakes', '3:stale']);
});

test('share code round-trips and rejects damage', () => {
  const snap = { v: 1, kind: 'family', name: 'Amina', streak: 5, memorised: 40, learning: 3, mistakes: 2, points: 425, date: '2026-12-13' };
  const code = encodeShareCode(snap);
  assert.deepEqual(decodeShareCode(code), snap);
  assert.deepEqual(decodeShareCode(`https://www.iloveislam.life/hifz/practice?tool=family&code=${code}`), snap);
  assert.equal(decodeShareCode(code.slice(0, -2) + 'zz'), null);
  assert.equal(decodeShareCode('not a code'), null);
  assert.equal(practicePoints(40, 5), 425);
});

test('seeded pick is stable', () => {
  assert.deepEqual(seededPick([1, 2, 3, 4, 5], 42, 3), seededPick([1, 2, 3, 4, 5], 42, 3));
  assert.equal(seededPick([1, 2, 3], 1, 5).length, 3);
});
