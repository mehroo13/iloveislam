// v1.27 (Labs v1.26 adoptions): study fetch validation/status/
// dedupe/abort, translation resource_id integrity, search epoch
// guard, offline page 13 languages, accessibility targets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

function verse(surah, ayah, translationId = 20) {
  return {
    verse_key: `${surah}:${ayah}`,
    verse_number: ayah,
    text_uthmani: 'uthmani',
    text_indopak: 'indopak',
    audio: { url: 'a.mp3' },
    translations: [{ resource_id: translationId, text: 'translation' }],
  };
}

test('study validation: ids, sequence, text, incomplete + missing translation', () => {
  const c = compileTs('app/hifz/lib/study-fetch.ts');
  try {
    const m = c.load('app/hifz/lib/study-fetch.ts');
    assert.ok(m.isValidTranslationId(20) && m.isValidTranslationId(131));
    assert.ok(!m.isValidTranslationId(99999));
    assert.ok(m.isValidReciterId(7) && !m.isValidReciterId(999));
    const full = { verses: [verse(1, 1), verse(1, 2)] };
    assert.equal(m.validateChapterVerses(full, 1, 2, 20).status, 'ready');
    // Incomplete chapter (286-ayah surah arriving short) = missing.
    assert.equal(m.validateChapterVerses(full, 2, 286, 20).status, 'missing');
    // Wrong verse_key / empty text / wrong translation resource.
    const bad = { verses: [verse(1, 1), { ...verse(1, 2), verse_key: '1:3' }] };
    assert.equal(m.validateChapterVerses(bad, 1, 2, 20).status, 'missing');
    const empty = { verses: [verse(1, 1), { ...verse(1, 2), text_uthmani: ' ' }] };
    assert.equal(m.validateChapterVerses(empty, 1, 2, 20).status, 'missing');
    const wrongTr = { verses: [verse(1, 1, 22), verse(1, 2, 22)] };
    const r = m.validateChapterVerses(wrongTr, 1, 2, 20);
    assert.equal(r.status, 'missing', 'another translation is never dressed as the picked one');
    assert.equal(m.validateChapterVerses(null, 1, 2, 20).status, 'failed');
    // pickTranslation by resource_id, not [0].
    const multi = { translations: [{ resource_id: 22, text: 'wrong' }, { resource_id: 20, text: 'right' }] };
    assert.equal(m.pickTranslation(multi, 20), 'right');
    assert.equal(m.pickTranslation(multi, 85), null);
    // by_key verse_key must match request.
    assert.equal(m.validateVerseByKey({ verse: verse(67, 1) }, '67:1', 20).status, 'ready');
    assert.equal(m.validateVerseByKey({ verse: verse(67, 2) }, '67:1', 20).status, 'missing');
  } finally { c.cleanup(); }
});

test('study fetch: dedupe in-flight, abort = cancelled, invalid ids fail fast', async () => {
  const c = compileTs('app/hifz/lib/study-fetch.ts');
  try {
    const m = c.load('app/hifz/lib/study-fetch.ts');
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true, json: async () => ({ verses: [verse(112, 1), verse(112, 2), verse(112, 3), verse(112, 4)] }) };
    };
    const opts = { apiBase: 'https://api.example', surahId: 112, ayahCount: 4, translationId: 20, reciterId: 7, fetchFn };
    const [a, b] = await Promise.all([m.fetchChapterStudy(opts), m.fetchChapterStudy(opts)]);
    assert.equal(calls, 1, 'deduped');
    assert.equal(a.status, 'ready');
    assert.equal(a.loadedReciterId, 7);
    assert.equal(b.status, 'ready');
    const bad = await m.fetchChapterStudy({ ...opts, translationId: 99999 });
    assert.equal(bad.status, 'failed');
    const ctrl = new AbortController();
    const hang = (url, o) => new Promise((_, reject) =>
      o.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }));
    const p = m.fetchChapterStudy({ ...opts, surahId: 113, ayahCount: 5, fetchFn: hang, signal: ctrl.signal });
    ctrl.abort();
    assert.equal((await p).status, 'cancelled');
  } finally { c.cleanup(); }
});

test('study UI: status machine, retry keys, play disabled on reciter mismatch', () => {
  const surah = read('app/hifz/components/SurahClient.tsx');
  assert.ok(surah.includes('fetchChapterStudy'));
  assert.ok(surah.includes("tr('reader.translationFailed'"), 'missing status localized');
  assert.ok(surah.includes("tr('surah.reloadError'"), 'failed status localized');
  assert.ok(surah.includes('loadedReciterId !== reciterId'), 'play disabled on reciter mismatch');
  assert.ok(surah.includes("t('common.retry')"), 'localized retry');
  const ayah = read('app/hifz/components/AyahClient.tsx');
  assert.ok(ayah.includes('validateVerseByKey'));
  assert.ok(ayah.includes('loadedReciterId !== reciterId'));
  assert.ok(ayah.includes("t('reader.translationFailed')") && ayah.includes("t('surah.reloadError')"));
  // Keys exist in all 13 dictionaries.
  const i18n = readI18nSource();
  for (const key of ['reader.translationFailed', 'surah.reloadError', 'search.error']) {
    assert.equal(i18n.split(`'${key}'`).length - 1, 13, key);
  }
});

test('search epoch guard + localized error; translation picked by resource_id', () => {
  const s = read('app/hifz/components/UnifiedSearch.tsx');
  assert.ok(s.includes('searchEpochRef'), 'epoch guard present');
  assert.ok(s.includes('const stale = () => searchEpochRef.current !== epoch'));
  assert.ok(s.includes("setError(t('search.error'))"), 'localized error state');
  assert.ok(s.includes('e.resource_id ==='), 'resource_id pick');
  assert.ok(!s.includes('translations[0].text'), 'no blind translations[0]');
});

test('offline page: 13 languages, theme/RTL/safe-area/focus, saved links + retry', () => {
  const html = read('public/offline.html');
  for (const code of ['en', 'ar', 'ur', 'fr', 'id', 'ms', 'ru', 'hi', 'tr', 'es', 'de', 'ha', 'pt']) {
    assert.ok(html.includes(`"${code}":`), code);
  }
  for (const href of ['"/"', '/hifz/bookmarks', '/hifz/my-progress', '/hifz/plans', '/hifz', '/hifz/recite', '/hifz/test', '/hifz/juz-amma']) {
    assert.ok(html.includes(href), href);
  }
  assert.ok(html.includes('safe-area-inset'), 'safe-area');
  assert.ok(html.includes(':focus-visible'), 'focus-visible');
  assert.ok(html.includes("lang === 'ar' || lang === 'ur'"), 'RTL aware');
  assert.ok(html.includes('data-theme="dark"') && html.includes('data-theme="sepia"'), 'theme aware');
  assert.ok(html.includes('min-height:48px'), '48px targets');
  assert.ok(html.includes('window.location.reload()'), 'retry');
});

test('accessibility: aria-modal sheet, 48x48 close, 48dp targets, overflow-wrap', () => {
  const cmp = read('app/hifz/components/TafsirCompare.tsx');
  assert.ok(cmp.includes('aria-modal="true"'));
  assert.ok(cmp.includes('width: 48, height: 48'), '48x48 close');
  assert.ok(cmp.includes('[overflow-wrap:anywhere]'));
  const block = read('app/hifz/components/TafsirBlock.tsx');
  assert.ok(block.includes('min-h-12'), '48dp retry');
  assert.ok(block.includes('break-words'), 'overflow-wrap');
  const surah = read('app/hifz/components/SurahClient.tsx');
  assert.ok(surah.includes('min-h-12 min-w-12'), '48dp play target');
});
