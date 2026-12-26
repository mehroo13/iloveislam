// tests/v62-mic-start.test.mjs — Workstream C mic start-position fixes.
// 1. Bare ?surah=N anchors on that surah's first ayah (mid-page starts
//    were declared against the previous surah's tail: no highlight).
// 2. A stale jump target scrolled away from no longer overrides the
//    live topmost ayah in a continuous list; one-page keeps it.
// 3. Edition switch carries the chosen surah/ayah into the new print.
// 4. No-lock rescue rolls onto a visible different surah start only
//    when nothing has locked and the tracker is holding.
// 5. Split-ayah reference text is the complete ayah (server payload
//    text_uthmani), never the page fragment — word numbers canonical.
// 6. Reader wiring: deep link / edition / recite-again / retry keep
//    the start intent (source guards).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/mic-start.ts', 'app/hifz/lib/mic-page-crossing.ts');
const { deepLinkMicAnchor, jumpTargetStillIntent, editionSwitchIntent, noLockRescueSurah } =
  load('app/hifz/lib/mic-start.ts');
const { pageExpected, extendedExpected } = load('app/hifz/lib/mic-page-crossing.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('deep link: bare surah anchors on its first ayah; explicit ayah wins', () => {
  assert.equal(deepLinkMicAnchor({ surah: 68, ayah: null }), '68:1');
  assert.equal(deepLinkMicAnchor({ surah: 68, ayah: '68:5' }), '68:5');
  assert.equal(deepLinkMicAnchor({ surah: null, ayah: null }), null);
  assert.equal(deepLinkMicAnchor({ surah: 115, ayah: null }), null);
});

test('jump target intent: continuous stale target loses, one-page keeps', () => {
  const base = { visible: true, viewportTop: 100, viewportHeight: 600 };
  // Landed at the top: intent.
  assert.equal(jumpTargetStillIntent({ ...base, continuous: true, targetTop: 114 }), true);
  // Scrolled past it (above viewport): stale.
  assert.equal(jumpTargetStillIntent({ ...base, continuous: true, targetTop: 40 }), false);
  // Scrolled up so it sits low in the viewport: stale.
  assert.equal(jumpTargetStillIntent({ ...base, continuous: true, targetTop: 500 }), false);
  // One-page fitted page: mid-page header is the intent.
  assert.equal(jumpTargetStillIntent({ ...base, continuous: false, targetTop: 500 }), true);
  assert.equal(jumpTargetStillIntent({ ...base, continuous: false, visible: false, targetTop: 114 }), false);
});

test('edition switch carries chosen surah and ayah into the new print', () => {
  const a = editionSwitchIntent({
    jumpSurah: { id: 68, page: 564 }, lastRestoreAyah: '68:1',
    topAyah: '67:30', targetPage: 570, jumpSurahPage: 571,
  });
  assert.deepEqual(a.jumpSurah, { id: 68, page: 571 });
  assert.deepEqual(a.lastRestore, { page: 570, ayah: '68:1' });
  const b = editionSwitchIntent({
    jumpSurah: null, lastRestoreAyah: null,
    topAyah: '36:1', targetPage: 440, jumpSurahPage: null,
  });
  assert.equal(b.jumpSurah, null);
  assert.deepEqual(b.lastRestore, { page: 440, ayah: '36:1' });
});

test('no-lock rescue: only never-locked + holding + visible other surah start', () => {
  const base = {
    segmentSurah: 67, lastLocked: null, holdingMs: 4000,
    visibleSurahStarts: [{ surah: 68, top: 300 }],
    viewportTop: 100, viewportHeight: 600,
  };
  assert.equal(noLockRescueSurah(base), 68);
  assert.equal(noLockRescueSurah({ ...base, lastLocked: { surah: 67, ayah: 30 } }), null);
  assert.equal(noLockRescueSurah({ ...base, holdingMs: 1000 }), null);
  assert.equal(noLockRescueSurah({ ...base, visibleSurahStarts: [{ surah: 67, top: 300 }] }), null);
  assert.equal(noLockRescueSurah({ ...base, visibleSurahStarts: [{ surah: 68, top: 650 }] }), null);
});

const verse = (key, words, extra = {}) => ({
  verse_key: key,
  words: words.map((w, i) => ({ position: w[0], text_uthmani: w[1], char_type_name: 'word' })),
  ...extra,
});

test('split ayah: complete text_uthmani beats the page fragment', () => {
  // Ayah continuing from the previous page: only words 4-5 on this
  // page, no readerReference (server regroup shape), full text present.
  const frag = verse('2:13', [[4, 'd'], [5, 'e']], { text_uthmani: 'a b c d e' });
  const next = verse('2:14', [[1, 'f'], [2, 'g']], { text_uthmani: 'f g' });
  const p = pageExpected([frag, next]);
  assert.equal(p.ayahs[0].text, 'a b c d e', 'reference is the complete ayah');
  // Legacy trimmed text shorter than the words-join: words win.
  const trimmed = verse('2:13', [[1, 'a'], [2, 'b'], [3, 'c']], { text_uthmani: 'a' });
  assert.equal(pageExpected([trimmed]).ayahs[0].text, 'a b c');
  // Extended merge keeps the fuller copy.
  const head = verse('2:13', [[1, 'a'], [2, 'b'], [3, 'c']], { text_uthmani: 'a b c d e' });
  const ext = extendedExpected(2, [[head], [frag, next]]);
  assert.equal(ext.ayahs[0].text, 'a b c d e');
});

test('reader wiring keeps start intent on every entry path', () => {
  const r = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(r.includes('deepLinkMicAnchor(link)'), 'deep-link surah anchor');
  assert.ok(r.includes('setJumpSurah(link.surah ? { id: link.surah, page: target } : null)'));
  assert.ok(r.includes('editionSwitchIntent({'), 'edition switch intent');
  assert.ok(r.includes('jumpTargetStillIntent({'), 'stale target guard');
  assert.ok(r.includes('noLockRescueSurah({'), 'no-lock rescue');
  assert.ok(r.includes('onClick={() => toggleMic()}'), 'recite-again via toggleMic');
  assert.ok(r.includes('void startMic(lastMicStartRef.current ?? undefined)'), 'retry same start');
  assert.ok(!r.includes('void startMic();'), 'no bare startMic bypass remains');
  const server = read('app/hifz/lib/mushaf-layouts.ts');
  assert.ok(server.includes('readerReference: full.map'), 'server regroup reference parity');
});

test('entry context: single-word start declares following ayahs until lockable', () => {
  const { ensureEntryContext } = load('app/hifz/lib/mic-page-crossing.ts');
  const mk = (surah, ayah, n) => ({ surah, ayah, text: Array.from({ length: n }, () => 'w').join(' ') });
  // 2:1 alone (1 word) -> context through 2:3 (1+7+9 >= 10 at 2:2? 1+7=8 <10, +9=17)
  const all = [mk(2, 1, 1), mk(2, 2, 7), mk(2, 3, 9), mk(2, 4, 20)];
  const out = ensureEntryContext([all[0]], all, { surah: 2, ayah: 1 });
  assert.deepEqual(out.map((a) => a.ayah), [1, 2, 3]);
  // Already enough: unchanged.
  assert.deepEqual(ensureEntryContext(all.slice(0, 3), all, { surah: 2, ayah: 1 }).map((a) => a.ayah), [1, 2, 3]);
  // Surah end: backward slack, never crosses into next surah.
  const tail = [mk(114, 4, 3), mk(114, 5, 3), mk(114, 6, 3), mk(1, 1, 4)];
  const outTail = ensureEntryContext([tail[2]], tail, { surah: 114, ayah: 6 });
  assert.deepEqual(outTail.map((a) => `${a.surah}:${a.ayah}`), ['114:4', '114:5', '114:6']);
  // Gap in loaded list stops extension.
  const gap = [mk(36, 1, 1), mk(36, 3, 20)];
  assert.deepEqual(ensureEntryContext([gap[0]], gap, { surah: 36, ayah: 1 }).map((a) => a.ayah), [1]);
});
