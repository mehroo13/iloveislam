// tests/v117-mushaf.test.mjs — v1.17 mushaf/font corrections:
// strict font state machine (no timeout-to-ready), verified bundled
// fonts, edition-keyed glyph/font caches with Mushaf IDs 1/19,
// exact glyph pairing, corrupt-font detection, active-font delete
// protection, and elimination of artificial justification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/mushaf-font-state.ts',
  'app/hifz/lib/mushaf-packs.ts',
  'app/hifz/lib/qpc-glyphs.ts',
  'app/hifz/lib/mushaf-fixed-layout.ts',
  'app/hifz/lib/mushaf-edition.ts',
  'app/hifz/lib/kashida.ts',
);
const state = load('app/hifz/lib/mushaf-font-state.ts');
const packs = load('app/hifz/lib/mushaf-packs.ts');
const glyphs = load('app/hifz/lib/qpc-glyphs.ts');
const layout = load('app/hifz/lib/mushaf-fixed-layout.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

/* ---------------- state machine ---------------- */

test('font state machine: ready only via loading; failed only via retry', () => {
  const ok = [
    ['not-installed', 'downloading'],
    ['downloading', 'verifying'],
    ['verifying', 'loading'],
    ['loading', 'ready'],
    ['failed', 'downloading'],
    ['failed', 'loading'],
  ];
  for (const [a, b] of ok) assert.ok(state.canTransitionFontState(a, b), `${a}->${b}`);
  const bad = [
    ['not-installed', 'ready'],
    ['downloading', 'ready'],
    ['verifying', 'ready'],
    ['failed', 'ready'],
    ['ready', 'downloading'],
    ['ready', 'failed'],
  ];
  for (const [a, b] of bad) assert.ok(!state.canTransitionFontState(a, b), `${a}->${b} illegal`);
  // Illegal transition is a no-op (late async completion cannot
  // resurrect ready over a newer state).
  const failed = { state: 'failed', error: 'x' };
  assert.equal(state.transitionFontStatus(failed, 'ready'), failed);
  const retry = state.transitionFontStatus(failed, 'downloading');
  assert.equal(retry.state, 'downloading');
  assert.equal(retry.error, undefined);
});

/* ---------------- bundled font verification ---------------- */

test('verifyBundledFont: load + check both required', async () => {
  const good = { load: async () => [{}], check: () => true };
  assert.deepEqual(await state.verifyBundledFont(good, 'UthmanicHafs', 'بسم'), { ok: true });
  // Rejected load (the v1.16 catch-to-ready defect).
  const rejected = { load: async () => { throw new Error('nope'); }, check: () => true };
  assert.equal((await state.verifyBundledFont(rejected, 'UthmanicHafs', 'بسم')).ok, false);
  // Resolved but empty (unknown family).
  const empty = { load: async () => [], check: () => true };
  assert.equal((await state.verifyBundledFont(empty, 'Nope', 'بسم')).ok, false);
  // Loaded but check() miss — fallback would paint.
  const unchecked = { load: async () => [{}], check: () => false };
  assert.equal((await state.verifyBundledFont(unchecked, 'UthmanicHafs', 'بسم')).ok, false);
  // No FontFaceSet at all.
  assert.equal((await state.verifyBundledFont(null, 'UthmanicHafs', 'بسم')).ok, false);
  assert.equal((await state.verifyBundledFont(undefined, 'UthmanicHafs', 'بسم')).ok, false);
});

test('verifyBundledFont: delayed load is not ready until it settles', async () => {
  let resolveLoad;
  const slow = {
    load: () => new Promise((r) => { resolveLoad = r; }),
    check: () => true,
  };
  let settled = false;
  const pending = state.verifyBundledFont(slow, 'UthmanicHafs', 'بسم').then((r) => {
    settled = true;
    return r;
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(settled, false, 'no timeout converts loading into ready');
  resolveLoad([{}]);
  assert.deepEqual(await pending, { ok: true });
});

/* ---------------- corrupt font detection ---------------- */

test('isValidWoff2 rejects truncated/corrupt downloads', () => {
  const good = new Uint8Array(64);
  good.set([0x77, 0x4f, 0x46, 0x32]); // wOF2
  assert.ok(state.isValidWoff2(good.buffer));
  assert.ok(!state.isValidWoff2(new Uint8Array(10).buffer), 'truncated');
  const html = new TextEncoder().encode('<!DOCTYPE html><html>error page padding padding</html>');
  assert.ok(!state.isValidWoff2(html.buffer), 'error page is not a font');
  assert.ok(!state.isValidWoff2(new ArrayBuffer(0)));
});

/* ---------------- glyph pairing + edition keys ---------------- */

test('glyphMapMatchesVerses: exact word set only', () => {
  const verses = [
    { verse_key: '2:17', words: [{ position: 1 }, { position: 2 }, { position: 3 }] },
    { verse_key: '2:18', words: [{ position: 1 }, { position: 2 }] },
  ];
  const exact = { '2:17:1': 'a', '2:17:2': 'b', '2:17:3': 'c', '2:18:1': 'd', '2:18:2': 'e' };
  assert.ok(state.glyphMapMatchesVerses(exact, verses));
  const missing = { ...exact };
  delete missing['2:18:2'];
  assert.ok(!state.glyphMapMatchesVerses(missing, verses), 'partial map rejected');
  assert.ok(
    !state.glyphMapMatchesVerses({ ...exact, '2:19:1': 'f' }, verses),
    'foreign-edition extra word rejected',
  );
  assert.ok(!state.glyphMapMatchesVerses({ ...exact, '2:17:1': ' ' }, verses));
  assert.ok(!state.glyphMapMatchesVerses(null, verses));
  assert.ok(!state.glyphMapMatchesVerses(exact, []));
});

test('Mushaf IDs 1/19 in requests; caches never shared across editions', () => {
  assert.equal(packs.MUSHAF_ID_BY_EDITION['madani-1421'], 1);
  assert.equal(packs.MUSHAF_ID_BY_EDITION['madani-1441'], 19);
  assert.ok(glyphs.glyphApiUrl('madani-1421', 208).includes('mushaf=1&'));
  assert.ok(glyphs.glyphApiUrl('madani-1441', 208).includes('mushaf=19&'));
  assert.notEqual(
    glyphs.glyphCacheKey('madani-1421', 208),
    glyphs.glyphCacheKey('madani-1441', 208),
  );
  assert.ok(glyphs.glyphCacheKey('madani-1441', 208).includes('madani-1441/mushaf-19/code_v2-v4-r2'), 'v1.18 data-version bump');
  assert.notEqual(
    packs.fontCacheKey('madani-1421', 208),
    packs.fontCacheKey('madani-1441', 208),
  );
  assert.ok(packs.fontCacheKey('madani-1421', 208).includes('madani-1421/code_v2-v2/p208.woff2'));
  assert.ok(packs.fontCacheKey('madani-1441', 208).includes('madani-1441/code_v2-v4/p208.woff2'));
});

test('active-font registry protects rendering fonts from delete', () => {
  const release = packs.setActiveGlyphFont('madani-1421', 208);
  assert.deepEqual(packs.activeGlyphPages('madani-1421'), [208]);
  assert.deepEqual(packs.activeGlyphPages('madani-1441'), []);
  release();
  release(); // idempotent
  assert.deepEqual(packs.activeGlyphPages('madani-1421'), []);
});

/* ---------------- centring ---------------- */

test('short-line candidates: full-page last line is not centred', () => {
  const verses = [];
  for (let line = 1; line <= 15; line++) {
    verses.push({
      verse_key: '2:100',
      words: [{ line_number: line, char_type_name: 'word', position: line }],
    });
  }
  const fixed = layout.buildFixedSlots(50, verses, 15);
  assert.equal(layout.shortLineCandidates(fixed).size, 0, 'mid-surah page: nothing centres');
});

/* ---------------- source guards ---------------- */

test('reader: no timeout-to-ready, no silent generic font, retry UI present', () => {
  const s = read('app/hifz/components/MushafFixedPage.tsx');
  assert.ok(!s.includes('2500'), 'no 2.5s ready timeout');
  assert.ok(!s.includes('.catch(() => undefined)'), 'no catch-to-ready');
  assert.ok(s.includes('verifyBundledFont'));
  // v1.18: status/retry live in the shell strip OUTSIDE the frame.
  assert.ok(s.includes('onPageStatus'), 'status reported out of frame');
  assert.ok(!s.includes('data-glyph-font-status'), 'in-frame chip removed');
  const strip = read('app/hifz/components/MushafStatusStrip.tsx');
  assert.ok(strip.includes('status-retry') && strip.includes('status-download-now'));
  assert.ok(s.includes('glyphMapMatchesVerses'));
  assert.ok(s.includes('setActiveGlyphFont'));
  const css = read('app/globals.css');
  assert.ok(css.includes("font-family: 'UthmanicHafs';"), 'no generic fallback for Madani');
  assert.ok(css.includes("font-family: 'IndoPakNastaleeq';"), 'no generic fallback for Indo-Pak');
  assert.ok(!css.includes('text-align-last: justify'));
});

test('bismillah decoration never uses the QPC glyph font', () => {
  const s = read('app/hifz/components/MushafFixedPage.tsx');
  const bismillah = s.slice(s.indexOf('const renderBismillah'), s.indexOf('const renderBismillah') + 1600);
  assert.ok(!bismillah.includes('glyphFamily'), 'Unicode Bismillah in code_v2 font would tofu');
});

test('kashida module cannot mutate text (v1.19 measured justification)', () => {
  const s = read('app/hifz/lib/kashida.ts');
  // No tatweel insertion machinery, no text-node writes at all:
  // justification is presentation only (bounded word-spacing +
  // whole-line scale from planJustification).
  for (const banned of ['insertTatweel', 'eligibleOffsets', 'splitShortfall', 'MAX_TATWEEL', '.data =', 'textContent =', 'innerHTML']) {
    assert.ok(!s.includes(banned), banned);
  }
  assert.ok(s.includes('planJustification'), 'measured plan');
  assert.ok(s.includes('MAX_WORD_SPACING_EM'), 'word-spacing capped');
  assert.ok(s.includes('MIN_LINE_SCALE_X') && s.includes('MAX_LINE_SCALE_X'), 'scale bounded');
});

/* ---------------- font pack behaviour (mocked platform) ----------------
 * Cache Storage / FontFace / fetch are mocked; the code under test is
 * the real mushaf-packs module. Covers failed / incomplete /
 * delayed / corrupted downloads, resume, Wi-Fi-only, verification
 * and active-font delete protection as far as the VM allows. */

function installPlatformMocks() {
  const store = new Map(); // url -> {buf, headers}
  const cache = {
    async match(key) {
      const hit = store.get(key);
      if (!hit) return undefined;
      return new Response(hit.buf.slice(0), { headers: hit.headers });
    },
    async put(key, res) {
      store.set(key, {
        buf: await res.arrayBuffer(),
        headers: Object.fromEntries(res.headers.entries()),
      });
    },
    async delete(key) { return store.delete(key); },
    async keys() { return [...store.keys()].map((url) => ({ url })); },
  };
  const faces = new Set();
  class MockFontFace {
    constructor(family, buf) { this.family = family; this.buf = buf; }
    async load() { return this; }
  }
  const local = new Map();
  globalThis.caches = { open: async () => cache };
  globalThis.FontFace = MockFontFace;
  globalThis.document = {
    fonts: {
      add: (f) => faces.add(f.family),
      delete: (f) => faces.delete(f.family),
      check: (spec) => {
        const m = spec.match(/"([^"]+)"/);
        return m ? faces.has(m[1]) : false;
      },
    },
  };
  globalThis.window = {
    localStorage: {
      getItem: (k) => local.get(k) ?? null,
      setItem: (k, v) => local.set(k, v),
      removeItem: (k) => local.delete(k),
    },
    setTimeout,
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { connection: { type: 'wifi' } },
    configurable: true,
  });
  return { store, cache, faces, local };
}

function validFontBytes(seed = 1) {
  const buf = new Uint8Array(128);
  buf.set([0x77, 0x4f, 0x46, 0x32]); // wOF2
  buf[10] = seed & 0xff;
  buf[11] = (seed >> 8) & 0xff;
  return buf.buffer;
}

test('ensurePageFontDetailed: corrupt cache evicted + refetched; failures honest', async () => {
  const { store } = installPlatformMocks();
  const ed = 'madani-1421';
  // Corrupt cached entry (HTML error page) + good network.
  store.set(packs.fontCacheKey(ed, 4), {
    buf: new TextEncoder().encode('<html>error</html>'.padEnd(80, ' ')).buffer,
    headers: {},
  });
  globalThis.fetch = async () => new Response(validFontBytes(4), { status: 200 });
  const states = [];
  const ok = await packs.ensurePageFontDetailed(ed, 4, {
    sample: '\uFC41',
    onState: (s) => states.push(s.state),
  });
  assert.equal(ok.state, 'ready');
  assert.ok(ok.checksum && ok.checksum.length === 64);
  assert.ok(states.includes('verifying') && states.includes('loading'));
  // Cache now holds the good bytes under the edition key.
  assert.ok(store.has(packs.fontCacheKey(ed, 4)));

  // Corrupt network bytes: failed, never cached, never ready.
  globalThis.fetch = async () =>
    new Response(new TextEncoder().encode('not a font'.padEnd(80, ' ')), { status: 200 });
  const bad = await packs.ensurePageFontDetailed(ed, 5, { sample: '\uFC41' });
  assert.equal(bad.state, 'failed');
  assert.ok(!store.has(packs.fontCacheKey(ed, 5)));

  // Network failure: failed with reason (retry path exists in UI).
  globalThis.fetch = async () => { throw new Error('offline'); };
  const off = await packs.ensurePageFontDetailed(ed, 6, { sample: '\uFC41' });
  assert.equal(off.state, 'failed');
  assert.ok(off.error.length > 0);
});

test('ensurePageFontDetailed: delayed download stays downloading, not ready', async () => {
  installPlatformMocks();
  let resolveFetch;
  globalThis.fetch = () => new Promise((r) => { resolveFetch = r; });
  const states = [];
  const pending = packs.ensurePageFontDetailed('madani-1441', 4, {
    sample: '\uFC41',
    onState: (s) => states.push(s.state),
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(states.includes('downloading'));
  assert.ok(!states.includes('ready'), 'no false success while delayed');
  resolveFetch(new Response(validFontBytes(9), { status: 200 }));
  assert.equal((await pending).state, 'ready');
});


function readerPageResponse(url) {
  const page = Number(String(url).match(/reader-page\/(\d+)/)[1]);
  return new Response(JSON.stringify({
    page,
    verses: [{ verse_key: '1:1', juz_number: 1, hizb_number: 1, words: [{ position: 1, text_uthmani: 'x', text_indopak: 'x', line_number: 1, page_number: page, char_type_name: 'word' }] }],
    tajweed: {}, meta: { surahId: 1, surahName: 'Al-Fatihah', juz: 1, hizb: 1 },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

test('downloadPack: Wi-Fi-only, resume skips verified, corrupt re-downloaded, verify + delete', async () => {
  const { store, faces } = installPlatformMocks();
  const ed = 'madani-1441';
  let fetches = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('reader-page/')) return readerPageResponse(url);
    fetches++;
    const page = Number(String(url).match(/p(\d+)\.woff2/)[1]);
    return new Response(validFontBytes(page), { status: 200 });
  };
  // Wi-Fi-only on cellular: refused before any fetch.
  globalThis.navigator.connection.type = 'cellular';
  await assert.rejects(
    packs.downloadPack(ed, { wifiOnly: true }),
    /Wi-Fi only/,
  );
  assert.equal(fetches, 0);
  globalThis.navigator.connection.type = 'wifi';

  // Pre-cache page 1 (verified) and page 2 (corrupt).
  const p1 = validFontBytes(1);
  store.set(packs.fontCacheKey(ed, 1), {
    buf: p1,
    headers: { 'x-checksum-sha256': await packs.sha256Hex(p1) },
  });
  store.set(packs.fontCacheKey(ed, 2), {
    buf: new TextEncoder().encode('corrupt'.padEnd(80, ' ')).buffer,
    headers: {},
  });
  const progress = await packs.downloadPack(ed, { wifiOnly: true });
  assert.equal(progress.done, 604);
  assert.equal(fetches, 603, 'page 1 skipped (resume), corrupt page 2 re-downloaded');
  assert.ok(progress.bytesDone > 0 && progress.bytesDone < progress.bytesTotal);

  const v = await packs.verifyPackDetailed(ed);
  assert.equal(v.ok.length, 604);
  assert.deepEqual(v.corrupt, []);
  assert.deepEqual(v.missing, []);

  // Corrupt one file after download: verification names it.
  const key7 = packs.fontCacheKey(ed, 7);
  store.set(key7, { buf: validFontBytes(999), headers: store.get(key7).headers });
  const v2 = await packs.verifyPackDetailed(ed);
  assert.deepEqual(v2.corrupt, [7]);

  // Delete protects the actively-rendering page + removes faces.
  await packs.ensurePageFontDetailed(ed, 8, { sample: '\uFC41' });
  assert.ok(faces.has('QCF4-8'));
  const release = packs.setActiveGlyphFont(ed, 8);
  const del = await packs.deletePack(ed);
  assert.deepEqual(del.skippedActive, [8]);
  assert.equal(del.deleted, 603);
  assert.ok(store.has(packs.fontCacheKey(ed, 8)), 'active font kept');
  assert.ok(faces.has('QCF4-8'), 'active face kept');
  release();
  const del2 = await packs.deletePack(ed);
  assert.equal(del2.deleted, 1);
  assert.ok(!faces.has('QCF4-8'), 'deleted face removed from document.fonts');
});
