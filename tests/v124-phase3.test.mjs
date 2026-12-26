// v1.24 Phase 3 — cherry-picked correctness guards (ChatGPT comparison
// ADOPT items A1-A10, gated) + programme remainder guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('A1 afterPaint: fires after two frames; close between frames cancels', () => {
  const c = compileTs('app/hifz/lib/after-paint.ts');
  try {
    const { afterPaint } = c.load('app/hifz/lib/after-paint.ts');
    const queue = new Map(); let id = 0;
    const request = (cb) => { queue.set(++id, cb); return id; };
    const cancel = (i) => queue.delete(i);
    const pump = () => { const cbs = [...queue.values()]; queue.clear(); cbs.forEach((cb) => cb()); };
    let fired = 0;
    afterPaint(() => fired++, request, cancel);
    pump(); assert.equal(fired, 0);
    pump(); assert.equal(fired, 1);
    // Close between frame 1 and frame 2: must never fire.
    const cancelFn = afterPaint(() => fired++, request, cancel);
    pump(); cancelFn(); pump();
    assert.equal(fired, 1);
    // Close before any frame.
    const cancel2 = afterPaint(() => fired++, request, cancel);
    cancel2(); pump(); pump();
    assert.equal(fired, 1);
  } finally { c.cleanup(); }
});

test('A1: all 7 overlay sites use afterPaint, none keep double-rAF', () => {
  for (const f of ['ChapterSheet', 'MushafTypeScreen', 'ReaderDashboard', 'ReaderGift', 'ReaderMistakes', 'ReaderSearch', 'ReaderSettings']) {
    const s = read(`app/hifz/components/${f}.tsx`);
    assert.ok(s.includes('afterPaint(() => setShown(true))'), f);
    assert.ok(!s.includes('requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))'), f);
  }
});

test('A2 recordCoachSession returns success only on first insert', () => {
  const c = compileTs('app/hifz/lib/session-records.ts');
  try {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    };
    const { recordCoachSession } = c.load('app/hifz/lib/session-records.ts');
    const rec = { id: 't1', date: new Date().toISOString(), range: 'Al-Fatihah 1:1', surah: 'Al-Fatihah', durationSec: 60, accuracy: 100, mistakes: 0 };
    assert.equal(recordCoachSession(rec), true);
    assert.equal(recordCoachSession(rec), false, 'duplicate must not earn credit again');
    assert.equal(recordCoachSession({ id: 'bad' }), false);
  } finally { delete globalThis.localStorage; c.cleanup(); }
  const rs = read('app/hifz/lib/reader-sessions.ts');
  assert.ok(rs.includes('if (!recordCoachSession(record)) return null;'), 'minutes only after a persisted record');
});

test('A3 sync outbox: single read-write transaction + close', () => {
  const s = read('app/hifz/lib/sync.ts');
  assert.ok(!s.includes("db.transaction(OUTBOX_STORE, 'readonly')"), 'no split read-then-write');
  assert.equal((s.match(/db\.close\(\)/g) || []).length >= 2, true);
  assert.ok(s.includes('onversionchange'));
});

test('A4 verified deletion: helper + both databases + honest reporting', async () => {
  const c = compileTs('app/hifz/lib/store.ts');
  try {
    const { deleteDatabaseVerified } = c.load('app/hifz/lib/store.ts');
    const mk = (event) => ({ deleteDatabase: () => { const r = {}; queueMicrotask(() => r[event]?.()); return r; } });
    assert.equal(await deleteDatabaseVerified(mk('onsuccess'), 'x', 1000), true);
    assert.equal(await deleteDatabaseVerified(mk('onblocked'), 'x', 1000), false);
    assert.equal(await deleteDatabaseVerified(mk('onerror'), 'x', 1000), false);
    assert.equal(await deleteDatabaseVerified({ deleteDatabase: () => ({}) }, 'x', 30), false, 'timeout is failure');
  } finally { c.cleanup(); }
  const store = read('app/hifz/lib/store.ts');
  assert.ok(store.includes("deleteDatabaseVerified(indexedDB, 'ili-hifz-outbox')"));
  assert.ok(store.includes('deleteDatabaseVerified(indexedDB, DB_NAME)'));
  for (const f of ['app/hifz/components/AccountSection.tsx', 'app/hifz/settings/DetailContent.tsx']) {
    assert.ok(!read(f).includes('indexedDB.deleteDatabase'), `${f}: no fire-and-forget delete`);
  }
});

test('A5 edition-switch race guard present; Fit behaviour untouched', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('editionSwitchSequence'));
  assert.ok(s.includes('if (switchSequence !== editionSwitchSequence.current) return;'));
  assert.ok(s.includes('setPages({ [target]: data })'));
  assert.ok(s.includes('if (ed === editionRef.current) {'), 'non-selected fetch must not commit');
});

test('A6 duplicate/conflicting word guard in both regroup paths + retry', () => {
  for (const f of ['app/hifz/lib/mushaf-layouts.ts', 'app/hifz/lib/mushaf-layout-client.ts']) {
    const s = read(f);
    assert.ok(s.includes('Conflicting Quran word'), f);
    assert.ok(s.includes('entry.words.find((word) => word.position === w.position)'), f);
  }
  assert.ok(read('app/hifz/lib/mushaf-layout-client.ts').includes('cache.delete(edition)'));
});

test('A7 network/abort guards', () => {
  const dn = read('app/hifz/lib/download-network.ts');
  assert.ok(dn.includes('request === sequence'));
  const packs = read('app/hifz/lib/mushaf-packs.ts');
  assert.ok(packs.includes('if (signal?.aborted) ctrl.abort();'));
  assert.ok(packs.includes('if (signal?.aborted) onAbort();'));
  assert.ok(read('app/hifz/components/SettingsScreens.tsx').includes('subscribeNetworkChanges'));
});

test('A8 gated page integrity: legacy continued-ayah cache stays valid', () => {
  const c = compileTs('app/hifz/lib/reader-page-integrity.ts');
  try {
    const { validateReaderPage } = c.load('app/hifz/lib/reader-page-integrity.ts');
    // Legacy trimmed entry: first ayah continues from previous page
    // (first word position 9), no verse-level text_uthmani.
    const legacy = { page: 42, verses: [{ verse_key: '2:255', words: [
      { position: 9, text_uthmani: 'ٱلْحَىُّ', line_number: 1, page_number: 42 },
      { position: 10, text_uthmani: 'ٱلْقَيُّومُ', line_number: 1, page_number: 42 },
    ] }] };
    assert.equal(validateReaderPage(legacy, 42).ok, true, 'legacy offline page must stay valid');
    const dup = { page: 42, verses: [{ verse_key: '2:255', words: [
      { position: 1, text_uthmani: 'ٱللَّهُ' }, { position: 1, text_uthmani: 'ٱللَّهُ' },
    ] }] };
    assert.equal(validateReaderPage(dup, 42).ok, false);
    assert.equal(validateReaderPage(legacy, 43).ok, false, 'page mismatch');
    assert.equal(validateReaderPage({ page: 1, verses: [] }, 1).ok, false);
    const empty = { page: 1, verses: [{ verse_key: '1:1', words: [{ position: 1, text_uthmani: '' }] }] };
    assert.equal(validateReaderPage(empty, 1).ok, false);
  } finally { c.cleanup(); }
  const cache = read('app/hifz/lib/reader-page-cache.ts');
  assert.ok(cache.includes('inFlight'), 'request coalescing');
  assert.ok(!/AbortSignal\.timeout|setTimeout\(\(\) => ctrl\.abort/.test(cache), 'no 15s fetch timeout (R5 rejected)');
});

test('A9 leaderboard Retry + A10 history batching', () => {
  const s = read('app/hifz/components/ReaderDashboard.tsx');
  assert.ok(s.includes('setBoardAttempt((n) => n + 1)'));
  assert.ok(s.includes("t('common.retry')"));
  assert.ok(s.includes('recent.slice(0, visibleSessions)'));
  assert.ok(s.includes('useState(20)'));
});

test('REJECT items stay rejected: no polish/deep dictionaries, no continue card dup', () => {
  const i18n = readI18nSource();
  assert.ok(!i18n.includes('UI_POLISH') && !i18n.includes('UI_DEEP'));
  assert.ok(!read('app/hifz/components/ReaderDashboard.tsx').includes('readReaderSavedPos()'));
});
