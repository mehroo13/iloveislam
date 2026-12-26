// tests/v62-scroll-coach.test.mjs — Workstream C additions.
// 1. Coach context: a short practised ayah declares following
//    ayahs as evidence context; scoring stays target-only.
// 2. Mushaf wobble: upward page insertion is held on WebKit until
//    the scroll settles (deferred compensation = visible shift),
//    while Chromium inserts immediately and the two-viewport
//    preload fetch is preserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/coach-context.ts',
  'app/hifz/lib/scroll-prepend.ts',
  'app/hifz/lib/mushaf-column.ts',
);
const { readerColumnWidth, readerColumnOffset, READER_COLUMN_MAX_PX } =
  load('app/hifz/lib/mushaf-column.ts');
const { coachContextAyahs, filterCoachResult } = load('app/hifz/lib/coach-context.ts');
const { chromiumSyncCompensation, prependInsertDecision } =
  load('app/hifz/lib/scroll-prepend.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

const ayah = (surah, n, words) => ({
  surah,
  ayah: n,
  text: Array.from({ length: words }, (_, i) => `w${i}`).join(' '),
});

test('coach context: short ayah pulls following ayahs until enough words', () => {
  const ayahs = [ayah(36, 1, 1), ayah(36, 2, 2), ayah(36, 3, 3), ayah(36, 4, 4), ayah(36, 5, 9)];
  // 1+2+3+4 = 10 words, max 3 extra ayahs.
  assert.deepEqual(coachContextAyahs(ayahs, 0).map((a) => a.ayah), [1, 2, 3, 4]);
});

test('coach context: long ayah declares alone; surah end and gaps stop context', () => {
  const ayahs = [ayah(5, 1, 23), ayah(5, 2, 30)];
  assert.deepEqual(coachContextAyahs(ayahs, 0).map((a) => a.ayah), [1]);
  const tail = [ayah(114, 5, 3), ayah(114, 6, 3)];
  assert.deepEqual(coachContextAyahs(tail, 1).map((a) => a.ayah), [6]);
  const gap = [ayah(36, 1, 1), ayah(37, 1, 5)];
  assert.deepEqual(coachContextAyahs(gap, 0).map((a) => a.ayah), [1]);
});

test('filterCoachResult: context never inflates score, mistakes or notes', () => {
  const res = {
    words: [
      { surah: 36, ayah: 1, word: 1, status: 'correct' },
      { surah: 36, ayah: 2, word: 1, status: 'correct' },
      { surah: 36, ayah: 2, word: 2, status: 'missed' },
    ],
    correctCount: 2, reachedCount: 3, missedCount: 1, extraCount: 0,
    uncertainCount: 0, selfCorrectedCount: 0, unclear: false,
    mistakes: [
      { location: { surah: 36, ayah: 2, word: 2 } },
    ],
    pronunciationNotes: [
      { id: 'a', location: { surah: 36, ayah: 1, word: 1 } },
      { id: 'b', location: { surah: 36, ayah: 2, word: 1 } },
    ],
    durationMs: 5000, followOnly: false,
  };
  const out = filterCoachResult(res, { surah: 36, ayah: 1 });
  assert.equal(out.words.length, 1);
  assert.equal(out.correctCount, 1);
  assert.equal(out.reachedCount, 1);
  assert.equal(out.missedCount, 0);
  assert.equal(out.mistakes.length, 0);
  assert.deepEqual(out.pronunciationNotes.map((n) => n.id), ['a']);
  assert.equal(out.unclear, false);
  assert.equal(out.durationMs, 5000);
});

test('filterCoachResult: context-only take is unclear for the practised ayah', () => {
  const res = {
    words: [
      { surah: 55, ayah: 1, word: 1, status: 'not-reached' },
      { surah: 55, ayah: 2, word: 1, status: 'correct' },
    ],
    correctCount: 1, reachedCount: 1, missedCount: 0, extraCount: 0,
    uncertainCount: 0, selfCorrectedCount: 0, unclear: false,
    mistakes: [], pronunciationNotes: [], durationMs: 3000,
  };
  const out = filterCoachResult(res, { surah: 55, ayah: 1 });
  assert.equal(out.reachedCount, 0);
  assert.equal(out.unclear, true);
});

test('prepend insertion: WebKit holds mid-scroll, inserts settled, cancels away', () => {
  const base = { thresholdPx: 1600, syncCompensation: false };
  assert.equal(prependInsertDecision({ ...base, settled: false, scrollTop: 300 }), 'hold');
  assert.equal(prependInsertDecision({ ...base, settled: true, scrollTop: 300 }), 'insert');
  assert.equal(prependInsertDecision({ ...base, settled: false, scrollTop: 2000 }), 'cancel');
  assert.equal(prependInsertDecision({ ...base, settled: true, scrollTop: 2000 }), 'cancel');
});

test('prepend insertion: Chromium inserts immediately (synchronous compensation)', () => {
  assert.equal(
    prependInsertDecision({ settled: false, scrollTop: 300, thresholdPx: 1600, syncCompensation: true }),
    'insert',
  );
  assert.equal(chromiumSyncCompensation('Mozilla/5.0 Chrome/140.0 Safari/537.36'), true);
  assert.equal(chromiumSyncCompensation('Mozilla/5.0 (iPhone) AppleWebKit/605 Version/27 Safari/604'), false);
});

test('reader wiring: preload fetch preserved, insertion gated, token invalidated on clear', () => {
  const src = read('app/hifz/components/ReaderScreen.tsx');
  assert.match(src, /const upwardThreshold = Math\.max\(1000, mainEl\.clientHeight \* 2\)/);
  assert.match(src, /prependInsertDecision\(\{/);
  assert.match(src, /fetchPage\(target\)\s*\n\s*\.then\(\(\) => \{\s*\n\s*tryInsert\(\);/);
  assert.match(src, /prependHoldTokenRef\.current \+= 1;/);
  const coach = read('app/hifz/components/RecitationCoach.tsx');
  assert.match(coach, /coachContextAyahs\(ayahs, currentIndex\)/);
  assert.match(coach, /filterCoachResult\(await session\.stop\(/);
  assert.match(coach, /if \(e\.surah !== current\.surah \|\| e\.ayah !== current\.ayah\) return;/);
});

test('reader column: phone full width, desktop capped at control column and centred', () => {
  assert.equal(READER_COLUMN_MAX_PX, 760);
  assert.equal(readerColumnWidth(390), 390);
  assert.equal(readerColumnOffset(390), 0);
  assert.equal(readerColumnWidth(768), 760);
  assert.equal(readerColumnOffset(768), 4);
  assert.equal(readerColumnWidth(2048), 760);
  assert.equal(readerColumnOffset(2048), 644);
  assert.equal(readerColumnWidth(3440), 760);
  assert.equal(readerColumnOffset(3440), 1340);
  // Centre error zero by construction at every width.
  for (const w of [320, 390, 768, 1024, 1366, 1920, 2048, 2560, 3440]) {
    const centre = readerColumnOffset(w) + readerColumnWidth(w) / 2;
    assert.ok(Math.abs(centre - w / 2) <= 2, `${w}: centre ${centre}`);
  }
});

test('reader wiring: column drives page, toolbar, header, footer dock', () => {
  const src = read('app/hifz/components/ReaderScreen.tsx');
  assert.match(src, /setContentWidth\(readerColumnWidth\(el\.clientWidth\)\)/);
  assert.doesNotMatch(src, /Math\.min\(el\.clientWidth, 520\)/);
  assert.match(src, /marginInline: 'auto',/);
  assert.match(src, /width: contentWidth, marginInline: 'auto'/);
  assert.match(src, /paddingInline: columnOffset \+ 12/);
  assert.match(src, /right: columnOffset \+ 12/);
});

test('B1: upward prepend allowed at scrollTop 0, landing guard kept elsewhere', () => {
  const { upwardPrependAllowed } = load('app/hifz/lib/scroll-prepend.ts');
  const base = {
    thresholdPx: 1238, rangeStart: 300, restoring: false, atLanding: true,
    scrollingDown: false, scrollingUp: false, stationary: true,
    quiet: false, prevTopNull: false, gestureUpRecent: true,
  };
  // Dead-end: at top, at landing, gesture up -> allowed.
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 0 }), true);
  // At top settled with no gesture -> preload allowed (view preserved).
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 0, gestureUpRecent: false, quiet: true }), true);
  // Landing position above 0 still guarded.
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 40 }), false);
  // Page 1 / restoring / past threshold / scrolling down: never.
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 0, rangeStart: 1 }), false);
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 0, restoring: true }), false);
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 2000, atLanding: false }), false);
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 300, atLanding: false, scrollingDown: true, gestureUpRecent: false }), false);
  // Normal upward scroll still allowed.
  assert.equal(upwardPrependAllowed({ ...base, scrollTop: 300, atLanding: false, scrollingUp: true, gestureUpRecent: false }), true);
});
