// tests/v121-download.test.mjs — v1.21 parallel pack download:
// bounded concurrency (6 font workers, global 8), per-file retry
// instead of abort-all, chunked glyph fetch (each by_page once),
// SW bypass guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/mushaf-packs.ts',
  'app/hifz/lib/qpc-glyphs.ts',
);
const packs = load('app/hifz/lib/mushaf-packs.ts');
const glyphs = load('app/hifz/lib/qpc-glyphs.ts');

function installMocks() {
  const store = new Map();
  const cache = {
    async match(key) {
      const hit = store.get(String(key));
      return hit ? new Response(hit.buf.slice(0), { headers: hit.headers }) : undefined;
    },
    async put(key, res) {
      store.set(String(key), {
        buf: await res.arrayBuffer(),
        headers: Object.fromEntries(res.headers.entries()),
      });
    },
    async delete(key) { return store.delete(String(key)); },
    async keys() { return [...store.keys()].map((url) => ({ url })); },
  };
  const local = new Map();
  globalThis.caches = { open: async () => cache };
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
const tick = () => new Promise((r) => setTimeout(r, 2));

test('parallel: >1 and <=6 font fetches in flight, progress monotonic', async () => {
  installMocks();
  let active = 0;
  let maxActive = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('reader-page/')) return readerPageResponse(url);
    active++;
    maxActive = Math.max(maxActive, active);
    await tick();
    active--;
    const page = Number(String(url).match(/p(\d+)\.woff2/)[1]);
    return new Response(fontBytes(page), { status: 200 });
  };
  const fractions = [];
  const done = await packs.downloadPack('madani-1421', {
    downloadOver: 'any',
    fetchGlyphChunk: async (pages) => ({ okPages: pages, failures: [] }),
    cachedGlyphPages: async () => new Set(),
    onProgress: (p) => { if (p.fraction !== null) fractions.push(p.fraction); },
  });
  assert.equal(done.state, 'READY');
  assert.ok(maxActive > 1, `parallel (max ${maxActive})`);
  assert.ok(maxActive <= packs.PACK_FONT_WORKERS, `bounded (max ${maxActive})`);
  for (let i = 1; i < fractions.length; i++) {
    assert.ok(fractions[i] >= fractions[i - 1], 'monotonic under out-of-order completion');
  }
  assert.ok(fractions.slice(0, -1).every((f) => f < 1), '100% only at READY');
});

test('per-file failure retries in-worker, pack does not abort', async () => {
  installMocks();
  const attempts = new Map();
  globalThis.fetch = async (url) => {
    if (String(url).includes('reader-page/')) return readerPageResponse(url);
    const page = Number(String(url).match(/p(\d+)\.woff2/)[1]);
    const n = (attempts.get(page) ?? 0) + 1;
    attempts.set(page, n);
    if (page === 7 && n === 1) throw new Error('transient');
    if (page === 9 && n <= 2) return new Response('bad', { status: 500 });
    return new Response(fontBytes(page), { status: 200 });
  };
  const done = await packs.downloadPack('madani-1441', {
    downloadOver: 'any',
    fetchGlyphChunk: async (pages) => ({ okPages: pages, failures: [] }),
    cachedGlyphPages: async () => new Set(),
  });
  assert.equal(done.state, 'READY');
  assert.equal(attempts.get(7), 2, 'transient retried once in-worker');
  assert.equal(attempts.get(9), 3, 'persistent failure reaches backoff pass');
});

test('global semaphore caps both editions at 8 in flight', async () => {
  installMocks();
  let active = 0;
  let maxActive = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('reader-page/')) return readerPageResponse(url);
    active++;
    maxActive = Math.max(maxActive, active);
    await tick();
    active--;
    const page = Number(String(url).match(/p(\d+)\.woff2/)[1]);
    return new Response(fontBytes(page), { status: 200 });
  };
  const opts = {
    downloadOver: 'any',
    fetchGlyphChunk: async (pages) => ({ okPages: pages, failures: [] }),
    cachedGlyphPages: async () => new Set(),
  };
  const [a, b] = await Promise.all([
    packs.downloadPack('madani-1421', opts),
    packs.downloadPack('madani-1441', opts),
  ]);
  assert.equal(a.state, 'READY');
  assert.equal(b.state, 'READY');
  assert.ok(maxActive <= packs.PACK_GLOBAL_INFLIGHT, `global cap (max ${maxActive})`);
  assert.ok(maxActive > packs.PACK_FONT_WORKERS, 'both editions really overlapped');
});

test('glyph chunk fetches each by_page once (+boundaries), spill kept', async () => {
  installMocks();
  const fetched = [];
  // Synthetic sequential codes: page p words start at FC41 + (p-1)*2.
  globalThis.fetch = async (url) => {
    const p = Number(String(url).match(/by_page\/(\d+)/)[1]);
    fetched.push(p);
    const base = 0xfc41 + (p - 1) * 2;
    const verses = [{
      verse_key: `1:${p}`,
      words: [1, 2].map((pos) => ({
        position: pos,
        code_v2: String.fromCodePoint(base + pos - 1),
        page_number: p,
        line_number: 1,
      })),
    }];
    return new Response(JSON.stringify({ verses }), { status: 200 });
  };
  const r = await glyphs.fetchGlyphChunk('madani-1421', [10, 11, 12, 13]);
  assert.deepEqual(r.okPages, [10, 11, 12, 13]);
  assert.deepEqual(r.failures, []);
  assert.equal(new Set(fetched).size, fetched.length, 'no duplicate by_page fetch');
  assert.deepEqual([...fetched].sort((a, b) => a - b), [9, 10, 11, 12, 13, 14]);
});

test('SW bypasses pack fonts + glyph by_page, preserves pack caches', () => {
  const sw = readFileSync(join(repoRoot, 'public/sw.js'), 'utf8');
  assert.ok(sw.includes('isPackRequest'));
  assert.ok(sw.includes("url.hostname === 'verses.quran.foundation'"));
  assert.ok(sw.includes("url.searchParams.get('word_fields')"));
  assert.ok(sw.includes('purgePackDuplicates'));
  assert.ok(sw.includes("'ili-mushaf-fonts-v1'"), 'activate preserves pack fonts');
  assert.ok(sw.includes("'ili-mushaf-data-v1'"), 'activate preserves pack data');
  const packsUi = readFileSync(
    join(repoRoot, 'app/hifz/components/MushafPacks.tsx'),
    'utf8',
  );
  assert.ok(packsUi.includes('fetchGlyphChunk(ed, pages, { signal: controller.signal })'),
    'pause signal reaches glyph fetches');
});
