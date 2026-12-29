import { ALL_SURAHS } from '../hifz/surahs';
import { JUZ_PAGES } from '../hifz/juz';
import { BLOG_ARTICLES, BLOG_RESTORED_DATE } from '../blog/articles';

// app/sitemap.xml/route.ts — I Love Islam-only sitemap (single-purpose refocus,
// 2026-11-21). The old tool pages redirect to /hifz and are NOT listed.
// The five restored blog articles ARE listed (2026-12-25, generated from
// app/blog/articles.ts so the sitemap can never drift from the registry);
// every other old /blog/* URL redirects to /guides and is not listed. The legal pages, About and Contact ARE listed (2026-11-21 SEO /
// AdSense fix — AdSense reviewers look for About, Contact, Privacy and
// Terms). Interactive tool pages (/hifz/recite, /hifz/test,
// /hifz/search, /hifz/memorize, /hifz/goals, /hifz/my-progress) are noindex
// by their own metadata, so they are not listed either — a sitemap must
// never list a noindex URL (2026-11-27 Search Console fix).
//
// lastmod rule (SEO fix 2026-11-30, audit finding 21; refreshed
// 2026-12-25): one honest date per page TYPE — the latest commit date
// (git log) among the files that render that page type. The Quran text
// itself is fixed, so the template's last change IS the page's last
// change; no fake per-ayah precision, and home is NOT stamped "today"
// on every request (that was a daily-faked lastmod — crawlers learn to
// ignore a date that always moves). Refresh a date when its template
// ships again. changefreq/priority are omitted: Google ignores both
// and they added ~180 KB to this file.
//
// Excluded on purpose (SEO fix 2026-11-30):
// - The 604 /hifz/mushaf/N pages (audit finding 7): they are noindex
//   (thin, near-identical reader pages) and must not be in the sitemap.
//   The /hifz/mushaf landing stays listed.
// - /hifz/juz/30 (audit finding 9): duplicate of /hifz/juz-amma, which
//   is the Juz 30 URL the hub links to. Only /hifz/juz-amma is listed.
export async function GET() {
  const base = 'https://www.iloveislam.life';
  // Last-change dates per page type (see the rule above; git log
  // 2026-12-25, including this round's template changes).
  const LASTMOD = {
    home: '2026-12-25', // app/page.tsx (SEO round; was stamped 23rd)
    hub: '2026-12-25', // app/hifz/page.tsx metadata
    surah: '2026-12-25', // app/hifz/[slug]/page.tsx SSR verses
    ayah: '2026-12-25', // app/hifz/[slug]/[ref]/page.tsx on-demand SSR
    juz: '2026-12-25', // app/hifz/juz/[n]/page.tsx metadata
    juzAmma: '2026-12-26', // app/hifz/juz-amma/page.tsx (v6.2)
    mushafLanding: '2026-12-29', // app/hifz/mushaf/page.tsx og:image fix
    guides: '2026-12-25', // app/guides/* (footer links + index card)
    trust: '2026-12-25', // app/{about,contact,privacy,terms} + TrustShell
    plans: '2026-12-25', // app/hifz/plans/page.tsx metadata
    ayatAlKursi: '2026-12-25', // app/hifz/ayat-al-kursi/page.tsx metadata
    challenges: '2026-12-25', // app/hifz/challenges/page.tsx metadata
  } as const;

  interface SitemapEntry {
    loc: string;
    lastmod: string;
  }

  const entries: SitemapEntry[] = [
    // Homepage — the Hifz app itself
    { loc: '/', lastmod: LASTMOD.home },

    // Hifz hub
    { loc: '/hifz', lastmod: LASTMOD.hub },
    { loc: '/features', lastmod: '2026-12-25' },
    { loc: '/hifz/juz-amma', lastmod: LASTMOD.juzAmma },
    { loc: '/hifz/plans', lastmod: LASTMOD.plans },
    { loc: '/hifz/ayat-al-kursi', lastmod: LASTMOD.ayatAlKursi },
    // Group challenges (spec §15.9) — low priority.
    { loc: '/hifz/challenges', lastmod: LASTMOD.challenges },
    // Trust pages — About, Contact, Privacy, Terms (AdSense reviewers look
    // for these; all four are live pages).
    { loc: '/about', lastmod: LASTMOD.trust },
    { loc: '/contact', lastmod: LASTMOD.trust },
    { loc: '/privacy', lastmod: LASTMOD.trust },
    { loc: '/terms', lastmod: LASTMOD.trust },
    // SEO guide pages (2026-11-28, deepened + 4 new guides 2026-11-30) — original articles, all indexable.
    { loc: '/guides', lastmod: LASTMOD.guides },
    { loc: '/guides/how-to-memorize-the-quran', lastmod: LASTMOD.guides },
    { loc: '/guides/memorize-quran-online-free', lastmod: LASTMOD.guides },
    { loc: '/guides/quran-recitation-checker', lastmod: LASTMOD.guides },
    { loc: '/guides/learn-quran-online', lastmod: LASTMOD.guides },
    { loc: '/guides/best-hifz-app', lastmod: LASTMOD.guides },
    { loc: '/guides/tajweed', lastmod: LASTMOD.guides },
    { loc: '/guides/quran-for-kids', lastmod: LASTMOD.guides },
    { loc: '/guides/revision-murajahah', lastmod: LASTMOD.guides },
    // Restored blog articles (2026-12-25): lastmod is the restoration
    // date, when their dead-tool/date edits were made.
    ...BLOG_ARTICLES.map((a) => ({
      loc: `/blog/${a.slug}`,
      lastmod: BLOG_RESTORED_DATE,
    })),
  ];

  // Hifz hub URLs, generated from the full-Quran slug table so the sitemap
  // can never drift from app/hifz/surahs.ts. Ayah ref is SURAH-AYAH, e.g. 67-1.
  // Full Quran (Phase 2): 114 surah pages + 6,236 ayah pages + 30 juz pages.
  const hifzEntries: SitemapEntry[] = [];
  for (const surah of ALL_SURAHS) {
    hifzEntries.push({
      loc: `/hifz/${surah.slug}`,
      lastmod: LASTMOD.surah,
    });
    for (let ayah = 1; ayah <= surah.ayahCount; ayah++) {
      hifzEntries.push({
        loc: `/hifz/${surah.slug}/${surah.id}-${ayah}`,
        lastmod: LASTMOD.ayah,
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
    });
  }
  // Mushaf reader landing (spec §21). The 604 /hifz/mushaf/N pages are
  // noindex and deliberately NOT listed (finding 7).
  hifzEntries.push({
    loc: '/hifz/mushaf',
    lastmod: LASTMOD.mushafLanding,
  });

  const allEntries = [...entries, ...hifzEntries];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allEntries
  .map(
    (entry) => `  <url>
    <loc>${base}${entry.loc}</loc>
    <lastmod>${entry.lastmod}</lastmod>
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
