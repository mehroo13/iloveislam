// v1.25 adoptions: tafsir validation/cache/timeout, challenge hash
// links + merge validation, Al-Fatihah 7 + canonical target clamp,
// save-on-hide, reader-page fallback, offline page-text seeding
// (airplane simulation), READY gate requires page text, SW
// preserved caches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

/* ---------------- tafsir ---------------- */

test('tafsir validation: id + verse_key must match; group passages pass', () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const { validateTafsirResponse } = c.load('app/hifz/lib/tafsir.ts');
    const ok = { tafsir: { resource_id: 169, verse_key: '2:255', text: '<p>Hello</p>' } };
    assert.equal(validateTafsirResponse(ok, 169, '2:255').text, 'Hello');
    assert.equal(validateTafsirResponse(ok, 168, '2:255'), null, 'wrong tafsir id');
    assert.equal(validateTafsirResponse(ok, 169, '2:256'), null, 'wrong ayah');
    // Group passage: one entry covering 2:1-2:5 (verses map shape).
    const group = {
      tafsir: {
        resource_id: 169,
        text: 'Group text',
        verses: { '2:1': {}, '2:2': {}, '2:3': {}, '2:4': {}, '2:5': {} },
      },
    };
    const g = validateTafsirResponse(group, 169, '2:3');
    assert.ok(g && g.verseKeys.length === 5, 'group passage accepted');
    assert.equal(validateTafsirResponse(group, 169, '2:6'), null, 'outside group');
    // No proof of identity at all: refused, never misattributed.
    assert.equal(validateTafsirResponse({ tafsir: { text: 'x' } }, 169, '2:255'), null);
    assert.equal(validateTafsirResponse(null, 169, '2:255'), null);
    assert.equal(validateTafsirResponse({ tafsir: { resource_id: 169, verse_key: '2:255' } }, 169, '2:255'), null);
  } finally { c.cleanup(); }
});

test('tafsir HTML stripping removes script/style with contents, decodes entities', () => {
  const c = compileTs('app/hifz/lib/tafsir.ts', 'app/quran/lib.ts');
  try {
    const { stripTafsirHtml } = c.load('app/hifz/lib/tafsir.ts');
    const out = stripTafsirHtml(
      '<p>Peace &amp; mercy</p><script>alert(1)</script><style>.x{}</style><!-- c --><p>Second&nbsp;line &#8212; end</p>',
    );
    assert.ok(!out.includes('alert') && !out.includes('.x{}'), out);
    assert.ok(out.includes('Peace & mercy') && out.includes('Second line — end'), out);
    const { stripHtml } = c.load('app/quran/lib.ts');
    assert.equal(stripHtml('a<script>evil()</script>b<style>x</style>c'), 'a b c');
  } finally { c.cleanup(); }
});

test('tafsir fetch: 7s timeout/abort, cache id/key check', async () => {
  const c = compileTs('app/hifz/lib/tafsir.ts');
  try {
    const m = c.load('app/hifz/lib/tafsir.ts');
    assert.equal(m.TAFSIR_TIMEOUT_MS, 7000);
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      return {
        ok: true,
        json: async () => ({ tafsir: { resource_id: 169, verse_key: '1:1', text: 'Text' } }),
      };
    };
    const a = await m.fetchValidatedTafsir('https://api.example', 169, '1:1', { fetchFn });
    const b = await m.fetchValidatedTafsir('https://api.example', 169, '1:1', { fetchFn });
    assert.equal(a.text, 'Text');
    assert.equal(b.text, 'Text');
    assert.equal(calls, 1, 'second read served from checked cache');
    assert.equal(m.getCachedTafsir(168, '1:1'), null, 'cache never serves another tafsir');
    // Timeout: a fetch that only settles on abort must reject.
    const hang = (url, opts) =>
      new Promise((_, reject) =>
        opts.signal.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    await assert.rejects(
      m.fetchValidatedTafsir('https://api.example', 169, '1:2', { fetchFn: hang, timeoutMs: 30 }),
      /aborted/,
    );
    // Mismatched payload rejects instead of rendering.
    const wrong = async () => ({
      ok: true,
      json: async () => ({ tafsir: { resource_id: 169, verse_key: '9:9', text: 'Wrong' } }),
    });
    await assert.rejects(
      m.fetchValidatedTafsir('https://api.example', 169, '1:3', { fetchFn: wrong }),
      /did not match/,
    );
  } finally { c.cleanup(); }
});

test('tafsir sheet: dedicated compare view, selector persists, backdrop close', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('<TafsirCompare'), 'dedicated view mounted');
  assert.ok(s.includes('onSelectTafsir={selectTafsir}'), 'source A persists via selectTafsir');
  assert.ok(s.includes('onClose={() => setTafsirSheet(null)}'), 'backdrop/close');
  assert.ok(!s.includes('change it in Settings'), 'no hard-coded English hint');
  const cmp = read('app/hifz/components/TafsirCompare.tsx');
  assert.ok(cmp.includes("tt('tafsir.sourceA'"), 'source A selector labelled');
  const block = read('app/hifz/components/TafsirBlock.tsx');
  assert.ok(block.includes('fetchValidatedTafsir'), 'validated fetch wired');
});

/* ---------------- challenges ---------------- */

test('challenge links: hash payload, old query links still import, paste forms', () => {
  const c = compileTs('app/hifz/lib/challenges.ts', 'app/hifz/surahs.ts');
  try {
    const m = c.load('app/hifz/lib/challenges.ts');
    const { ALL_SURAHS } = c.load('app/hifz/surahs.ts');
    // Canonical audit: 114 surahs, 6,236 ayahs, Al-Fatihah = 7.
    assert.equal(ALL_SURAHS.length, 114);
    assert.equal(ALL_SURAHS.reduce((n, s) => n + s.ayahCount, 0), 6236);
    assert.equal(ALL_SURAHS[0].ayahCount, 7);
    const ch = m.createChallenge({
      name: 'Family', surah: ALL_SURAHS[0], targetAyahs: 10, days: 7, myName: 'Mehran',
    });
    assert.equal(ch.targetAyahs, 7, 'target clamped to canonical ayah count');
    const link = m.shareLink(ch, 'https://www.iloveislam.life');
    assert.ok(link.includes('/hifz/challenges#c='), link);
    assert.ok(!link.includes('?'), 'no query payload (nothing for server logs)');
    const parsed = m.parseChallengeLink(link);
    assert.equal(parsed.code, ch.code);
    assert.equal(m.decodeChallengeParam(parsed.payload).code, ch.code);
    // Backward compat: old ?join=&c= link.
    const old = `https://www.iloveislam.life/hifz/challenges?join=${ch.code}&c=${parsed.payload}`;
    assert.deepEqual(m.parseChallengeLink(old), parsed);
    // Bare payload paste.
    assert.equal(m.parseChallengeLink(parsed.payload).code, ch.code);
    // Bare code: no payload, honestly.
    assert.equal(m.parseChallengeLink('HIFZ-XXXX').payload, null);
  } finally { c.cleanup(); }
});

test('challenge merge: mismatch rejected, sender progress merges, up-to-date state', () => {
  const c = compileTs('app/hifz/lib/challenges.ts', 'app/hifz/surahs.ts');
  try {
    const m = c.load('app/hifz/lib/challenges.ts');
    const { ALL_SURAHS } = c.load('app/hifz/surahs.ts');
    const mine = m.createChallenge({
      name: 'Family', surah: ALL_SURAHS[0], targetAyahs: 7, days: 7, myName: 'Me',
    });
    // Same code, different surah -> rejected whole.
    const wrongSurah = { ...mine, surahId: 2, surahName: 'Al-Baqarah' };
    const r1 = m.mergeChallenge([mine], wrongSurah);
    assert.equal(r1.status, 'rejected-mismatch');
    assert.equal(r1.changed, false);
    // Same code+surah, different target -> rejected.
    assert.equal(m.mergeChallenge([mine], { ...mine, targetAyahs: 5 }).status, 'rejected-mismatch');
    // Sender's own record (mine:true on their device) merges as a member.
    const sender = {
      ...mine,
      members: [{ name: 'Ahmed', ayahs: 4, updatedAt: new Date().toISOString(), mine: true }],
    };
    const r2 = m.mergeChallenge([mine], sender);
    assert.equal(r2.status, 'updated');
    const ahmed = r2.list[0].members.find((x) => x.name === 'Ahmed');
    assert.ok(ahmed && ahmed.ayahs === 4 && ahmed.mine === false, 'sender progress arrived');
    // Re-importing the same link: already up to date.
    assert.equal(m.mergeChallenge(r2.list, sender).status, 'up-to-date');
    // Opening my own link never duplicates me.
    assert.equal(m.mergeChallenge([mine], mine).status, 'up-to-date');
    // New device join.
    assert.equal(m.mergeChallenge([], sender).status, 'joined');
  } finally { c.cleanup(); }
});

test('dashboard Al-Fatihah challenge is 7 ayahs, derived from canonical count', () => {
  const s = read('app/hifz/components/ReaderDashboard.tsx');
  assert.ok(!s.includes('targetAyahs: 10'), 'no 10-ayah Fatihah target');
  assert.ok(s.includes('ALL_SURAHS[0].ayahCount'));
  const i18n = readI18nSource();
  for (const line of i18n.split('\n').filter((l) => l.includes('dash.createGroupNote'))) {
    assert.ok(!line.includes('10'), line);
  }
});

/* ---------------- save on hide ---------------- */

test('progress + challenges flush on hide without duplicate/stale writes', () => {
  const c = compileTs('app/hifz/progress.ts', 'app/hifz/lib/challenges.ts', 'app/hifz/surahs.ts');
  const store = new Map();
  const listeners = {};
  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
  };
  globalThis.document = { addEventListener: () => {}, visibilityState: 'hidden' };
  try {
    const prog = c.load('app/hifz/progress.ts');
    const p = prog.createDefaultProgress();
    assert.equal(prog.saveProgress(p), true);
    assert.equal(prog.flushProgressOnHide(), false, 'already stored: no duplicate write');
    store.delete(prog.HIFZ_PROGRESS_KEY); // storage lost the final write
    assert.equal(prog.flushProgressOnHide(), true, 'flush restores last saved');
    assert.deepEqual(JSON.parse(store.get(prog.HIFZ_PROGRESS_KEY)), JSON.parse(JSON.stringify(p)));
    // A newer write from another tab is never clobbered by our flush
    // unless it differs from ours — flush only restores OUR last save
    // when storage does not hold it; simulate identical-again = no-op.
    assert.equal(prog.flushProgressOnHide(), false);
    assert.ok(listeners.pagehide, 'pagehide listener installed');

    const chal = c.load('app/hifz/lib/challenges.ts');
    assert.equal(chal.saveChallenges([]), true);
    assert.equal(chal.flushChallengesOnHide(), false);
    store.delete('hifz_challenges_v1');
    assert.equal(chal.flushChallengesOnHide(), true);
    assert.equal(store.get('hifz_challenges_v1'), '[]');
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    c.cleanup();
  }
});

/* ---------------- offline page text ---------------- */

function fakeCaches() {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      match: async (url) => (map.has(url) ? new Response(map.get(url)) : undefined),
      put: async (url, res) => { map.set(url, await res.text()); },
      keys: async () => [...map.keys()].map((url) => ({ url })),
      delete: async (url) => map.delete(url),
    };
  };
  return { open, stores };
}

function pagePayload(page) {
  return {
    page,
    verses: [{
      verse_key: '1:1', juz_number: 1, hizb_number: 1,
      words: [{ position: 1, text_uthmani: 'بِسْمِ', text_indopak: 'بسم', line_number: 1, page_number: page, char_type_name: 'word' }],
    }],
    tajweed: {},
    meta: { surahId: 1, surahName: 'Al-Fatihah', juz: 1, hizb: 1 },
  };
}

test('airplane simulation: seeded never-opened page renders from cache only', async () => {
  const c = compileTs('app/hifz/lib/reader-page-seed.ts');
  const fc = fakeCaches();
  globalThis.caches = fc;
  try {
    const m = c.load('app/hifz/lib/reader-page-seed.ts');
    let fetches = 0;
    const fetchFn = async (url) => {
      fetches++;
      const page = Number(url.match(/reader-page\/(\d+)/)[1]);
      return new Response(JSON.stringify(pagePayload(page)), { status: 200 });
    };
    const seeded = await m.seedReaderPages('madani-1421', 3, { fetchFn, concurrency: 2 });
    assert.equal(seeded.done, 3);
    assert.deepEqual(seeded.failures, []);
    assert.ok(seeded.bytes > 0, 'real stored bytes counted');
    // Resume: valid cached pages are not re-fetched.
    const again = await m.seedReaderPages('madani-1421', 3, { fetchFn });
    assert.equal(again.done, 3);
    assert.equal(fetches, 3, 'resume skips valid cached text');
    // Airplane mode: network dead, never-opened page 2 still loads.
    globalThis.fetch = async () => { throw new Error('offline'); };
    const page = await m.getCachedReaderPage(2, 'madani-1421');
    assert.equal(page.page, 2);
    assert.equal(page.verses[0].words[0].text_uthmani, 'بِسْمِ');
    const direct = await m.getCachedReaderPage(3, 'madani-1421');
    assert.equal(direct.page, 3);
    assert.equal(await m.getCachedReaderPage(3, 'madani-1441'), null, 'edition-keyed');
  } finally {
    delete globalThis.caches;
    delete globalThis.fetch;
    c.cleanup();
  }
});

test('seeding re-fetches corrupt entries and reports failures honestly', async () => {
  const c = compileTs('app/hifz/lib/reader-page-seed.ts');
  const fc = fakeCaches();
  globalThis.caches = fc;
  try {
    const m = c.load('app/hifz/lib/reader-page-seed.ts');
    const cache = await fc.open(m.READER_PAGE_CACHE);
    await cache.put(m.readerPageUrl(1, 'madani-1405'), new Response('{"page":999,"verses":[]}'));
    const fetchFn = async (url) => {
      const page = Number(url.match(/reader-page\/(\d+)/)[1]);
      if (page === 2) return new Response('nope', { status: 500 });
      return new Response(JSON.stringify(pagePayload(page)), { status: 200 });
    };
    const r = await m.seedReaderPages('madani-1405', 2, { fetchFn });
    assert.equal(r.done, 1, 'corrupt page 1 re-fetched + stored');
    assert.deepEqual(r.failures, [2], 'failure reported, never counted');
    assert.equal((await m.getCachedReaderPage(1, 'madani-1405')).page, 1);
  } finally {
    delete globalThis.caches;
    c.cleanup();
  }
});

test('reader fetch: invalid payload never renders, falls back to cache', async () => {
  const s = read('app/hifz/lib/reader-page-cache.ts');
  assert.ok(s.includes('invalid payload'), 'invalid fetched page throws after fallbacks');
  assert.ok(!s.includes('return data;\n    }\n    if (cache)'), 'no render-invalid path');
});

test('READY gate requires page text; pack sizes include text; SW preserves audio packs', () => {
  const c = compileTs('app/hifz/lib/pack-state.ts');
  try {
    const { packReadyGate } = c.load('app/hifz/lib/pack-state.ts');
    const full = {
      editionMatches: true, fontPagesInstalled: 604, fontPagesChecksummed: 604,
      glyphPagesPresent: 604, glyphPagesValid: 604,
      textPagesPresent: 604, textPagesValid: 604,
      totalPages: 604, sampleFontLoaded: true,
    };
    assert.ok(packReadyGate(full));
    assert.ok(!packReadyGate({ ...full, textPagesPresent: 0 }), 'fonts+glyphs alone are NOT ready');
    assert.ok(!packReadyGate({ ...full, textPagesValid: 603 }));
  } finally { c.cleanup(); }
  const packs = read('app/hifz/lib/mushaf-packs.ts');
  assert.ok(packs.includes('seedReaderPages(edition, total'), 'pack download seeds page text');
  assert.ok(packs.includes('TEXT_PACK_BYTES_ESTIMATE_604'), 'size estimate includes text');
  const sw = read('public/sw.js');
  for (const name of ['ili-mushaf-fonts-v1', 'ili-mushaf-data-v1', 'ili-reader-pages-v1', 'ili-audio-packs-v1', 'tilawa-models']) {
    assert.ok(sw.includes(`'${name}'`), `SW preserves ${name}`);
  }
  const ui = read('app/hifz/components/MushafPacks.tsx');
  assert.ok(ui.includes('pack.downloadText'), 'bundled text download offered');
  assert.ok(ui.includes('seedNastaleeqChapters'), 'Indo-Pak Nastaleeq text seeded');
});
