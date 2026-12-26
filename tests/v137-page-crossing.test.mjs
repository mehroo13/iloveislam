// tests/v137-page-crossing.test.mjs — v1.37 mic page-transition fix.
// Pure logic (lib/mic-page-crossing) + ReaderScreen wiring guards.
// Real-engine evidence: tools/mic-v137-page-crossing-verify.mjs
// (before: Original greenAfterPageEnd=0/0, surah-cross words2=0;
// after: both variants green across page + surah boundaries).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, skipUnlessPresent } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/mic-page-crossing.ts');
const C = load('app/hifz/lib/mic-page-crossing.ts');
const reader = readFileSync(join(repoRoot, 'app/hifz/components/ReaderScreen.tsx'), 'utf8');
const gradlePath = join(repoRoot, 'android/app/build.gradle');
const gradle = existsSync(gradlePath) ? readFileSync(gradlePath, 'utf8') : '';

const verse = (key, words) => ({
  verse_key: key,
  words: [...words.map((w) => ({ text_uthmani: w })), { char_type_name: 'end', text_uthmani: '۝' }],
});
// Madani p2 = 2:1-5, p3 starts 2:6 (fixture shape, short texts).
const page2 = [verse('2:3', ['a', 'b']), verse('2:4', ['c', 'd', 'e']), verse('2:5', ['f', 'g'])];
const page3 = [verse('2:6', ['h', 'i']), verse('2:7', ['j']), verse('2:8', ['k', 'l', 'm'])];

test('extended passage crosses the page end, deduped, in order, end marks excluded', () => {
  const ext = C.extendedExpected(2, [page2, page3, page2]);
  assert.equal(ext.surah, 2);
  assert.equal(ext.fromAyah, 3);
  assert.equal(ext.toAyah, 8);
  assert.deepEqual(ext.ayahs.map((a) => a.ayah), [3, 4, 5, 6, 7, 8]);
  assert.equal(ext.ayahs[1].text, 'c d e');
  // other surahs never leak into a single-surah session passage
  const mixed = C.extendedExpected(2, [[verse('1:7', ['x']), ...page2]]);
  assert.equal(mixed.fromAyah, 3);
  assert.equal(C.extendedExpected(9, [page2]), null);
});

test('pageExpected keeps first surah only (Listen/activeExpected unchanged)', () => {
  const p = C.pageExpected([verse('113:5', ['a']), verse('114:1', ['b'])]);
  assert.equal(p.surah, 113);
  assert.equal(p.toAyah, 5);
});

test('cap: 700 words / 60 ayahs, at least two ayahs, long ayah kept', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ surah: 2, ayah: i + 1, text: 'w '.repeat(20).trim() }));
  const capped = C.capSessionAyahs(many);
  assert.ok(capped.length <= 60);
  assert.ok(capped.reduce((n, a) => n + a.text.split(/\s+/).length, 0) <= 720);
  const long = [{ text: 'w '.repeat(900).trim() }, { text: 'x' }, { text: 'y' }];
  assert.equal(C.capSessionAyahs(long).length, 2);
});

test('adjacent page turn during recording keeps take; far jump/edition/idle do not', () => {
  const base = { micState: 'recording', prevPage: 2, nextPage: 3, editionChanged: false };
  assert.equal(C.keepTakeOnPageChange(base), true); // one-page forward
  assert.equal(C.keepTakeOnPageChange({ ...base, prevPage: 3, nextPage: 2 }), true); // back
  assert.equal(C.keepTakeOnPageChange({ ...base, nextPage: 50 }), false); // far jump
  assert.equal(C.keepTakeOnPageChange({ ...base, nextPage: 2 }), false); // no turn
  assert.equal(C.keepTakeOnPageChange({ ...base, editionChanged: true }), false);
  assert.equal(C.keepTakeOnPageChange({ ...base, micState: 'processing' }), false);
  assert.equal(C.keepTakeOnPageChange({ ...base, micState: 'idle' }), false);
});

const boundary = (over) => C.boundaryAction({
  segmentSurah: 2, passageEndAyah: 16, surahAyahCount: 286,
  lastLocked: { surah: 2, ayah: 5 }, topmost: { surah: 2, ayah: 4 }, holdingMs: 0,
  ...over,
});

test('boundary: extend before passage end, extend-topmost past it, none mid-passage', () => {
  assert.equal(boundary({}), 'none');
  assert.equal(boundary({ lastLocked: { surah: 2, ayah: 13 } }), 'none');
  assert.equal(boundary({ lastLocked: { surah: 2, ayah: 14 } }), 'extend');
  assert.equal(boundary({ lastLocked: { surah: 2, ayah: 16 } }), 'extend');
  assert.equal(boundary({ topmost: { surah: 2, ayah: 17 } }), 'extend-topmost');
  // topmost of another surah is the existing surah-boundary path, not extend
  assert.equal(boundary({ topmost: { surah: 3, ayah: 1 } }), 'none');
  assert.equal(boundary({ segmentSurah: null, passageEndAyah: null }), 'none');
});

test('boundary: next-surah only at surah end + locked final + holding/topmost-next', () => {
  const end = {
    segmentSurah: 1, passageEndAyah: 7, surahAyahCount: 7,
    lastLocked: { surah: 1, ayah: 7 }, topmost: { surah: 1, ayah: 6 }, holdingMs: 0,
  };
  assert.equal(C.boundaryAction(end), 'none'); // lock-quiet alone never fires
  assert.equal(C.boundaryAction({ ...end, holdingMs: 1500 }), 'next-surah');
  assert.equal(C.boundaryAction({ ...end, topmost: { surah: 2, ayah: 1 } }), 'next-surah');
  assert.equal(C.boundaryAction({ ...end, lastLocked: { surah: 1, ayah: 6 }, holdingMs: 9000 }), 'none');
  // last surah has no next
  assert.equal(C.boundaryAction({
    segmentSurah: 114, passageEndAyah: 6, surahAyahCount: 6,
    lastLocked: { surah: 114, ayah: 6 }, topmost: { surah: 114, ayah: 6 }, holdingMs: 9000,
  }), 'none');
});

test('highlight filter: split ayah lit words show on both pages, others scoped out', () => {
  const hl = new Set(['2:5:1', '2:6:3', '2:7:1', '3:1:1']);
  assert.deepEqual(
    [...C.filterHighlightsForPage(hl, [{ verse_key: '2:5' }, { verse_key: '2:6' }])].sort(),
    ['2:5:1', '2:6:3'],
  );
  // continuation page renders 2:6 again under the same verse_key
  assert.deepEqual(
    [...C.filterHighlightsForPage(hl, [{ verse_key: '2:6' }, { verse_key: '2:7' }])].sort(),
    ['2:6:3', '2:7:1'],
  );
});

test('wiring: one mic extends, page turn keeps take, watcher rolls over', () => {
  // No variant gate left anywhere in the reader (one mic only).
  assert.ok(!reader.includes('micVariant'));
  assert.ok(reader.includes('const sessionAyahs = capSessionAyahs(slicedAyahs);'));
  assert.ok(reader.includes('keepTakeOnPageChange({'));
  assert.ok(reader.includes('page-turn-keeps-take'));
  assert.ok(reader.includes('boundaryAction({'));
  assert.ok(reader.includes("restartTake('next-surah'"));
  assert.ok(reader.includes("restartTake('page-boundary'"));
  assert.ok(reader.includes('rollover-no-extension'));
  assert.ok(reader.includes('segmentPassageEndRef'));
  // v1.36 preserved: tap = listening, green ON/OFF, mic only from button.
  assert.ok(reader.includes('reader.tapListenOn'));
});

test('version 2.0 code 58, test package gate intact in source', { skip: skipUnlessPresent('android') }, () => {
  assert.ok(gradle.includes('versionCode 58'));
  assert.ok(gradle.includes('versionName "2.0"'));
  assert.ok(gradle.includes('applicationId "life.iloveislam.app"'));
});

test('page-cross repair: restart extends, topmost retries, tracking follows', () => {
  // Restart segment takes the extended passage, not visible-page only.
  assert.ok(reader.includes('Page-crossing root cause (phone report)'));
  assert.ok(reader.includes('const extended = expectedForSurah(startAyah.surah);'));
  // A proved no-extension end must not block a manual-turn topmost retry.
  assert.ok(reader.includes("action === 'extend' && endKey && rolloverFailedEndRef.current === endKey"));
  // Blue tracking frontier drives follow-scroll (green deferred).
  assert.ok(reader.includes('follow-scroll must track it across the page'));
  assert.ok(reader.includes('[playingWordKey, highlightedWords, mistakeMap, layoutMode]'));
  // One mic: restart reuses the same prepared web capture.
  assert.ok(reader.includes('await newSession.startMic(prepared, { skipTapBufferFeed: true })'));
  assert.ok(!reader.includes('nativeCapture'));
});
