// tests/scoring.test.mjs — scoring rules (H-09).
//
// Locks in app/hifz/progress.ts markAttempt, the rule the coach and
// the reader both feed: 3 consecutive correct recitations memorise an
// ayah; one miss or peek resets the streak; attempts always count.
// Run: npm test (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTs } from './helpers.mjs';

const { load } = compileTs('app/hifz/progress.ts');
const { markAttempt, ayahKey, CORRECT_STREAK_FOR_MEMORISED } = load('app/hifz/progress.ts');

function emptyProgress() {
  return {
    version: 1,
    createdAt: '2026-12-11T00:00:00.000Z',
    dailyGoalMinutes: 10,
    streak: { count: 0, lastActiveDate: null },
    activePlan: null,
    ayahs: {},
    minutesToday: { date: '2026-12-11', minutes: 0 },
  };
}

const NOW = new Date('2026-12-11T10:00:00.000Z');

test('memorised threshold is 3 consecutive correct takes', () => {
  assert.equal(CORRECT_STREAK_FOR_MEMORISED, 3);
  assert.equal(ayahKey(67, 1), '67:1');
  let p = emptyProgress();
  p = markAttempt(p, 67, 1, 'correct', NOW);
  assert.equal(p.ayahs['67:1'].status, 'learning');
  assert.equal(p.ayahs['67:1'].correctStreak, 1);
  p = markAttempt(p, 67, 1, 'correct', NOW);
  assert.equal(p.ayahs['67:1'].status, 'learning');
  assert.equal(p.ayahs['67:1'].correctStreak, 2);
  p = markAttempt(p, 67, 1, 'correct', NOW);
  assert.equal(p.ayahs['67:1'].status, 'memorised');
  assert.equal(p.ayahs['67:1'].correctStreak, 3);
  assert.equal(p.ayahs['67:1'].attempts, 3);
});

test('one miss resets the streak to 0 and un-memorises the path', () => {
  let p = emptyProgress();
  p = markAttempt(p, 2, 255, 'correct', NOW);
  p = markAttempt(p, 2, 255, 'correct', NOW);
  assert.equal(p.ayahs['2:255'].correctStreak, 2);
  p = markAttempt(p, 2, 255, 'miss', NOW);
  assert.equal(p.ayahs['2:255'].correctStreak, 0);
  assert.equal(p.ayahs['2:255'].status, 'learning');
  assert.equal(p.ayahs['2:255'].attempts, 3);
  // Three correct again are needed after the miss.
  p = markAttempt(p, 2, 255, 'correct', NOW);
  p = markAttempt(p, 2, 255, 'correct', NOW);
  assert.equal(p.ayahs['2:255'].status, 'learning');
  p = markAttempt(p, 2, 255, 'correct', NOW);
  assert.equal(p.ayahs['2:255'].status, 'memorised');
});

test('a peek counts as a miss: streak resets, peek is recorded', () => {
  let p = emptyProgress();
  p = markAttempt(p, 1, 1, 'correct', NOW);
  p = markAttempt(p, 1, 1, 'correct', NOW);
  p = markAttempt(p, 1, 1, 'peek', NOW);
  assert.equal(p.ayahs['1:1'].correctStreak, 0);
  assert.equal(p.ayahs['1:1'].status, 'learning');
  assert.equal(p.ayahs['1:1'].peekCount, 1);
  assert.ok(p.ayahs['1:1'].lastPeekAt);
  // One clean recitation clears the peek flag (the streak still
  // needs 3 in a row from here).
  p = markAttempt(p, 1, 1, 'correct', NOW);
  assert.equal(p.ayahs['1:1'].lastPeekAt, null);
  assert.equal(p.ayahs['1:1'].peekCount, 1, 'peek history is kept');
  assert.equal(p.ayahs['1:1'].correctStreak, 1);
});

test('markAttempt returns a new document and never mutates the input', () => {
  const before = emptyProgress();
  const after = markAttempt(before, 1, 2, 'correct', NOW);
  assert.notEqual(after, before);
  assert.notEqual(after.ayahs, before.ayahs);
  assert.deepEqual(before.ayahs, {}, 'input progress is untouched');
  assert.equal(after.ayahs['1:2'].attempts, 1);
  assert.equal(after.ayahs['1:2'].lastPractised, NOW.toISOString());
});

test('different ayahs track independently', () => {
  let p = emptyProgress();
  p = markAttempt(p, 1, 1, 'correct', NOW);
  p = markAttempt(p, 1, 1, 'correct', NOW);
  p = markAttempt(p, 1, 1, 'correct', NOW);
  p = markAttempt(p, 1, 2, 'miss', NOW);
  assert.equal(p.ayahs['1:1'].status, 'memorised');
  assert.equal(p.ayahs['1:2'].status, 'learning');
  assert.equal(p.ayahs['1:2'].correctStreak, 0);
});
