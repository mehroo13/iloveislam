// tests/v117-data-qa.test.mjs — v1.17 workstream C: bookmarks edition
// identity, backup completeness (localData allowlist, clean-install
// restore round-trip), verified deletion, contrast pairs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'next-env.d.ts',
  'app/hifz/lib/bookmarks.ts',
  'app/hifz/lib/store.ts',
  'app/hifz/progress.ts',
);
const bookmarks = load('app/hifz/lib/bookmarks.ts');
const store = load('app/hifz/lib/store.ts');
const progress = load('app/hifz/progress.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('bookmark edition identity: >604 only with a real edition that has that page', () => {
  const out = bookmarks.normaliseBookmarks([
    { kind: 'page', page: 847, edition: 'indopak-13' },
    { kind: 'page', page: 610, edition: 'indopak' },
    { kind: 'page', page: 847, edition: 'madani-1421' }, // impossible combo
    { kind: 'page', page: 700, edition: 'made-up' },      // unknown edition
    { kind: 'page', page: 848, edition: 'indopak-13' },   // beyond every edition
    { kind: 'page', page: 604 },                          // legacy, no edition
    { surah: 2, ayah: 255 },                              // legacy ayah shape
  ]);
  assert.equal(out.length, 6); // 848 dropped, rest preserved
  assert.deepEqual(out[0], { kind: 'page', page: 847, edition: 'indopak-13', addedAt: out[0].addedAt });
  assert.equal(out[1].edition, 'indopak');
  assert.equal(out[2].edition, undefined); // false identity stripped, page kept
  assert.equal(out[2].page, 847);
  assert.equal(out[3].edition, undefined);
  assert.equal(bookmarks.bookmarkKey(out[0]), 'page:indopak-13:847');
  assert.notEqual(bookmarks.bookmarkKey(out[0]), bookmarks.bookmarkKey(out[2]));
});

test('backup localData: allowlist only, auth/ads/mic never exported or restored', () => {
  const fake = new Map([
    ['ili_ssm_v1', '{"a":1}'], ['ili_sessions_v1', '[]'],
    ['ili-supabase-auth', 'SECRET'], ['ili_ads_consent', 'x'],
    ['ili_mic_device_label', 'mic'], ['ili_last_synced_v1', '1'],
    ['unrelated', 'y'],
  ]);
  const collected = progress.collectBackupLocalData({ getItem: (k) => fake.get(k) ?? null });
  assert.deepEqual(Object.keys(collected).sort(), ['ili_sessions_v1', 'ili_ssm_v1']);
  const dirty = { ...collected, 'ili-supabase-auth': 'SECRET', ili_ssm_v1: 42, evil: 'z' };
  assert.deepEqual(progress.sanitiseBackupLocalData(dirty), { ili_sessions_v1: '[]' });
});

test('backup round-trip into clean install restores typed fields + localData', () => {
  const prog = progress.createDefaultProgress(new Date('2026-12-15T00:00:00Z'));
  prog.ayahs['2:255'] = { status: 'memorised', lastPractised: '2026-12-15' };
  const json = progress.exportProgress(prog, [], progress.createDefaultSettings(), {
    bookmarks: [{ kind: 'page', page: 847, edition: 'indopak-13', addedAt: 1 }],
    challenges: [], goals: [{ id: 'g1' }],
    readerPosition: { page: 847, edition: 'indopak-13' },
    localData: { ili_ssm_v1: '{"sabaq":1}', 'ili-supabase-auth': 'SECRET' },
  });
  assert.ok(!json.includes('SECRET'));
  const back = progress.importProgress(json);
  assert.equal(back.ok, true);
  assert.equal(back.bookmarks[0].page, 847);
  assert.equal(back.bookmarks[0].edition, 'indopak-13');
  assert.equal(back.localData.ili_ssm_v1, '{"sabaq":1}');
  // simulated clean install: empty storage, apply, read back
  const clean = new Map();
  const written = progress.applyBackupLocalData(back.localData, {
    setItem: (k, v) => clean.set(k, v),
  });
  assert.deepEqual(written, ['ili_ssm_v1']);
  assert.equal(clean.get('ili_ssm_v1'), '{"sabaq":1}');
  // old backup (no localData/bookmarks) still imports, empty extras
  const old = progress.importProgress(JSON.stringify({
    kind: 'hifz-export', progress: prog, mistakes: [], settings: {},
  }));
  assert.equal(old.ok, true);
  assert.deepEqual(old.localData, {});
  assert.deepEqual(old.bookmarks, []);
  // junk rejected, not crashed
  assert.equal(progress.importProgress('not json').ok, false);
  assert.equal(progress.importProgress('{"kind":"other"}').ok, false);
});

test('verified deletion helpers + callers check before success', () => {
  const mk = (keys) => ({ length: keys.length, key: (i) => keys[i] ?? null });
  assert.equal(store.personalStorageIsEmpty(mk([])), true);
  assert.equal(store.personalStorageIsEmpty(mk(['ili_hifz_v1'])), false);
  assert.equal(store.personalStorageIsEmpty(mk(['ili_tilawa_v3_migrated']),
    ['ili_tilawa_v3_migrated']), true);
  assert.equal(store.personalStorageIsEmpty(null), false);
  for (const f of ['app/hifz/settings/DetailContent.tsx',
                   'app/hifz/components/AccountSection.tsx']) {
    const src = read(f);
    assert.match(src, /wiped = await deleteAllLocalData\(\)/, f);
    assert.match(src, /personalStorageIsEmpty\(localStorage/, f);
  }
  // export sites carry localData; import sites apply it
  for (const f of ['app/hifz/settings/DetailContent.tsx',
                   'app/hifz/components/MyProgressClient.tsx']) {
    assert.match(read(f), /collectBackupLocalData\(window\.localStorage\)/, f);
  }
  for (const f of ['app/hifz/settings/DetailContent.tsx',
                   'app/hifz/components/MyProgressClient.tsx']) {
    assert.match(read(f), /applyBackupLocalData\(result\.localData/, f);
  }
  // v1.35: restore is explicit REPLACE (confirm first) — empty backup clears
  const dc = read('app/hifz/settings/DetailContent.tsx');
  assert.match(dc, /window\.confirm\(t\('backup\.replaceConfirm'\)\)/);
  assert.match(dc, /saveBookmarks\(result\.bookmarks\);/);
  assert.doesNotMatch(dc, /result\.bookmarks\.length > 0/);
});

test('contrast: white text pills use 700 shades (>=4.5:1), not 600 (3.77:1)', () => {
  const lum = (h) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (h) => 1.05 / (lum(h) + 0.05);
  assert.ok(ratio('#047857') >= 4.5, `emerald-700 ${ratio('#047857')}`);
  assert.ok(ratio('#0f766e') >= 4.5, `teal-700 ${ratio('#0f766e')}`);
  assert.ok(ratio('#BE123C') >= 4.5, `rose-700 ${ratio('#BE123C')}`);
  assert.ok(ratio('#059669') < 4.5); // the v1.16 failing pair
});
