// Technical SEO guards (website, 2026-12-25): SSR verses on the
// website only, honest sitemap, robots groups, no indexable empty
// duplicates, own OG/Twitter per indexable page. Source-level checks
// in the suite's existing style — no network, no build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');

test('website SSR gate: Vercel renders verses, app export stays shell', () => {
  const fetchTs = read('app/hifz/lib/fetch.ts');
  assert.ok(fetchTs.includes("process.env.VERCEL === '1'"), 'WEB_SSR gate missing');
  const surah = read('app/hifz/[slug]/page.tsx');
  assert.ok(surah.includes('WEB_SSR') && surah.includes('fetchSurahVerses'), 'surah SSR missing');
  const ayah = read('app/hifz/[slug]/[ref]/page.tsx');
  assert.ok(ayah.includes('if (WEB_SSR) return [];'), 'ayah on-demand generation missing');
  assert.ok(ayah.includes('fetchVerseByKey') && ayah.includes('fetchVerseWords'), 'ayah SSR fetch missing');
  // Tafsir must stay lazy on ayah pages (never bulk-loaded into 6,236 pages).
  assert.ok(ayah.includes("initialTafsir={''}"), 'ayah tafsir must stay lazy');
});

test('sitemap: no daily-faked lastmod, no changefreq/priority', () => {
  const s = read('app/sitemap.xml/route.ts');
  assert.ok(!s.includes('new Date()'), 'sitemap lastmod must not be today');
  assert.ok(!/<changefreq>|<priority>/.test(s), 'changefreq/priority must stay out');
  assert.ok(!s.includes("'/hifz/mushaf/'"), 'noindex mushaf pages must not be listed');
  assert.ok(s.includes('juz.n === 30'), 'juz 30 duplicate must stay excluded');
});

test('robots: every AI group repeats the internal disallows', () => {
  const r = read('public/robots.txt');
  const groups = r.split(/^User-agent: /m).slice(1);
  assert.ok(groups.length >= 7, 'expected * + AI groups');
  for (const g of groups) {
    assert.ok(g.includes('Disallow: /api/'), `group missing /api/ disallow: ${g.split('\n')[0]}`);
  }
  assert.ok(!r.includes('Crawl-delay'), 'crawl-delay must stay out');
  assert.ok(r.includes('Sitemap: https://www.iloveislam.life/sitemap.xml'));
});

test('voice-search permanently redirects; 404 is noindex', () => {
  const cfg = read('next.config.ts');
  assert.ok(cfg.includes("source: '/hifz/voice-search'"), 'voice-search redirect missing');
  const nf = read('app/not-found.tsx');
  assert.ok(nf.includes('index: false'), '404 must be noindex');
});

test('indexable pages carry their own OG/Twitter, not the homepage card', () => {
  for (const p of [
    'app/hifz/page.tsx',
    'app/hifz/plans/page.tsx',
    'app/hifz/challenges/page.tsx',
    'app/hifz/juz-amma/page.tsx',
    'app/hifz/juz/[n]/page.tsx',
    'app/hifz/ayat-al-kursi/page.tsx',
    'app/features/page.tsx',
    'app/guides/page.tsx',
  ]) {
    assert.ok(read(p).includes('ogTwitter('), `${p} missing ogTwitter`);
  }
});

test('no meta keywords, no og-image preload, no fake hreflang', () => {
  const layout = read('app/layout.tsx');
  assert.ok(!layout.includes('keywords:'), 'meta keywords must stay out');
  assert.ok(!layout.includes('rel="preload" href="/optimized/og-image.webp"'), 'og preload must stay out');
  assert.ok(!layout.includes('languages: {'), 'hreflang without locale URLs must stay out');
});

test('features page is crawlable from guides/trust footer', () => {
  assert.ok(read('app/components/TrustShell.tsx').includes("href: '/features'"));
  assert.ok(read('app/guides/guide-shared.tsx').includes('href="/features"'));
});
