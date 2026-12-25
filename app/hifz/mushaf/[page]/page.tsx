// app/hifz/mushaf/[page]/page.tsx — Mushaf reading mode (spec §21).
// One Madani mushaf page (1–604) rendered like the printed Quran:
// ornamental surah headers, Bismillah, ayah-end markers, juz markers,
// Uthmani script. Server component; all 604 pages are statically
// generated at build time from Quran.com verses/by_page.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MUSHAF_TOTAL_PAGES, surahsOnMushafPage } from '../../mushaf';
import { getSurahById } from '../../surahs';
import { breadcrumbJsonLd, SITE_URL } from '../../lib/fetch';
import ReaderScreen from '../../components/ReaderScreen';
import { fetchReaderPage } from '../../lib/reader-page';

export async function generateStaticParams() {
  return Array.from({ length: MUSHAF_TOTAL_PAGES }, (_, i) => ({
    page: String(i + 1),
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ page: string }>;
}): Promise<Metadata> {
  const { page } = await params;
  const n = Number(page);
  if (!Number.isInteger(n) || n < 1 || n > MUSHAF_TOTAL_PAGES) {
    return { title: 'Mushaf page not found | I Love Islam' };
  }
  const surahs = surahsOnMushafPage(n)
    .map(getSurahById)
    .filter((s): s is NonNullable<typeof s> => Boolean(s));
  const names = surahs.map((s) => `Surah ${s.name}`).join(' and ');
  const title = `Mushaf Page ${n} — ${names} | I Love Islam`;
  const description =
    `Read Mushaf page ${n} like the printed Quran — ${names}. ` +
    `Your chosen edition, ayah-end markers and juz markers.`;
  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}/hifz/mushaf/${n}` },
    // SEO (2026-11-30, audit finding 7): the 604 mushaf pages are thin,
    // near-identical reader pages — keep them out of the index (and out
    // of the sitemap) but follow their links so crawlers still discover
    // the surah/ayah graph through them.
    robots: { index: false, follow: true },
    openGraph: {
      title,
      description,
      url: `${SITE_URL}/hifz/mushaf/${n}`,
      siteName: 'I Love Islam',
      type: 'article',
    },
  };
}

export default async function MushafPage({
  params,
}: {
  params: Promise<{ page: string }>;
}) {
  const { page } = await params;
  const n = Number(page);
  if (!Number.isInteger(n) || n < 1 || n > MUSHAF_TOTAL_PAGES) notFound();

  // ONE Mushaf reader (2026-12-25): the homepage ReaderScreen,
  // seeded with this route's page. Page 1 data is the shared shell
  // (fetch-cached across all 604 static shells); the reader's
  // restore lands on routePage before paint (restoreHiding), in
  // the reader's chosen edition — never a second interface.
  const initial = await fetchReaderPage(1);
  const surahs = surahsOnMushafPage(n)
    .map(getSurahById)
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  // Wider than the old max-w-3xl on purpose: the mushaf page is rendered
  // at a fixed 970px design width (the widest Quranic line is ~895px —
  // see MushafPageView) and transform-scaled to fit, so the container
  // must be ~960px wide on desktop for the fit scale to stay ~1.
  // On a phone the container is fluid and the page scales down.
  // Tarteel-clean reader: the legacy page chrome (breadcrumb, "Mushaf —
  // Page N of 604" header, MushafNav prev/next + jump box above and below
  // the page) is gone — the reader top bar is the only
  // top chrome. Page navigation lives under the page (Prev/Next row +
  // ← / → keys) and in the chapter sheet (chapter / juz / bookmark
  // jumps). The h1 stays, screen-reader-only, so the page keeps its
  // heading for SEO and accessibility. No top padding: the sticky top
  // bar sits flush at the top of the viewport, full-screen like the
  // reference.
  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            breadcrumbJsonLd([
              { name: 'Home', url: SITE_URL },
              { name: 'Hifz', url: `${SITE_URL}/hifz` },
              { name: 'Mushaf', url: `${SITE_URL}/hifz/mushaf` },
              { name: `Page ${n}`, url: `${SITE_URL}/hifz/mushaf/${n}` },
            ]),
          ),
        }}
      />
      <h1 className="sr-only">
        Mushaf — Page {n} of {MUSHAF_TOTAL_PAGES} —{' '}
        {surahs.map((s) => `Surah ${s.name}`).join(' and ')}
      </h1>

      {/* SEO (2026-11-30, audit finding 5): crawlable prev/next links.
          Screen-reader-only — page turning lives in
          the reader and is untouched. Plain <a> links on purpose:
          no client JS, no prefetch storm. */}
      <nav aria-label="Mushaf page navigation" className="sr-only">
        {n > 1 && <a href={`/hifz/mushaf/${n - 1}`}>Previous mushaf page — page {n - 1}</a>}
        {n < MUSHAF_TOTAL_PAGES && <a href={`/hifz/mushaf/${n + 1}`}>Next mushaf page — page {n + 1}</a>}
      </nav>

      {/* SEO (2026-12-01, audit finding 5 remainder): links from this
          mushaf page to the surah pages it contains, so a crawler can
          travel mushaf page → surah page instead of only through the
          604-deep prev/next chain. Screen-reader-only; the surahs are
          the ones already computed for this page's heading. */}
      <nav aria-label="Surahs on this mushaf page" className="sr-only">
        {surahs.map((s) => (
          <a key={s.id} href={`/hifz/${s.slug}`}>
            Surah {s.name}
          </a>
        ))}
      </nav>

      <ReaderScreen initial={initial} routePage={n} />
    </main>
  );
}
