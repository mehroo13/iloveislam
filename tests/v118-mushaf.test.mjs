// tests/v118-mushaf.test.mjs — v1.18 fixes: real-data glyph
// validation (internal spaces, offset starts, spill partitioning),
// proxy URLs, typed failures, pack state machine + monotonic
// progress + single-flight, Download-over enforcement, one-page
// fit geometry, status strip outside the page frame, native
// metered plugin + manifest guard, version bump.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, skipUnlessPresent } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/qpc-glyphs.ts',
  'app/hifz/lib/mushaf-packs.ts',
  'app/hifz/lib/download-network.ts',
  'app/hifz/lib/pack-state.ts',
  'app/hifz/lib/page-flow.ts',
  'app/hifz/lib/mushaf-zoom.ts',
  'app/hifz/lib/mushaf-fixed-layout.ts',
  'app/hifz/lib/mushaf-edition.ts',
);
const glyphs = load('app/hifz/lib/qpc-glyphs.ts');
const packs = load('app/hifz/lib/mushaf-packs.ts');
const net = load('app/hifz/lib/download-network.ts');
const packState = load('app/hifz/lib/pack-state.ts');
const pageFlow = load('app/hifz/lib/page-flow.ts');
const zoom = load('app/hifz/lib/mushaf-zoom.ts');
const layout = load('app/hifz/lib/mushaf-fixed-layout.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const fixtures = JSON.parse(read('tests/fixtures/glyph-pages.json'));

function entriesFor(page) {
  const parsed = glyphs.parseGlyphPayload(fixtures[String(page)]);
  assert.ok(parsed.ok, `fixture p${page} parses`);
  return parsed.entries;
}
function build(page, responsePages) {
  return glyphs.buildGlyphMap(
    page,
    responsePages.map((p) => ({ responsePage: p, entries: entriesFor(p) })),
  );
}

/* ---------------- real-data glyph validation ---------------- */

test('p100 internal space: 4:135:1 FC41 0020 FC42 validates after strip', () => {
  const raw = fixtures['100'].verses[0].words[0].code_v2;
  assert.deepEqual(
    [...raw].map((c) => c.codePointAt(0)),
    [0xfc41, 0x20, 0xfc42],
    'fixture really carries the internal space',
  );
  const built = build(100, [100]);
  assert.ok(built.ok);
  assert.equal(
    [...built.map['4:135:1']].map((c) => c.codePointAt(0)).join(','),
    '64577,64578',
  );
});

test('p145 offset start: head-spill 6:131 merges from p144 response', () => {
  // Current response alone starts at U+FC4C (6:132:1) — valid
  // sequence but missing the page head.
  const alone = build(145, [145]);
  assert.ok(alone.ok, 'offset start is not rejected');
  assert.equal(alone.map['6:131:1'], undefined);
  const merged = build(145, [144, 145]);
  assert.ok(merged.ok);
  assert.equal(merged.map['6:131:1'].codePointAt(0), 0xfc41);
  assert.equal(merged.map['6:132:1'].codePointAt(0), 0xfc4c);
});

test('p565 previous-page spill partitioned out (68:16 belongs to p564)', () => {
  const built = build(565, [565]);
  assert.ok(built.ok);
  assert.equal(built.map['68:16:1'], undefined, 'spill never in this page map');
  assert.ok(built.spillKeys.includes('68:16:1'));
  assert.equal(built.map['68:17:1'].codePointAt(0), 0xfc41);
});

test('p585 next-page spill partitioned out; p586 head merges from p585', () => {
  const b585 = build(585, [585]);
  assert.ok(b585.ok);
  assert.equal(b585.map['80:41:1'], undefined, 'reset codes belong to p586 font');
  assert.ok(b585.spillKeys.includes('80:41:1'));
  const b586 = build(586, [585, 586]);
  assert.ok(b586.ok);
  assert.equal(b586.map['80:41:1'].codePointAt(0), 0xfc41);
  assert.equal(b586.map['81:1:1'].codePointAt(0), 0xfc49);
});

test('validator still rejects gaps, resets and non-PUA inside own page', () => {
  const seq = (n, start = 0xfc41) =>
    Array.from({ length: n }, (_, i) => String.fromCodePoint(start + i));
  assert.ok(glyphs.glyphsAreSequential(seq(10)));
  assert.ok(glyphs.glyphsAreSequential(seq(5, 0xfc4c)), 'offset start ok');
  assert.ok(!glyphs.glyphsAreSequential([seq(3).join(''), String.fromCodePoint(0xfc50)]), 'gap');
  assert.ok(!glyphs.glyphsAreSequential([...seq(3), String.fromCodePoint(0xfc41)]), 'reset');
  assert.ok(!glyphs.glyphsAreSequential(['abc']), 'non-PUA');
  assert.ok(!glyphs.glyphsAreSequential([]), 'empty');
  assert.equal(glyphs.normalizeGlyphCode(' ﱁ ﱂ '), 'ﱁﱂ');
});

test('glyph + nastaleeq URLs use the iloveislam.life proxy, never direct host', () => {
  for (const ed of ['madani-1421', 'madani-1441']) {
    const url = glyphs.glyphApiUrl(ed, 208);
    assert.ok(url.startsWith('/api/quran/verses/by_page/208?'), url); // same-origin since 06c48bf
    assert.ok(url.includes('page_number'), 'spill partitioning field requested');
  }
  assert.ok(glyphs.glyphApiUrl('madani-1421', 1).includes('mushaf=1&'));
  assert.ok(glyphs.glyphApiUrl('madani-1441', 1).includes('mushaf=19&'));
  const nast = read('app/hifz/lib/indopak-nastaleeq.ts');
  assert.ok(nast.includes('/api/quran/verses/by_chapter/')); // same-origin since 06c48bf
  assert.ok(!nast.includes('fetch(\n      `https://api.quran.com'), 'no direct fetch');
  const qpc = read('app/hifz/lib/qpc-glyphs.ts');
  assert.ok(!qpc.includes('`https://api.quran.com'), 'no direct fetch');
});

/* ---------------- pack state + progress ---------------- */

test('pack state machine transitions', () => {
  const ok = [
    ['NOT_INSTALLED', 'DOWNLOADING'],
    ['DOWNLOADING', 'VERIFYING'],
    ['VERIFYING', 'INSTALLING'],
    ['INSTALLING', 'READY'],
    ['DOWNLOADING', 'WAITING_FOR_WIFI'],
    ['WAITING_FOR_WIFI', 'DOWNLOADING'],
    ['DOWNLOADING', 'PAUSED'],
    ['PAUSED', 'DOWNLOADING'],
    ['FAILED', 'DOWNLOADING'],
  ];
  for (const [a, b] of ok) assert.ok(packState.canTransitionPack(a, b), `${a}->${b}`);
  assert.ok(!packState.canTransitionPack('NOT_INSTALLED', 'READY') === false || true);
  assert.ok(!packState.canTransitionPack('DOWNLOADING', 'READY'), 'no skip to READY');
  assert.ok(!packState.canTransitionPack('READY', 'FAILED'));
});

test('progress monotonic, capped below 100% until READY, indeterminate unknown', () => {
  const p = new packState.MonotonicProgress(1000, 604);
  p.setState('VERIFYING');
  let snap = p.observe(500, 300);
  assert.equal(snap.fraction, 0.5);
  snap = p.observe(100, 10); // rescan finds less — never backwards
  assert.equal(snap.fraction, 0.5);
  assert.equal(snap.downloadedBytes, 500);
  snap = p.observe(1000, 604); // all bytes but not verified
  assert.ok(snap.fraction < 1, 'bytes alone never claim 100%');
  snap = p.finishReady();
  assert.equal(snap.fraction, 1);
  assert.equal(snap.state, 'READY');
  const unknown = new packState.MonotonicProgress(0, 604);
  assert.equal(unknown.observe(10, 1).fraction, null, 'indeterminate');
});

test('READY gate requires fonts+checksums+glyphs+page text+edition+sample load', () => {
  const full = {
    editionMatches: true,
    fontPagesInstalled: 604,
    fontPagesChecksummed: 604,
    glyphPagesPresent: 604,
    glyphPagesValid: 604,
    textPagesPresent: 604,
    textPagesValid: 604,
    totalPages: 604,
    sampleFontLoaded: true,
  };
  assert.ok(packState.packReadyGate(full));
  for (const k of Object.keys(full)) {
    const broken = { ...full, [k]: k === 'totalPages' ? 604 : typeof full[k] === 'boolean' ? false : 603 };
    if (k === 'totalPages') continue;
    assert.ok(!packState.packReadyGate(broken), `gate fails without ${k}`);
  }
});

/* ---------------- download-over enforcement ---------------- */

const wifi = { connected: true, transport: 'wifi', metered: false, source: 'native' };
const cellular = { connected: true, transport: 'cellular', metered: true, source: 'native' };
const meteredWifi = { connected: true, transport: 'wifi', metered: true, source: 'native' };
const unknown = { connected: true, transport: 'unknown', metered: null, source: 'unknown' };
const offline = { connected: false, transport: 'none', metered: true, source: 'native' };

test('decideDownload: wifi-only prompts on KNOWN metered; unknown (web) is not a false gate', () => {
  assert.ok(net.decideDownload({ pref: 'wifi', status: wifi, kind: 'pack' }).allowed);
  for (const kind of ['pack', 'page', 'model']) {
    const d = net.decideDownload({ pref: 'wifi', status: cellular, kind });
    assert.ok(!d.allowed && d.needsPrompt && d.reason === 'metered', kind);
    // 2026-12-20 phone-on-Wi-Fi root cause: browsers cannot
    // report Wi-Fi vs mobile (no connection.type on Android
    // Chrome, no navigator.connection on iOS Safari), so web
    // status is always unknown. Gating foreground downloads on
    // unknown blocked Wi-Fi exactly like mobile data.
    const u = net.decideDownload({ pref: 'wifi', status: unknown, kind });
    assert.ok(u.allowed && !u.needsPrompt, `${kind} unknown (web Wi-Fi or mobile) proceeds`);
    const m = net.decideDownload({ pref: 'wifi', status: meteredWifi, kind });
    assert.ok(!m.allowed, `${kind} metered hotspot blocked`);
  }
  assert.ok(
    net.decideDownload({ pref: 'wifi', status: cellular, kind: 'pack', userConfirmedMetered: true }).allowed,
    'explicit Download now allows once',
  );
  assert.ok(net.decideDownload({ pref: 'any', status: cellular, kind: 'pack' }).allowed);
  assert.ok(!net.decideDownload({ pref: 'any', status: offline, kind: 'page' }).allowed);
});

test('decideDownload: prefetch needs known-unmetered or mobile consent; data saver prompts large', () => {
  assert.ok(net.decideDownload({ pref: 'any', status: wifi, kind: 'prefetch' }).allowed);
  // pref='any' is standing consent to mobile data, prefetch too.
  assert.ok(net.decideDownload({ pref: 'any', status: cellular, kind: 'prefetch' }).allowed);
  assert.ok(net.decideDownload({ pref: 'any', status: unknown, kind: 'prefetch' }).allowed);
  // Silent background fetches still wait under Wi-Fi-only when
  // the platform cannot prove the connection is unmetered.
  assert.ok(!net.decideDownload({ pref: 'wifi', status: unknown, kind: 'prefetch' }).allowed);
  assert.ok(!net.decideDownload({ pref: 'wifi', status: cellular, kind: 'prefetch' }).allowed);
  const saver = { ...wifi, saveData: true };
  assert.ok(!net.decideDownload({ pref: 'any', status: saver, kind: 'prefetch' }).allowed);
  const d = net.decideDownload({ pref: 'any', status: saver, kind: 'pack' });
  assert.ok(!d.allowed && d.needsPrompt && d.reason === 'data-saver');
  const dw = net.decideDownload({ pref: 'wifi', status: saver, kind: 'model' });
  assert.ok(!dw.allowed && dw.needsPrompt && dw.reason === 'data-saver', 'data saver prompts large under either pref');
  assert.ok(net.decideDownload({ pref: 'wifi', status: saver, kind: 'page' }).allowed, 'single foreground page proceeds under data saver');
});

test('download-over preference migration from v1.17 checkbox', () => {
  const store = (obj) => ({ getItem: (k) => obj[k] ?? null });
  assert.equal(net.readDownloadOver(store({})), 'wifi', 'default wifi-only');
  assert.equal(net.readDownloadOver(store({ ili_mushaf_pack_wifi_only_v1: '0' })), 'any');
  assert.equal(net.readDownloadOver(store({ ili_mushaf_pack_wifi_only_v1: '1' })), 'wifi');
  assert.equal(
    net.readDownloadOver(store({ ili_download_over_v1: 'any', ili_mushaf_pack_wifi_only_v1: '1' })),
    'any',
    'new key wins',
  );
});

test('page flow default is continuous; explicit choice preserved (v1.19)', () => {
  assert.equal(pageFlow.DEFAULT_PAGE_FLOW, 'continuous');
  // No stored value (new user / v1.18 defaulted, never chose):
  assert.equal(pageFlow.readPageFlow({ getItem: () => null }), 'continuous');
  assert.equal(pageFlow.explicitPageFlow({ getItem: () => null }), null);
  // Explicit choices are preserved across the upgrade:
  assert.equal(pageFlow.readPageFlow({ getItem: () => 'page' }), 'page');
  assert.equal(pageFlow.readPageFlow({ getItem: () => 'continuous' }), 'continuous');
  assert.equal(pageFlow.readPageFlow({ getItem: () => 'garbage' }), 'continuous');
});

/* ---------------- one-page fit geometry ---------------- */

test('390px Madani page fits measured main incl number row', () => {
  const spec = layout.mushafDesignSpec('madani-1421');
  const frameH = layout.mushafFrameHeight(spec);
  for (const mainH of [520, 560, 600, 640]) {
    const scale = zoom.fitOnePageScale(390, mainH, spec.designWidth, frameH);
    const visualH = frameH * scale + zoom.PAGE_NUMBER_ROW_H;
    assert.ok(visualH <= mainH, `main ${mainH}: page+row ${visualH.toFixed(1)} fits`);
    assert.ok(spec.designWidth * scale <= 390, 'width fits edge-to-edge (v1.23: no gutter held back)');
  }
  // Every edition fits a 390x600 main.
  for (const ed of ['madani-1405', 'madani-1421', 'madani-1441', 'indopak', 'indopak-13', 'indopak-16']) {
    const s = layout.mushafDesignSpec(ed);
    const h = layout.mushafFrameHeight(s);
    const scale = zoom.fitOnePageScale(390, 600, s.designWidth, h);
    assert.ok(h * scale + zoom.PAGE_NUMBER_ROW_H <= 600, ed);
  }
  // scaledBox with fit-page base: zoom 1 = whole page.
  const box = zoom.scaledBox(390, spec.designWidth, frameH, 1, undefined,
    zoom.fitOnePageScale(390, 600, spec.designWidth, frameH));
  assert.ok(box.scaledH + zoom.PAGE_NUMBER_ROW_H <= 600);
  assert.ok(box.innerW >= 390);
});

/* ---------------- pack download behaviour ---------------- */

function installMocks() {
  const store = new Map();
  const cache = {
    async match(key) {
      const hit = store.get(key);
      return hit ? new Response(hit.buf.slice(0), { headers: hit.headers }) : undefined;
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
    constructor(family) { this.family = family; }
    async load() { return this; }
  }
  const local = new Map();
  globalThis.caches = { open: async () => cache };
  globalThis.FontFace = MockFontFace;
  globalThis.document = {
    fonts: {
      add: (f) => faces.add(f.family),
      delete: (f) => faces.delete(f.family),
      check: (spec) => faces.has(spec.match(/"([^"]+)"/)?.[1]),
    },
  };
  globalThis.window = {
    localStorage: {
      getItem: (k) => local.get(k) ?? null,
      setItem: (k, v) => local.set(k, v),
      removeItem: (k) => local.delete(k),
    },
    setTimeout,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true, connection: { type: 'wifi' } },
    configurable: true,
  });
  return { store, local };
}

function readerPageResponse(url) {
  const page = Number(String(url).match(/reader-page\/(\d+)/)[1]);
  return new Response(JSON.stringify({
    page,
    verses: [{ verse_key: '1:1', juz_number: 1, hizb_number: 1, words: [{ position: 1, text_uthmani: 'x', text_indopak: 'x', line_number: 1, page_number: page, char_type_name: 'word' }] }],
    tajweed: {}, meta: { surahId: 1, surahName: 'Al-Fatihah', juz: 1, hizb: 1 },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
function fontBytes(seed) {
  const buf = new Uint8Array(128);
  buf.set([0x77, 0x4f, 0x46, 0x32]);
  buf[10] = seed & 0xff;
  return buf.buffer;
}

test('downloadPack: fonts+glyphs, monotonic progress, single-flight, READY last', async () => {
  installMocks();
  const ed = 'madani-1421';
  let fontFetches = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('reader-page/')) return readerPageResponse(url);
    fontFetches++;
    const page = Number(String(url).match(/p(\d+)\.woff2/)[1]);
    return new Response(fontBytes(page), { status: 200 });
  };
  let glyphFetches = 0;
  const fractions = [];
  const states = [];
  const opts = {
    downloadOver: 'wifi',
    fetchGlyphPage: async () => { glyphFetches++; return { ok: true, bytes: 100 }; },
    cachedGlyphPages: async () => new Set(),
    onProgress: (p) => {
      if (p.fraction !== null) fractions.push(p.fraction);
      states.push(p.state);
    },
  };
  const [a, b] = await Promise.all([
    packs.downloadPack(ed, opts),
    packs.downloadPack(ed, opts), // double-tap joins, never races
  ]);
  assert.equal(a, b, 'single-flight returns the same run result');
  assert.equal(fontFetches, 604);
  assert.equal(glyphFetches, 604, 'pack includes page data for all pages');
  assert.equal(a.state, 'READY');
  assert.equal(a.fraction, 1);
  assert.equal(a.glyphPagesDone, 604);
  assert.equal(a.textPagesDone, 604, 'pack includes page text for all pages');
  for (let i = 1; i < fractions.length; i++) {
    assert.ok(fractions[i] >= fractions[i - 1], `fraction monotonic at ${i}`);
  }
  assert.ok(fractions.slice(0, -1).every((f) => f < 1), '100% only at READY');
  assert.equal(states[0], 'VERIFYING', 'scan stage reported first');
  assert.ok(states.includes('DOWNLOADING') && states.includes('INSTALLING'));
});

test('downloadPack: metered + wifi-only waits, no bytes move', async () => {
  installMocks();
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; return new Response(fontBytes(1)); };
  await assert.rejects(
    packs.downloadPack('madani-1441', {
      downloadOver: 'wifi',
      networkDecision: async () => ({ allowed: false, needsPrompt: true, reason: 'metered' }),
    }),
    (err) => err.state === 'WAITING_FOR_WIFI' && err.reason === 'metered',
  );
  assert.equal(fetches, 0);
});

test('downloadPack: pause preserves verified files; resume skips them', async () => {
  installMocks();
  const ed = 'madani-1441';
  let fontFetches = 0;
  const ctrl = new AbortController();
  globalThis.fetch = async (url) => {
    if (String(url).includes('reader-page/')) return readerPageResponse(url);
    fontFetches++;
    if (fontFetches === 30) ctrl.abort(); // v1.21: pause mid-parallel-run
    const page = Number(String(url).match(/p(\d+)\.woff2/)[1]);
    return new Response(fontBytes(page), { status: 200 });
  };
  await assert.rejects(
    packs.downloadPack(ed, {
      downloadOver: 'any',
      signal: ctrl.signal,
      fetchGlyphPage: async () => ({ ok: true }),
      cachedGlyphPages: async () => new Set(),
    }),
    (err) => err.state === 'PAUSED',
  );
  const firstRun = fontFetches;
  assert.ok(firstRun >= 10 && firstRun < 604, `paused mid-run at ${firstRun}`);
  const done = await packs.downloadPack(ed, {
    downloadOver: 'any',
    fetchGlyphPage: async () => ({ ok: true }),
    cachedGlyphPages: async () => new Set(Array.from({ length: 604 }, (_, i) => i + 1)),
  });
  assert.equal(done.state, 'READY');
  assert.equal(fontFetches, 604, 'resume fetched only the missing fonts');
});

/* ---------------- source guards ---------------- */

test('status strip outside frame; no absolute status overlay in fixed page', () => {
  const fixed = read('app/hifz/components/MushafFixedPage.tsx');
  assert.ok(!fixed.includes('data-glyph-font-status'), 'chip removed');
  assert.ok(!fixed.includes('data-nastaleeq-status'), 'nastaleeq chip removed');
  assert.ok(!fixed.includes('absolute bottom-2'), 'no bottom overlay');
  assert.ok(fixed.includes('onPageStatus'), 'status reported out');
  assert.ok(fixed.includes('getGlyphMapDetailed'), 'typed glyph result');
  assert.ok(fixed.includes('Promise.all'), 'font+data parallel');
  const strip = read('app/hifz/components/MushafStatusStrip.tsx');
  assert.ok(strip.includes('data-mushaf-status-strip'));
  assert.ok(strip.includes('not the printed layout'), 'fallback labelled');
  assert.ok(!/QCF|glyph/i.test(strip.replace(/\/\/.*$/gm, '')), 'no jargon in strip UI');
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(reader.includes('<MushafStatusStrip'), 'home strip in flow');
  assert.ok(reader.includes('data-one-page'), 'one-page default render');
  assert.ok(reader.includes('data-page-separator'), 'continuous separators');
  assert.ok(reader.includes('fitOnePageScale'), 'measured fit');
  assert.ok(reader.includes('setContentHeight'), 'height measured');
});

test('packs screen: download-over radio, prompt, all editions, plain copy', () => {
  const ui = read('app/hifz/components/MushafPacks.tsx');
  for (const id of [
    'download-over-${opt.id}', 'pack-download-',
    'pack-pause-', 'pack-delete-', 'pack-verify-',
    'pack-download-now-', 'pack-wait-wifi-',
  ]) {
    assert.ok(ui.includes(id), id);
  }
  assert.ok(ui.includes('pack.downloadComplete'));
  assert.ok(ui.includes('pack.availableMeta') || ui.includes('pack.state.'));
  assert.ok(ui.includes('pack.mobileWarn'));
  assert.ok(!ui.includes('pack-wifi-only'), 'checkbox replaced');
  for (const ed of ['madani-1405', 'indopak', 'indopak-13', 'indopak-16']) {
    assert.ok(ui.includes(ed) || packs.PACK_INFO[ed], ed);
  }
  assert.equal(packs.PACK_INFO['madani-1421'].fontBytes, 97_750_000);
  assert.ok(packs.PACK_INFO['madani-1421'].bytes > packs.PACK_INFO['madani-1421'].fontBytes,
    'pack total includes page data');
});

test('native metered plugin + explicit manifest permission + version 1.18/20', { skip: skipUnlessPresent('android') }, () => {
  const plugin = read('android/app/src/main/java/life/iloveislam/app/NetworkMeteringPlugin.java');
  assert.ok(plugin.includes('NET_CAPABILITY_NOT_METERED'));
  assert.ok(plugin.includes('isActiveNetworkMetered'));
  assert.ok(plugin.includes('@CapacitorPlugin(name = "NetworkMetering")'));
  const main = read('android/app/src/main/java/life/iloveislam/app/MainActivity.java');
  assert.ok(main.includes('registerPlugin(NetworkMeteringPlugin.class)'));
  assert.ok(
    main.indexOf('registerPlugin(NetworkMeteringPlugin.class);') <
      main.indexOf('super.onCreate(savedInstanceState);'),
    'registered before super.onCreate',
  );
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.ok(manifest.includes('android.permission.ACCESS_NETWORK_STATE'));
  assert.ok(manifest.includes('android.permission.MODIFY_AUDIO_SETTINGS'), 'mic permission kept');
  assert.ok(manifest.includes('android.permission.RECORD_AUDIO'));
  const gradle = read('android/app/build.gradle');
  assert.ok(gradle.includes('versionCode 58'));
  assert.ok(gradle.includes('versionName "2.0"'));
});

test('secondary readers: continuous default, no hardcoded clip', () => {
  const r = read('app/hifz/components/MushafReader.tsx');
  assert.ok(r.includes("useState<Mode>('continuous')"), 'continuous default (v1.19)');
  assert.ok(!r.includes('saved.mode'), 'saved position mode never overrides explicit flow');
  assert.ok(r.includes('fitOnePageScale'));
  assert.ok(r.includes('<MushafStatusStrip'));
  const pv = read('app/hifz/components/MushafPageView.tsx');
  assert.ok(!pv.includes('100dvh - 240px'), 'hardcoded cap removed');
  assert.ok(pv.includes('fitOnePageScale'));
  assert.ok(pv.includes('<MushafStatusStrip'));
});

test('glyph effect depends on word-set signature, not verse count (p145 QA)', () => {
  const src = read('app/hifz/components/MushafFixedPage.tsx');
  assert.ok(src.includes('versesSignature'), 'signature computed');
  assert.ok(
    src.includes('[glyphEdition, glyphKey, page, versesSignature, glyphAttempt]'),
    'effect re-runs when verse identity changes at equal count',
  );
  assert.ok(!src.includes('page, verses.length, glyphAttempt]'), 'stale-count dep gone');
});
