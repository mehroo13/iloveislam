// tests/v135-tafsir.test.mjs — v1.35 Tafsir Compare rebuild.
// Identity validation (surah/ayah/resource/language/version), group
// range labelling, HTML sanitising, stale-request cancellation
// (20 rapid source changes), failed-slot isolation at the fetch
// layer, and the reversible localStorage -> IndexedDB migration.
// Pure helpers compiled from real source; UI wiring asserted against
// component source. No network, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

function payload({ id = 169, langId = 38, verses = { '2:255': { id: 262 } }, text = '<p>Commentary</p>' } = {}) {
  return {
    tafsir: {
      verses,
      resource_id: id,
      resource_name: 'Ibn Kathir (Abridged)',
      language_id: langId,
      slug: 'en-tafisr-ibn-kathir',
      text,
    },
  };
}

test('identity: matching resource+language+ayah validates, carries version', () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir.ts');
    const v = T.validateTafsirResponse(payload(), 169, '2:255', { expectedLanguageId: 38 });
    assert.equal(v.text, 'Commentary');
    assert.equal(v.tafsirId, 169);
    assert.equal(v.languageId, 38);
    assert.equal(v.version, T.TAFSIR_IDENTITY_VERSION);
    assert.deepEqual(v.verseKeys, ['2:255']);
  } finally { c.cleanup(); }
});

test('identity: wrong scholar, wrong language, wrong ayah all refused', () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir.ts');
    // Another scholar's text under the picked name.
    assert.equal(T.validateTafsirResponse(payload({ id: 168 }), 169, '2:255'), null);
    // Right id, wrong language (Urdu payload for English source).
    assert.equal(
      T.validateTafsirResponse(payload({ langId: 174 }), 169, '2:255', { expectedLanguageId: 38 }),
      null,
    );
    // Another ayah's passage.
    assert.equal(
      T.validateTafsirResponse(payload({ verses: { '2:256': { id: 263 } } }), 169, '2:255'),
      null,
    );
    // No identity at all cannot be attributed.
    assert.equal(T.validateTafsirResponse({ tafsir: { text: 'x' } }, 169, '2:255'), null);
    assert.equal(T.validateTafsirResponse(null, 169, '2:255'), null);
    assert.equal(T.validateTafsirResponse(payload(), 169, '115:1'), null, 'surah out of range');
    assert.equal(T.validateTafsirResponse(payload(), 169, '2:0'), null, 'ayah out of range');
  } finally { c.cleanup(); }
});

test('identity: group commentary accepted inside range and labelled', () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir.ts');
    // Real shape: Tazkirul Urdu 818 at 2:255 covers 2:254-2:257.
    const v = T.validateTafsirResponse(
      payload({ id: 818, langId: 174, verses: { '2:254': {}, '2:255': {}, '2:256': {}, '2:257': {} } }),
      818, '2:255', { expectedLanguageId: 174 },
    );
    assert.ok(v);
    assert.equal(T.tafsirRangeLabel(v.verseKeys), '2:254–2:257');
    assert.equal(T.tafsirRangeLabel(['2:255']), '2:255');
    assert.equal(T.tafsirRangeLabel(['2:257', '2:255', '2:256']), '2:255–2:257', 'sorted');
    assert.equal(T.tafsirRangeLabel(['2:255', '2:257']), '2:255, 2:257', 'non-contiguous listed');
    assert.equal(T.tafsirRangeLabel([]), '');
    // Outside the group: refused.
    assert.equal(
      T.validateTafsirResponse(payload({ verses: { '2:254': {}, '2:255': {} } }), 169, '2:256'),
      null,
    );
  } finally { c.cleanup(); }
});

test('sanitise: script/style/iframe contents never survive, text kept', () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir.ts');
    const cases = [
      ['<p>Hello</p><script>alert(1)</script><p>World</p>', 'Hello\nWorld'],
      ['<style>body{display:none}</style>Text', 'Text'],
      ['<iframe src="https://evil.example">frame text</iframe>After', 'After'],
      ['<p onclick="alert(1)">Safe</p>', 'Safe'],
      ['<img src=x onerror=alert(1)>Caption', 'Caption'],
      ['Before<script>alert(1)', 'Before'], // unclosed script to EOF
      ['<<script>script>alert(1)</script>After', null], // malformed nesting: no alert text as code
      ['<!-- comment -->Visible', 'Visible'],
      ['Fish &amp; chips &lt;tag&gt;', 'Fish & chips <tag>'], // entities become inert text
      ['<h2>Heading</h2><p>Para one.</p><p>Para two.</p>', 'Heading\nPara one.\nPara two.'],
      ['<svg><a xlink:href="javascript:alert(1)"><text>click</text></a></svg>Real', 'Real'],
      ['Trailing fragment <p class="x', 'Trailing fragment'],
    ];
    for (const [html, expected] of cases) {
      const out = T.stripTafsirHtml(html);
      if (expected !== null) assert.equal(out, expected, html);
      assert.ok(!/<script|<iframe|onerror|onclick|javascript:/i.test(out), `unsafe residue: ${out}`);
    }
    assert.equal(T.stripTafsirHtml(null), '');
    assert.equal(T.stripTafsirHtml(undefined), '');
  } finally { c.cleanup(); }
});

test('stale-cancel: 20 rapid source changes leave exactly one current token', () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir.ts');
    const gate = new T.TafsirRequestGate();
    const tokens = Array.from({ length: 20 }, () => gate.begin());
    assert.equal(tokens.filter((t) => t.isCurrent()).length, 1);
    assert.ok(tokens[19].isCurrent());
    for (const t of tokens.slice(0, 19)) assert.ok(t.signal.aborted, 'superseded request aborted');
    gate.cancel();
    assert.ok(!tokens[19].isCurrent(), 'close cancels the last request too');
    assert.ok(tokens[19].signal.aborted);
  } finally { c.cleanup(); }
});

test('fetch: caller abort rejects and never caches; failure does not poison cache', async () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const T = c.load('app/hifz/lib/tafsir.ts');
    T.clearTafsirCache();
    const gate = new T.TafsirRequestGate();
    const token = gate.begin();
    const hanging = (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
        });
      });
    const pending = T.fetchValidatedTafsir('https://api.example', 169, '2:255', {
      fetchFn: hanging, signal: token.signal,
    });
    gate.begin(); // user changed source: previous request must die
    await assert.rejects(pending, /aborted/);
    assert.equal(T.getCachedTafsir(169, '2:255'), null, 'aborted result not cached');

    // Failed second request: rejects, first slot's cached text intact.
    const okFetch = async () => ({ ok: true, json: async () => payload() });
    const first = await T.fetchValidatedTafsir('https://api.example', 169, '2:255', { fetchFn: okFetch });
    assert.equal(first.text, 'Commentary');
    const failFetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    await assert.rejects(
      T.fetchValidatedTafsir('https://api.example', 168, '2:255', { fetchFn: failFetch }),
      /HTTP 500/,
    );
    assert.equal(T.getCachedTafsir(169, '2:255').text, 'Commentary', 'valid source survives other failure');
    assert.equal(T.getCachedTafsir(168, '2:255'), null);
    // Cache key carries the identity version.
    assert.match(T.tafsirCacheKey(169, '2:255'), new RegExp(`^v${T.TAFSIR_IDENTITY_VERSION}:169:2:255$`));
    // Wrong-language payload over the wire is refused, not cached.
    T.clearTafsirCache();
    const urduFetch = async () => ({ ok: true, json: async () => payload({ langId: 174 }) });
    await assert.rejects(
      T.fetchValidatedTafsir('https://api.example', 169, '2:255', {
        fetchFn: urduFetch, expectedLanguageId: 38,
      }),
      /did not match/,
    );
    assert.equal(T.getCachedTafsir(169, '2:255'), null);
  } finally { c.cleanup(); }
});

/* ---- migration with an in-memory adapter ---- */

function fakeAdapter({ failPut = false } = {}) {
  const entries = new Map();
  const meta = new Map();
  return {
    entries, meta,
    async get(k) { return entries.get(k) ?? null; },
    async putBatch(list) {
      if (failPut) throw new Error('QuotaExceededError');
      for (const e of list) entries.set(e.key, e);
    },
    async keys(prefix) { return [...entries.keys()].filter((k) => k.startsWith(prefix)); },
    async deletePrefix(prefix) {
      let n = 0;
      for (const k of [...entries.keys()]) if (k.startsWith(prefix)) { entries.delete(k); n++; }
      return n;
    },
    async getMeta(f) { return meta.get(f) === true; },
    async setMeta(f, v) { meta.set(f, v); },
  };
}

test('migration: copies offline texts, preserves bookmarks/notes, clears legacy only after verify', async () => {
  const c = compileTs('app/hifz/lib/tafsir.ts', 'app/hifz/lib/tafsir-study.ts', 'app/hifz/lib/tafsir-idb.ts');
  try {
    const I = c.load('app/hifz/lib/tafsir-idb.ts');
    let legacy = {
      offline: { '169:2:255': 'kursi text', '818:1:1': 'urdu text', '169:1:2': '  ' },
      bookmarks: ['169:2:255'],
      notes: { '169:2:255': 'my note' },
    };
    const adapter = fakeAdapter();
    const deps = {
      adapter,
      loadLegacy: () => legacy,
      saveLegacy: (s) => { legacy = s; return true; },
    };
    const r = await I.migrateTafsirOfflineToIdb(deps);
    assert.equal(r.status, 'migrated');
    assert.equal(r.copied, 2, 'empty entry not migrated');
    assert.equal((await adapter.get('169:2:255')).text, 'kursi text');
    assert.equal((await adapter.get('818:1:1')).text, 'urdu text');
    assert.deepEqual(legacy.offline, {}, 'legacy offline cleared after verified copy');
    assert.deepEqual(legacy.bookmarks, ['169:2:255'], 'bookmarks preserved');
    assert.deepEqual(legacy.notes, { '169:2:255': 'my note' }, 'notes preserved');
    // Idempotent.
    assert.equal((await I.migrateTafsirOfflineToIdb(deps)).status, 'already');
    // Reversible: rollback restores legacy texts, keeps bookmarks/notes.
    const back = await I.rollbackTafsirIdbMigration(deps);
    assert.equal(back.status, 'migrated');
    assert.equal(legacy.offline['169:2:255'], 'kursi text');
    assert.equal(legacy.offline['818:1:1'], 'urdu text');
    assert.deepEqual(legacy.bookmarks, ['169:2:255']);
  } finally { c.cleanup(); }
});

test('migration: IDB failure leaves the legacy store completely untouched', async () => {
  const c = compileTs('app/hifz/lib/tafsir.ts', 'app/hifz/lib/tafsir-study.ts', 'app/hifz/lib/tafsir-idb.ts');
  try {
    const I = c.load('app/hifz/lib/tafsir-idb.ts');
    const original = {
      offline: { '169:2:255': 'kursi text' },
      bookmarks: ['169:2:255'],
      notes: {},
    };
    let legacy = structuredClone(original);
    let saves = 0;
    const r = await I.migrateTafsirOfflineToIdb({
      adapter: fakeAdapter({ failPut: true }),
      loadLegacy: () => legacy,
      saveLegacy: (s) => { saves++; legacy = s; return true; },
    });
    assert.equal(r.status, 'failed');
    assert.equal(saves, 0, 'legacy never written on failure');
    assert.deepEqual(legacy, original, 'downloads/bookmarks/notes all preserved');
    // Nothing to migrate still succeeds and preserves the rest.
    legacy = { offline: {}, bookmarks: ['1:1'], notes: { '1:1': 'n' } };
    const r2 = await I.migrateTafsirOfflineToIdb({
      adapter: fakeAdapter(),
      loadLegacy: () => legacy,
      saveLegacy: (s) => { legacy = s; return true; },
    });
    assert.equal(r2.status, 'nothing');
    assert.deepEqual(legacy.bookmarks, ['1:1']);
  } finally { c.cleanup(); }
});

test('ui wiring: compare view modes, stacked/side-by-side, overscroll, safe area', () => {
  const cmp = read('app/hifz/components/TafsirCompare.tsx');
  assert.match(cmp, /modeTab\('read'/);
  assert.match(cmp, /modeTab\('compare'/);
  assert.match(cmp, /modeTab\('saved'/);
  assert.match(cmp, /md:grid-cols-2/, 'tablet side-by-side');
  assert.match(cmp, /grid gap-3 md:grid-cols-2/, 'mobile stacked full-width');
  assert.match(cmp, /overscrollBehavior: 'contain'/, 'no scroll chaining');
  assert.match(cmp, /safe-area-inset-top/);
  assert.match(cmp, /safe-area-inset-bottom/);
  assert.match(cmp, /aria-modal="true"/);
  assert.match(cmp, /TafsirRequestGate/, 'per-slot stale gate');
  assert.match(cmp, /data-tafsir-range/, 'group range labelled');
  assert.match(cmp, /lang=\{tafsirLangTag\(id\)\}/);
  assert.match(cmp, /dir=\{tafsirLangDir\(id\)\}/);
  assert.doesNotMatch(cmp, /dangerouslySetInnerHTML/, 'commentary never rendered as HTML');
  const block = read('app/hifz/components/TafsirBlock.tsx');
  assert.doesNotMatch(block, /dangerouslySetInnerHTML/);
  assert.match(block, /<TafsirCompare/, 'block compare opens dedicated view');
  // Reader: sheet is the dedicated view, Back closes it first, and
  // the reader itself is not unmounted (position preserved).
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.match(reader, /<TafsirCompare/);
  assert.match(reader, /if \(tafsirSheet\) \{\s*setTafsirSheet\(null\);/);
});
