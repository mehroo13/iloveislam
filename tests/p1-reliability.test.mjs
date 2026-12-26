// tests/p1-reliability.test.mjs — v1.16 P1/P2 regressions:
// clear-all covers the auth session key, partial verse API data
// cannot crash a page, and the asset prune keeps shell navigation
// payloads while dropping ayah/mushaf RSC payloads + SEO-only files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileTs, repoRoot, skipUnlessPresent } from './helpers.mjs';
const prune = existsSync(join(repoRoot, 'scripts/prune-app-assets.mjs'))
  ? await import('../scripts/prune-app-assets.mjs')
  : { pruneCategory: null, pruneAppAssets: null };
const { pruneCategory, pruneAppAssets } = prune;
const skipPrune = skipUnlessPresent('scripts/prune-app-assets.mjs');

const { load } = compileTs('app/hifz/lib/store.ts', 'app/quran/lib.ts');
const store = load('app/hifz/lib/store.ts');
const quran = load('app/quran/lib.ts');

test('clear-all predicate covers auth session + all personal prefixes', () => {
  for (const k of [
    'ili-supabase-auth',
    'ili_hifz_v1',
    'ili_practice_reminder_v1',
    'hifz_challenges_v1',
    'hifz_script_v1',
    'quran_bookmarks_v2',
  ]) {
    assert.equal(store.isPersonalStorageKey(k), true, k);
  }
  for (const k of ['other_app_key', 'theme', '']) {
    assert.equal(store.isPersonalStorageKey(k), false, k);
  }
});

test('partial verse data degrades, never crashes (surah page P1)', () => {
  assert.equal(quran.verseText({}, 'indopak'), '');
  assert.equal(quran.verseText({ text_uthmani: 'ٱلْحَمْدُ' }, 'indopak'), 'ٱلْحَمْدُ');
  assert.equal(quran.verseText({ text_indopak: 'اَلْحَمْدُ' }, 'uthmani'), 'اَلْحَمْدُ');
  assert.equal(quran.stripHtml(undefined), '');
  assert.equal(quran.cleanTranslationText(null), '');
  assert.equal(quran.cleanIndopak(undefined), '');
  assert.equal(quran.cleanUthmani(null), '');
});

test('prune categories: ayah/mushaf txt + segment + dup wasm + seo + blog', { skip: skipPrune }, () => {
  assert.equal(pruneCategory('hifz/al-baqarah/2-255.txt'), 'ayah-page-txt');
  assert.equal(pruneCategory('hifz/mushaf/604.txt'), 'mushaf-page-txt');
  assert.equal(pruneCategory('hifz/al-baqarah/__next._full.txt'), 'segment-txt');
  assert.equal(pruneCategory('_next/static/media/ort-wasm-simd-threaded.jsep.abc.wasm'), 'duplicate-wasm');
  assert.equal(pruneCategory('llms-full.txt'), 'seo-only');
  assert.equal(pruneCategory('robots.txt'), 'seo-only');
  assert.equal(pruneCategory('blog/zakat.jpg'), 'unreferenced-blog-image');
  // Kept: shell/surah/juz RSC (client nav + shared engine), html
  // (offline/deep-link), tilawa runtime wasm, referenced images.
  for (const keep of [
    '__next._tree.txt',
    'hifz/settings/__next._tree.txt',
    'hifz/mushaf/__next.hifz.mushaf.__PAGE__.txt',
    'hifz/practice.txt',
    'hifz/settings.txt',
    'hifz/al-baqarah.txt',
    'hifz/juz/1.txt',
    'hifz/al-baqarah/2-255.html',
    'hifz/mushaf/604.html',
    'index.html',
    'tilawa/v2/runtime/ort/1.30.0/ort-wasm-simd-threaded.jsep.wasm',
    'blog/dhikr-guide.jpg',
    'manifest.json',
  ]) {
    assert.equal(pruneCategory(keep), null, keep);
  }
});

test('pruneAppAssets removes only categorised files and empties dirs', { skip: skipPrune }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ili-prune-'));
  mkdirSync(join(dir, 'hifz/al-baqarah/2-1'), { recursive: true });
  mkdirSync(join(dir, 'blog'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), 'x');
  writeFileSync(join(dir, 'hifz/al-baqarah/2-1.txt'), 'x');
  writeFileSync(join(dir, 'hifz/al-baqarah/2-1/__next._full.txt'), 'x');
  writeFileSync(join(dir, 'hifz/al-baqarah/2-1.html'), 'x');
  writeFileSync(join(dir, 'hifz/practice.txt'), 'x');
  writeFileSync(join(dir, 'blog/zakat.jpg'), 'x');
  writeFileSync(join(dir, 'blog/dhikr-guide.jpg'), 'x');
  const report = pruneAppAssets(dir);
  assert.equal(existsSync(join(dir, 'hifz/al-baqarah/2-1.txt')), false);
  assert.equal(existsSync(join(dir, 'hifz/al-baqarah/2-1')), false, 'empty dir dropped');
  assert.equal(existsSync(join(dir, 'hifz/al-baqarah/2-1.html')), true);
  assert.equal(existsSync(join(dir, 'hifz/practice.txt')), true);
  assert.equal(existsSync(join(dir, 'blog/zakat.jpg')), false);
  assert.equal(existsSync(join(dir, 'blog/dhikr-guide.jpg')), true);
  assert.equal(report.get('ayah-page-txt').files, 1);
});
