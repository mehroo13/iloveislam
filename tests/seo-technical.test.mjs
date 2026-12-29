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

test('mushaf landing carries og:image + own twitter card (sitewalk 2026-12-29)', () => {
  const m = read('app/hifz/mushaf/page.tsx');
  assert.ok(m.includes("url: '/optimized/og-image.webp'"), 'mushaf og:image missing');
  assert.ok(m.includes("card: 'summary_large_image'"), 'mushaf twitter card missing');
});

test('hub juz list links Juz 30 direct, not via the /hifz/juz/30 redirect', () => {
  const s = read('app/hifz/components/SurahList.tsx');
  assert.ok(s.includes("j.n === 30 ? '/hifz/juz-amma'"), 'juz 30 direct link missing');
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

// Restored blog + redirect retargets (2026-12-25). The five slugs must
// stay in sync across the registry, the redirect exclusion, the sitemap
// and the guides index; no restored article may link to a retired tool.
const RESTORED_SLUGS = [
  'islamic-new-year-2026-muharram',
  'dua-before-sleeping-night-adhkar',
  'halal-food-ingredients-complete-guide',
  'islamic-inheritance-mirath-rules',
  'night-recitation-quran-before-sleep',
];

test('redirect retargets: kids/quran/faq/install land on their topic match', () => {
  const cfg = read('next.config.ts');
  assert.ok(cfg.includes("source: '/kids', destination: '/guides/quran-for-kids'"));
  assert.ok(cfg.includes("source: '/kids/:path*', destination: '/guides/quran-for-kids'"));
  assert.ok(cfg.includes("source: '/quran', destination: '/'"));
  assert.ok(cfg.includes("source: '/faq', destination: '/guides'"));
  assert.ok(cfg.includes("source: '/install', destination: '/features'"));
  // Subpaths of quran/faq/install and every other retired route keep /hifz.
  assert.ok(cfg.includes("const retiredSubpathsOnly = ['faq', 'install', 'quran']"));
  for (const route of ['qibla', 'ramadan', 'dhikr', 'dua', 'hijri', 'inheritance']) {
    assert.ok(cfg.includes(`'${route}',`), `${route} must stay retired to /hifz`);
  }
  // The blanket blog/kids/quran/faq/install retired entries are gone.
  const retiredBlock = cfg.slice(cfg.indexOf('const retired = ['), cfg.indexOf('];', cfg.indexOf('const retired = [')));
  for (const route of ['blog', 'kids', 'quran', 'faq', 'install']) {
    assert.ok(!retiredBlock.includes(`'${route}',`), `${route} must not be blanket-retired`);
  }
});

test('blog: only the five restored slugs serve; the rest go to /guides', () => {
  const cfg = read('next.config.ts');
  const registry = read('app/blog/articles.ts');
  const contentFile = {
    'islamic-new-year-2026-muharram': 'islamic-new-year-2026',
    'dua-before-sleeping-night-adhkar': 'dua-before-sleeping',
    'halal-food-ingredients-complete-guide': 'halal-food-ingredients-guide',
    'islamic-inheritance-mirath-rules': 'islamic-inheritance',
    'night-recitation-quran-before-sleep': 'night-recitation-tool',
  };
  for (const slug of RESTORED_SLUGS) {
    assert.ok(cfg.includes(`'${slug}'`), `next.config.ts missing restored slug ${slug}`);
    assert.ok(
      read(`app/blog/content/${contentFile[slug]}.ts`).includes(`slug: "${slug}"`),
      `content missing ${slug}`,
    );
  }
  assert.ok(registry.includes('BLOG_ARTICLES'), 'registry missing');
  assert.ok(cfg.includes("source: '/blog', destination: '/guides'"));
  assert.ok(cfg.includes('restoredBlogSlugs.join'), 'blog exclusion regex missing');
  // public/blog/*.jpg illustrations (and OG images) must not redirect.
  assert.ok(cfg.includes('(?!.*\\\\.[a-z0-9]+$)'), 'blog image-extension exclusion missing');
  const page = read('app/blog/[slug]/page.tsx');
  assert.ok(page.includes("permanentRedirect('/guides')"), 'unknown blog slug must go to /guides');
  assert.ok(page.includes('generateStaticParams'), 'restored slugs must be static params');
  assert.ok(page.includes('alternates: { canonical: url }'), 'article canonical missing');
  assert.ok(page.includes("'@type': 'Article'") && page.includes("'@type': 'BreadcrumbList'"), 'article JSON-LD missing');
});

test('restored articles: no retired-tool links, sitemap + guides link them', () => {
  const dead = ['/halal-scanner', '/inheritance', '/will', '/night', '/dua', '/dhikr', '/hijri', '/eid', '/quran"', '/blog/islamic-new-year-muharram'];
  for (const f of ['islamic-new-year-2026', 'dua-before-sleeping', 'halal-food-ingredients-guide', 'islamic-inheritance', 'night-recitation-tool']) {
    const content = read(`app/blog/content/${f}.ts`);
    for (const href of dead) {
      assert.ok(!content.includes(`href="${href}`), `${f} still links to retired ${href}`);
    }
    assert.ok(content.includes('0224ba3'), `${f} must cite its source commit`);
  }
  const sitemap = read('app/sitemap.xml/route.ts');
  assert.ok(sitemap.includes('BLOG_ARTICLES.map'), 'sitemap must list restored articles from the registry');
  assert.ok(read('app/guides/page.tsx').includes('BLOG_ARTICLES.map'), 'guides index must link restored articles');
  const registry = read('app/blog/articles.ts');
  assert.ok(registry.includes('not a fatwa'), 'rulings disclaimer missing');
});
