// tests/scroll-prepend-wobble.test.mjs — 2026-12-29 upward wobble.
// Measured before fix (390px, finger held, scroll up): reading
// text displaced 616px (Madani) / 695px (IndoPak) per prepended
// page, 0px scrolling down. Cause: insertion above the viewport
// with compensation deferred until settle. Fix: Chromium writes
// compensation synchronously pre-paint; other engines hold the
// insertion until settle, with deadline + cancel so loading can
// never wedge (the reverted V6.2 hold had neither).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/scroll-prepend.ts');
const { chromiumSyncCompensation, prependHoldDecision } =
  load('app/hifz/lib/scroll-prepend.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('engine detection: Chromium sync, WebKit (incl iOS Chrome) holds', () => {
  assert.equal(chromiumSyncCompensation(
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'), true);
  assert.equal(chromiumSyncCompensation(
    'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'), true);
  assert.equal(chromiumSyncCompensation(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), false);
  assert.equal(chromiumSyncCompensation(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 CriOS/140.0 Mobile/15E148 Safari/604.1'), false);
  assert.equal(chromiumSyncCompensation(
    'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15'), false);
});

const base = {
  settled: false, fetched: true, scrollTop: 200,
  cancelAbovePx: 800, elapsedMs: 100, deadlineMs: 3000, touchActive: false, msSinceTouchEnd: 99999,
};

test('hold while gesture owns scroll, insert once settled+fetched', () => {
  assert.equal(prependHoldDecision(base), 'hold');
  assert.equal(prependHoldDecision({ ...base, settled: true }), 'insert');
  assert.equal(
    prependHoldDecision({ ...base, settled: true, fetched: false }), 'hold');
});

test('deadline always inserts — loading can never wedge', () => {
  assert.equal(prependHoldDecision({ ...base, elapsedMs: 3000 }), 'insert');
  assert.equal(
    prependHoldDecision({ ...base, elapsedMs: 99999, fetched: false }),
    'insert');
});

test('deadline waits out the release frame, then settles', () => {
  assert.equal(
    prependHoldDecision({ ...base, elapsedMs: 99999, msSinceTouchEnd: 70 }),
    'hold');
});

test('held finger never forces mid-drag insertion', () => {
  assert.equal(
    prependHoldDecision({ ...base, elapsedMs: 99999, touchActive: true }),
    'hold');
});

test('scrolling back down cancels and releases the guard', () => {
  assert.equal(prependHoldDecision({ ...base, scrollTop: 801 }), 'cancel');
  assert.equal(
    prependHoldDecision({ ...base, scrollTop: 2000, elapsedMs: 99999 }),
    'cancel');
});

test('ReaderScreen wires hold + sync compensation, pre-V6 thresholds kept', () => {
  const src = read('app/hifz/components/ReaderScreen.tsx');
  assert.match(src, /prependHoldDecision\(/);
  assert.match(src, /deadlineMs: 3000/);
  assert.match(src, /cancelAbovePx: 800/);
  assert.match(src, /syncCompensation\(\) \|\| isCompensationSettled\(\)/);
  // Pre-V6 scroll behaviour preserved: 400px upward preload,
  // two-viewport downward preload, no held downward insertion.
  assert.match(src, /mainEl\.scrollTop > 0 && mainEl\.scrollTop < 400/);
  assert.match(src, /Math\.max\(1000, mainEl\.clientHeight \* 2\)/);
});
