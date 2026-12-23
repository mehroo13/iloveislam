// tests/v129-studio.test.mjs — Recitation Studio adoptions (Labs v1.31 eval).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const compiled = compileTs('app/hifz/lib/recitation-studio.ts');
const S = compiled.load('app/hifz/lib/recitation-studio.ts');
test.after(() => compiled.cleanup());

const W = (word, status, helped) => ({ surah: 1, ayah: 1, word, status, helped });

test('defaults: memory mode, lite engine, pronunciation off', () => {
  const p = S.resolveStudioPrefs(null);
  assert.equal(p.mode, 'memory');
  assert.equal(p.engine, 'lite');
  assert.equal(S.resolveStudioPrefs({ mode: 'bogus' }).mode, 'memory');
});

test('automatic never overrides explicit, never downloads full', () => {
  assert.equal(S.resolveEngineChoice('full', {}), 'full');
  assert.equal(S.resolveEngineChoice('lite', { fullReady: true, autoFull: true }), 'lite');
  assert.equal(S.resolveEngineChoice('auto', {}), 'lite');
  assert.equal(S.resolveEngineChoice('auto', { fullReady: true }), 'lite');
  assert.equal(S.resolveEngineChoice('auto', { fullReady: true, autoFull: true }), 'full');
});

test('pronunciation routing separate, follow drops word errors', () => {
  assert.equal(S.routeCheckerEvent('memory', { errorClass: 'wrong_word', state: 'confirmed' }), 'word');
  assert.equal(S.routeCheckerEvent('follow', { errorClass: 'wrong_word', state: 'confirmed' }), 'drop');
  assert.equal(S.routeCheckerEvent('memory', { errorClass: 'ghunna', state: 'confirmed' }), 'drop');
  assert.equal(S.routeCheckerEvent('pronunciation', { errorClass: 'ghunna', state: 'confirmed' }), 'pronunciation');
  assert.equal(S.routeCheckerEvent('pronunciation', { errorClass: 'ghunna', state: 'uncertain' }), 'drop');
  assert.equal(S.routeCheckerEvent('pronunciation', { errorClass: 'missed_word', state: 'confirmed' }), 'drop');
});

test('weak book: uncertain excluded, assisted/self-corrected not clean, rapid repeat no inflation', () => {
  const now = 1_000_000_000_000;
  let book = S.rememberTake({}, { words: [W(1, 'uncertain'), W(2, 'not-reached')], reachedCount: 1 }, now);
  assert.deepEqual(book, {});
  book = S.rememberTake({}, { words: [W(1, 'correct', true), W(2, 'correct')], reachedCount: 2 }, now);
  assert.equal(book['1:1'].failed, true);
  assert.equal(book['1:1'].assists, 1);
  assert.equal(book['1:1'].streak, 0);
  book = S.rememberTake({}, { words: [W(1, 'self-corrected'), W(2, 'correct')], reachedCount: 2 }, now);
  assert.equal(book['1:1'].repairs, 1);
  assert.equal(book['1:1'].streak, 0);
  book = S.rememberTake({}, { words: [W(1, 'correct'), W(2, 'correct')], reachedCount: 2 }, now);
  assert.equal(book['1:1'].streak, 1);
  assert.equal(book['1:1'].due, now + 86400000);
  book = S.rememberTake(book, { words: [W(1, 'correct'), W(2, 'correct')], reachedCount: 2 }, now + 3600000);
  assert.equal(book['1:1'].streak, 1, 'rapid repeat must not inflate');
  book = S.rememberTake(book, { words: [W(1, 'correct'), W(2, 'correct')], reachedCount: 2 }, now + 9 * 3600000);
  assert.equal(book['1:1'].streak, 2);
  assert.equal(book['1:1'].due, now + 9 * 3600000 + 3 * 86400000);
  // follow / unclear / peeked
  assert.deepEqual(S.rememberTake({}, { words: [W(1, 'wrong')], reachedCount: 1, followOnly: true }, now), {});
  assert.deepEqual(S.rememberTake({}, { words: [W(1, 'wrong')], reachedCount: 1, unclear: true }, now), {});
  const peeked = S.rememberTake({}, { words: [W(1, 'correct')], reachedCount: 1, peeked: true }, now);
  assert.equal(peeked['1:1'].streak, 0);
});

test('revision queue due first, legacy uncertain/corrected excluded', () => {
  const now = 2000;
  const q = S.revisionQueue(
    { '1:1': { streak: 1, attempts: 1, repairs: 0, assists: 0, errors: {}, failed: false, due: 999999, at: 1 } },
    [
      { surah: 2, ayah: 255, attempts: 3 },
      { surah: 3, ayah: 1, type: 'uncertain' },
      { surah: 4, ayah: 1, corrected: true },
    ],
    now,
  );
  assert.equal(q[0].k, '2:255');
  assert.equal(q.length, 2);
});

test('hints 5 levels assisted spans', () => {
  assert.deepEqual(S.hintSpan(1, 2, 7), { start: 2, length: 1, listen: false });
  assert.deepEqual(S.hintSpan(4, 5, 7), { start: 5, length: 2, listen: true });
  assert.deepEqual(S.hintSpan(5, 3, 7), { start: 0, length: 7, listen: true });
  assert.equal(S.firstLetter('بِسْمِ'), 'ب');
});

test('hidden options layout invariant logic', () => {
  const base = S.resolveStudioPrefs(null);
  const e = { verseKey: '1:1', position: 1 };
  assert.equal(S.isMasked(base, e, { hidden: true, lit: false, weak: false }), true);
  assert.equal(S.isMasked(base, e, { hidden: true, lit: true, weak: false }), false);
  assert.equal(S.isMasked({ ...base, hide: 'first' }, e, { hidden: true, lit: false, weak: false }), false);
  assert.equal(S.isMasked({ ...base, hide: 'weak' }, e, { hidden: true, lit: false, weak: false }), false);
  assert.equal(S.isMasked({ ...base, hide: 'weak' }, e, { hidden: true, lit: false, weak: true }), true);
  assert.equal(S.isMasked({ ...base, hide: 'ayah', focus: '1:2' }, e, { hidden: true, lit: false, weak: false }), false);
  assert.equal(S.isMasked({ ...base, hide: 'pick', pick: ['1:1:1'] }, e, { hidden: true, lit: false, weak: false }), true);
});

test('mic warnings + calibration', () => {
  const prefs = S.resolveStudioPrefs(null);
  const base = { now: 10000, startedAt: 0, lastSampleAt: 10000, lastSpokeAt: 10000, peakDb: -20, floorDb: -60, highCount: 0, lostSince: 0, prefs, hasIndex: true };
  assert.equal(S.micWarning(base), '');
  assert.equal(S.micWarning({ ...base, lastSampleAt: 0 }), 'interrupted');
  assert.equal(S.micWarning({ ...base, peakDb: -70 }), 'tooQuiet');
  assert.equal(S.micWarning({ ...base, highCount: 9 }), 'clipping');
  assert.equal(S.micWarning({ ...base, floorDb: -30 }), 'noise');
  assert.equal(S.calibrationFloor(Array(30).fill(-70)), null);
  const levels = [...Array(29).fill(-55), -20];
  assert.ok(S.calibrationFloor(levels) >= -60);
});

test('lag + autoFull measured only', () => {
  assert.equal(S.lagStats([100, 200, 300]).median, 200);
  assert.equal(S.autoFullDecision({ lagsMs: Array(20).fill(100), durationMs: 10000, fullReady: true, deviceMemoryGb: 8, hardwareConcurrency: 8 }), true);
  assert.equal(S.autoFullDecision({ lagsMs: Array(20).fill(900), durationMs: 10000, fullReady: true }), false);
  assert.equal(S.autoFullDecision({ lagsMs: Array(20).fill(100), durationMs: 10000, fullReady: false }), false);
});

test('long review windows segmented, tail excluded', () => {
  const words = Array.from({ length: 20 }, (_, i) => ({
    status: i === 5 ? 'uncertain' : i > 10 ? 'not-reached' : 'correct',
    markMs: i <= 10 ? i * 10000 : undefined,
  }));
  const wins = S.planLongReviewWindows({ totalSec: 180, words, anchorIndex: 0 });
  assert.ok(wins.length >= 1 && wins.every((w) => w.endSec - w.startSec <= 45));
  assert.ok(S.windowsCoverage(wins) <= 180);
  assert.deepEqual(S.planLongReviewWindows({ totalSec: 30, words }), [{ startSec: 0, endSec: 30 }]);
});

test('changed words only + mutashabihat validation vs bundled data', () => {
  assert.deepEqual(S.changedWordKeys(new Map([['a', 'correct']]), new Map([['a', 'correct'], ['b', 'wrong']])), ['b']);
  const data = JSON.parse(readFileSync(join(repoRoot, 'public/mutashabihat.json'), 'utf8'));
  const v = S.validateMutashabihat(data);
  assert.equal(v.ayahs, 2835);
  assert.equal(v.links, 10678);
  assert.equal(v.valid, true);
});

test('source guards: no worker chunk hack, 30min cap, batching, studio wired', () => {
  const tilawa = readFileSync(join(repoRoot, 'app/hifz/lib/tilawa.ts'), 'utf8');
  assert.ok(tilawa.includes('TAKE_RECORD_MAX_MS = 1800000'));
  // Build 1.47 introduced 40 ms capture batches and a final partial flush.
  // v152-frames.test.mjs also checks every sample and the stop acknowledgement.
  assert.ok(tilawa.includes('sampleRate/25') && tilawa.includes('ready147'));
  assert.ok(!tilawa.includes('0d59~i~ut7i4w'));
  assert.ok(tilawa.includes("coachMode === 'pronunciation'"));
  const studio = readFileSync(join(repoRoot, 'app/hifz/components/RecitationStudio.tsx'), 'utf8');
  assert.ok(studio.includes('studio.coach'));
  const i18n = readFileSync(join(repoRoot, 'app/hifz/lib/i18n.ts'), 'utf8');
  assert.equal((i18n.match(/'studio\.coach':/g) ?? []).length, 13);
});
