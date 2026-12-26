// tests/v133-tafsir.test.mjs — v1.33 slice C: tafsir aria placeholder,
// offline-save cancellation / resume-skip / completeness, honest
// storage-failure reporting. Pure helpers compiled from real source;
// aria + cancel wiring asserted against component source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));

test('aria: reader.tafsirFor interpolates {key} everywhere, never {ref}', () => {
  const mushaf = read('app/hifz/components/MushafFixedPage.tsx');
  assert.match(mushaf, /aria-label=\{translate\('reader\.tafsirFor'\)\.replace\('\{key\}', g\.verseKey\)\}/);
  assert.doesNotMatch(mushaf, /reader\.tafsirFor'\)\.replace\('\{ref\}'/);
  // Every tafsirFor call site uses the placeholder the strings carry.
  for (const f of ['app/hifz/components/MushafFixedPage.tsx', 'app/hifz/components/ReaderAltViews.tsx', 'app/hifz/components/ReaderScreen.tsx']) {
    for (const m of read(f).matchAll(/reader\.tafsirFor'\)\.replace\('\{(\w+)\}'/g)) {
      assert.equal(m[1], 'key', `${f} replaces {${m[1]}}`);
    }
  }
  // All 13 locales carry exactly {key} for this label.
  const i18n = readI18nSource();
  const labels = [...i18n.matchAll(/'reader\.tafsirFor': '([^']*)'/g)].map((m) => m[1]);
  assert.equal(labels.length, 13);
  for (const label of labels) {
    assert.deepEqual([...label.matchAll(/\{(\w+)\}/g)].map((m) => m[1]), ['key'], label);
  }
});

test('tafsirBlock: cancel button + abort wiring + failure message present', () => {
  // v1.35: the save/cancel machinery lives in the shared hook both
  // the block and the compare Saved tab use.
  const block = read('app/hifz/components/TafsirBlock.tsx');
  const hook = read('app/hifz/components/tafsir-offline-hook.ts');
  assert.match(block, /t\('common\.cancel'\)/);
  assert.match(hook, /new AbortController\(\)/);
  assert.match(hook, /abortRef\.current\?\.abort\(\)/);
  assert.match(hook, /offlineVerseKeys\(/, 'resume-skip set re-read from storage');
  assert.match(hook, /verifiedSaved === required/, 'complete only at required');
  assert.match(block, /t\('tafsir\.failed'\)/);
});

test('fetchBounded: cancellation stops new work, keeps in-flight result', async () => {
  const c = compileTs('app/hifz/lib/tafsir-study.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir-study.ts');
    const controller = new AbortController();
    const calls = [];
    const resolvers = new Map();
    const fn = (item, signal) => {
      calls.push(item);
      assert.equal(signal, controller.signal);
      return new Promise((resolve) => resolvers.set(item, () => resolve(`text-${item}`)));
    };
    const pending = T.fetchBounded(['1:1', '1:2', '1:3', '1:4'], 1, fn, undefined, controller.signal);
    await tick();
    assert.deepEqual(calls, ['1:1']);
    resolvers.get('1:1')();
    await tick(); await tick();
    assert.deepEqual(calls, ['1:1', '1:2']);
    controller.abort();
    resolvers.get('1:2')();
    const got = await pending;
    assert.deepEqual(calls, ['1:1', '1:2'], 'no new fetch starts after abort');
    assert.deepEqual([...got.keys()].sort(), ['1:1', '1:2'], 'in-flight success kept for resume');
  } finally { c.cleanup(); }
});

test('fetchBounded: already-aborted signal fetches nothing; progress counts successes', async () => {
  const c = compileTs('app/hifz/lib/tafsir-study.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir-study.ts');
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const got = await T.fetchBounded(['1:1'], 2, async (k) => { calls++; return k; }, undefined, controller.signal);
    assert.equal(calls, 0);
    assert.equal(got.size, 0);
    const progress = [];
    const got2 = await T.fetchBounded(['1:1', '1:2', '1:3'], 1, async (k) => {
      if (k === '1:2') throw new Error('network');
      return k;
    }, (done, total, succeeded) => progress.push([done, total, succeeded]));
    assert.equal(got2.size, 2);
    assert.deepEqual(progress, [[1, 3, 1], [2, 3, 1], [3, 3, 2]], 'failed attempt does not inflate succeeded');
  } finally { c.cleanup(); }
});

test('resume-skip + completeness: only missing fetched, complete only at required', async () => {
  const c = compileTs('app/hifz/lib/tafsir-study.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir-study.ts');
    const keys = ['112:1', '112:2', '112:3', '112:4'];
    // 112:1 saved, 112:2 empty (not verified), another source saved.
    const store = { offline: { '169:112:1': 'real text', '169:112:2': '  ', '17:112:3': 'other source' }, bookmarks: [], notes: {} };
    assert.deepEqual(T.missingTafsirKeys(store, 169, keys), ['112:2', '112:3', '112:4']);
    assert.equal(T.countByTafsir(store, 169, keys), 1);
    assert.equal(T.countByTafsir(store, 169), 1, 'empty + other-source entries do not count');
    assert.deepEqual(T.tafsirCompleteness(store, 169, keys), { saved: 1, required: 4, complete: false });
    // Resume: fetch only the missing set, merge, then complete.
    const fetched = [];
    const got = await T.fetchBounded(T.missingTafsirKeys(store, 169, keys), 2, async (k) => { fetched.push(k); return `t-${k}`; });
    assert.deepEqual(fetched.sort(), ['112:2', '112:3', '112:4'], 'saved 112:1 never refetched');
    got.forEach((v, k) => { store.offline[`169:${k}`] = v; });
    assert.deepEqual(T.tafsirCompleteness(store, 169, keys), { saved: 4, required: 4, complete: true });
    // Whole-tafsir scale: 6235/6236 is not complete.
    const all = Array.from({ length: 6236 }, (_, i) => `1:${i + 1}`);
    const whole = { offline: {}, bookmarks: [], notes: {} };
    for (const k of all.slice(0, 6235)) whole.offline[`169:${k}`] = 'x';
    assert.deepEqual(T.tafsirCompleteness(whole, 169, all), { saved: 6235, required: 6236, complete: false });
    whole.offline[`169:${all[6235]}`] = 'x';
    assert.equal(T.tafsirCompleteness(whole, 169, all).complete, true);
    assert.equal(T.tafsirCompleteness(whole, 169, []).complete, false);
  } finally { c.cleanup(); }
});

test('saveTafsirStudy returns boolean: quota failure is not silent', () => {
  const c = compileTs('app/hifz/lib/tafsir-study.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir-study.ts');
    const store = { offline: { '169:1:1': 'x' }, bookmarks: [], notes: {} };
    let written = null;
    assert.equal(T.saveTafsirStudy(store, { setItem: (k, v) => { written = [k, v]; } }), true);
    assert.equal(written[0], T.TAFSIR_STUDY_KEY);
    assert.equal(T.saveTafsirStudy(store, { setItem: () => { throw new Error('QuotaExceededError'); } }), false);
    assert.equal(T.saveTafsirStudy(store, null), false);
  } finally { c.cleanup(); }
});
