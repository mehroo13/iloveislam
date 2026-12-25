// Indexing guards (website, 2026-12-25): GSC showed 4,036 indexed /
// 2,841 not indexed (2,375 discovered-not-indexed) and 33:33 indexed
// with no referring page. Root cause: surah pages SSR only ayahs
// 1–25 (SurahClient PAGE_SIZE slice, server never reads ?page=), so
// ayahs 26+ had no crawlable internal link. Source-level checks in
// the suite's existing style — no network, no build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');

test('surah page links every ayah in served HTML, not just page 1', () => {
  const surah = read('app/hifz/[slug]/page.tsx');
  assert.ok(
    surah.includes('Array.from({ length: surah.ayahCount }'),
    'all-ayah nav must iterate the full ayahCount',
  );
  assert.ok(
    surah.includes('<a href={`/hifz/${surah.slug}/${surah.id}-${ayah}`}>'),
    'ayah nav must use plain crawlable <a href> links',
  );
  // The paginated client list alone is not enough (25/page, ?page=
  // ignored server-side) — guard the fact this fix rests on.
  const client = read('app/hifz/components/SurahClient.tsx');
  assert.ok(client.includes('const PAGE_SIZE = 25;'), 'PAGE_SIZE changed — recheck the ayah nav need');
});

test('ayah page links parent surah, its juz, and across surah boundaries', () => {
  const ayah = read('app/hifz/[slug]/[ref]/page.tsx');
  assert.ok(ayah.includes("from '../../juz'"), 'ayah juz lookup missing');
  assert.ok(ayah.includes('ayahJuz === 30'), 'juz 30 must link /hifz/juz-amma, not the duplicate /hifz/juz/30');
  assert.ok(
    ayah.includes('parsed.ayah === 1 && prevSurah') &&
      ayah.includes('parsed.ayah === surah.ayahCount && nextSurah'),
    'prev/next chain must cross surah boundaries',
  );
  // Prev/next within the surah stay server-rendered via AyahClient.
  const client = read('app/hifz/components/AyahClient.tsx');
  assert.ok(client.includes('prevKey.replace') && client.includes('nextKey.replace'));
});

test('ayah description is unique per ayah on the website, template in the app export', () => {
  const ayah = read('app/hifz/[slug]/[ref]/page.tsx');
  const meta = ayah.slice(ayah.indexOf('generateMetadata'), ayah.indexOf('export default'));
  assert.ok(meta.includes('if (WEB_SSR)'), 'metadata verse fetch must stay website-only');
  assert.ok(meta.includes('cleanTranslationText'), 'description snippet must be cleaned translation text');
});

test('sitemap URL count reconciles: 6,400 generated (GSC 6,399 predates /features)', () => {
  const surahs = read('app/hifz/surahs.ts');
  const counts = [...surahs.matchAll(/ayahCount: (\d+)/g)].map((m) => Number(m[1]));
  assert.equal(counts.length, 114);
  assert.equal(counts.reduce((a, b) => a + b, 0), 6236);
  const sitemap = read('app/sitemap.xml/route.ts');
  const staticLocs = [...sitemap.matchAll(/\{ loc: '([^']+)'/g)].map((m) => m[1]);
  assert.ok(staticLocs.includes('/features'), '/features must be listed (added 2026-12-25, 04b2d92)');
  // static + 114 surahs + 6,236 ayahs + 29 juz (30 excluded) + mushaf landing
  assert.equal(staticLocs.length + 114 + 6236 + 29 + 1, 6400);
  // No sitemap entry may be a noindex tool/private route.
  for (const loc of staticLocs) {
    assert.ok(
      !/^\/hifz\/(recite|test|search|memorize|goals|my-progress|settings|bookmarks|mistakes|practice|setup|diagnostics)/.test(loc),
      `noindex route in sitemap: ${loc}`,
    );
  }
});

test('noindex stays deliberate: tools/private/mushaf-pages only, no X-Robots', () => {
  const legit = [
    'app/hifz/my-progress/page.tsx',
    'app/hifz/recite/page.tsx',
    'app/hifz/test/page.tsx',
    'app/hifz/search/page.tsx',
    'app/hifz/memorize/page.tsx',
    'app/hifz/goals/page.tsx',
    'app/hifz/settings/page.tsx',
    'app/hifz/bookmarks/page.tsx',
    'app/hifz/mistakes/page.tsx',
    'app/hifz/practice/page.tsx',
    'app/hifz/setup/page.tsx',
    'app/hifz/diagnostics/page.tsx',
    'app/hifz/mushaf/[page]/page.tsx',
    'app/not-found.tsx',
  ];
  for (const p of legit) {
    assert.ok(read(p).includes('index: false'), `${p} should stay noindex`);
  }
  // Indexable templates must not gain a noindex.
  for (const p of [
    'app/page.tsx',
    'app/hifz/page.tsx',
    'app/features/page.tsx',
    'app/guides/quran-recitation-checker/page.tsx',
  ]) {
    assert.ok(!read(p).includes('index: false'), `${p} must stay indexable`);
  }
});

test('checker guide links prominently to the recite tool and interlinks guides', () => {
  const guide = read('app/guides/quran-recitation-checker/page.tsx');
  const firstCardEnd = guide.indexOf('<GuideImage');
  assert.ok(
    guide.slice(0, firstCardEnd).includes('href="/hifz/recite"'),
    'recite tool link must appear in the intro, not only in the bottom CTA',
  );
  assert.ok(guide.includes('<GuideMore except="quran-recitation-checker" />'));
  assert.ok(guide.includes('<GuideCta />'));
});
