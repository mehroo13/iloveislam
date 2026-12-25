import { ALL_SURAHS } from '../hifz/surahs';
import { JUZ_PAGES } from '../hifz/juz';

// app/sitemap.xml/route.ts — I Love Islam-only sitemap (single-purpose refocus,
// 2026-11-21). The old tool pages and blog redirect to /hifz and are NOT
// listed. The legal pages, About and Contact ARE listed (2026-11-21 SEO /
// AdSense fix — AdSense reviewers look for About, Contact, Privacy and
// Terms). Interactive tool pages (/hifz/recite, /hifz/test,
// /hifz/search, /hifz/memorize, /hifz/goals, /hifz/my-progress) are noindex
// by their own metadata, so they are not listed either — a sitemap must
// never list a noindex URL (2026-11-27 Search Console fix).
//
// lastmod rule (SEO fix 2026-11-30, audit finding 21): one honest date per
// page TYPE — the latest commit date (git log, as of 2026-12-01) among the
// files that render that page type (its route file + components). The
// Quran text itself is fixed, so the template's last change IS the page's
// last change; no fake per-ayah precision is claimed. Home stays dynamic
// (today): the home route is the live app and changes with every deploy.
// Dates to refresh when a template ships again — in particular the
// parallel search-rebuild work (uncommitted 2026-11-30) touches the surah,
// ayah and juz templates, so refresh their dates when that lands.
//
// Excluded on purpose (SEO fix 2026-11-30):
// - The 604 /hifz/mushaf/N pages (audit finding 7): they are noindex
//   (thin, near-identical reader pages) and must not be in the sitemap.
//   The /hifz/mushaf landing stays listed.
// - /hifz/juz/30 (audit finding 9): duplicate of /hifz/juz-amma, which
//   is the Juz 30 URL the hub links to. Only /hifz/juz-amma is listed.
export async function GET() {
  const base = 'https://www.iloveislam.life';
  const now = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  // Last-change dates per page type (see the rule above).
  const LASTMOD = {
    home: now, // dynamic — the live app
    hub: '2026-11-30', // app/hifz/page.tsx + HubClient + SurahList
    surah: '2026-12-01', // app/hifz/[slug]/page.tsx + SurahClient
    ayah: '2026-12-01', // app/hifz/[slug]/[ref]/page.tsx + AyahClient
    juz: '2026-12-01', // app/hifz/juz/[n]/page.tsx + juz-amma
    mushafLanding: '2026-11-30', // app/hifz/mushaf/page.tsx + MushafReader
    guides: '2026-11-30', // app/guides/* (deepened + 4 new guides this round)
    trust: '2026-11-26', // app/{about,contact,privacy,terms}/page.tsx
    plans: '2026-11-26', // app/hifz/plans/page.tsx
    ayatAlKursi: '2026-11-28', // app/hifz/ayat-al-kursi/page.tsx
    challenges: '2026-11-26', // app/hifz/challenges/page.tsx
  } as const;

  interface SitemapEntry {
    loc: string;
    lastmod: string;
    changefreq: string;
    priority: string;
  }

  const entries: SitemapEntry[] = [
    // Homepage — the Hifz app itself
    { loc: '/', lastmod: LASTMOD.home, changefreq: 'daily', priority: '1.0' },

    // Hifz hub
    { loc: '/hifz', lastmod: LASTMOD.hub, changefreq: 'weekly', priority: '0.9' },
    { loc: '/features', lastmod: '2026-12-25', changefreq: 'monthly', priority: '0.8' },
    { loc: '/hifz/juz-amma', lastmod: LASTMOD.juz, changefreq: 'monthly', priority: '0.8' },
    { loc: '/hifz/plans', lastmod: LASTMOD.plans, changefreq: 'monthly', priority: '0.7' },
    { loc: '/hifz/ayat-al-kursi', lastmod: LASTMOD.ayatAlKursi, changefreq: 'monthly', priority: '0.8' },
    // Group challenges (spec §15.9) — low priority.
    { loc: '/hifz/challenges', lastmod: LASTMOD.challenges, changefreq: 'monthly', priority: '0.3' },
    // Trust pages — About, Contact, Privacy, Terms (AdSense reviewers look
    // for these; all four are live pages).
    { loc: '/about', lastmod: LASTMOD.trust, changefreq: 'monthly', priority: '0.5' },
    { loc: '/contact', lastmod: LASTMOD.trust, changefreq: 'monthly', priority: '0.5' },
    { loc: '/privacy', lastmod: LASTMOD.trust, changefreq: 'monthly', priority: '0.3' },
    { loc: '/terms', lastmod: LASTMOD.trust, changefreq: 'monthly', priority: '0.3' },
    // SEO guide pages (2026-11-28, deepened + 4 new guides 2026-11-30) — original articles, all indexable.
    { loc: '/guides', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/how-to-memorize-the-quran', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/memorize-quran-online-free', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/quran-recitation-checker', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/learn-quran-online', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/best-hifz-app', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/tajweed', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/quran-for-kids', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
    { loc: '/guides/revision-murajahah', lastmod: LASTMOD.guides, changefreq: 'monthly', priority: '0.7' },
  ];

  // Hifz hub URLs, generated from the full-Quran slug table so the sitemap
  // can never drift from app/hifz/surahs.ts. Ayah ref is SURAH-AYAH, e.g. 67-1.
  // Full Quran (Phase 2): 114 surah pages + 6,236 ayah pages + 30 juz pages.
  const hifzEntries: SitemapEntry[] = [];
  for (const surah of ALL_SURAHS) {
    hifzEntries.push({
      loc: `/hifz/${surah.slug}`,
      lastmod: LASTMOD.surah,
      changefreq: 'monthly',
      priority: '0.8',
    });
    for (let ayah = 1; ayah <= surah.ayahCount; ayah++) {
      hifzEntries.push({
        loc: `/hifz/${surah.slug}/${surah.id}-${ayah}`,
        lastmod: LASTMOD.ayah,
        changefreq: 'monthly',
        priority: '0.6',
      });
    }
  }
  // Juz overview pages 1–29. Juz 30 is /hifz/juz-amma (listed above), not
  // /hifz/juz/30 — the two URLs are duplicates (finding 9).
  for (const juz of JUZ_PAGES) {
    if (juz.n === 30) continue;
    hifzEntries.push({
      loc: `/hifz/juz/${juz.n}`,
      lastmod: LASTMOD.juz,
      changefreq: 'monthly',
      priority: '0.7',
    });
  }
  // Mushaf reader landing (spec §21). The 604 /hifz/mushaf/N pages are
  // noindex and deliberately NOT listed (finding 7).
  hifzEntries.push({
    loc: '/hifz/mushaf',
    lastmod: LASTMOD.mushafLanding,
    changefreq: 'monthly',
    priority: '0.8',
  });

  const allEntries = [...entries, ...hifzEntries];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allEntries
  .map(
    (entry) => `  <url>
    <loc>${base}${entry.loc}</loc>
    <lastmod>${entry.lastmod}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`,
  )
  .join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
