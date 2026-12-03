// app/page.tsx — the landing page is the Mushaf Reader (Step 1 of
// the step-by-step Tarteel match): the reader screen opens when the
// website opens. Server-rendered with page 1 (Al-Fatihah) so the
// first paint already has the real text.

import type { Metadata } from 'next';
import ReaderScreen from './hifz/components/ReaderScreen';
import { fetchReaderPage } from './hifz/lib/reader-page';

export const metadata: Metadata = {
  title: 'Read the Quran — Mushaf Reader | I Love Islam',
  description:
    'Read the Quran in the Madani Mushaf with tajweed colours. Swipe through all 604 pages — Al-Fatihah to An-Nas. Free, no sign-up.',
  alternates: { canonical: 'https://www.iloveislam.life/' },
  openGraph: {
    title: 'Read the Quran — Mushaf Reader | I Love Islam',
    description:
      'Read the Quran in the Madani Mushaf with tajweed colours. Swipe through all 604 pages. Free, no sign-up.',
    url: 'https://www.iloveislam.life/',
    siteName: 'I Love Islam',
    type: 'website',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Read the Quran — Mushaf Reader | I Love Islam',
      },
    ],
  },
  // Page-specific Twitter card (the layout only carries the generic site
  // title/description). Hidden, head-only — no visible change.
  twitter: {
    card: 'summary_large_image',
    title: 'Read the Quran — Mushaf Reader | I Love Islam',
    description:
      'Read the Quran in the Madani Mushaf with tajweed colours. Swipe through all 604 pages — Al-Fatihah to An-Nas. Free, no sign-up.',
    images: ['/optimized/og-image.webp'],
  },
};

export const revalidate = 3600;

export default async function HomePage() {
  const initial = await fetchReaderPage(1);
  // SEO (2026-11-30, audit finding 2): the home route is the reader app
  // shell, so crawlers saw zero links and no H1. This block is
  // screen-reader-only — no visible change. Plain <a> links on purpose:
  // no client JS, no prefetch storm, and crawlers follow them exactly
  // like any link. It reconnects the home page to the site graph
  // (Hifz hub, Mushaf reader, guides).
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': 'https://www.iloveislam.life/',
    name: 'Read the Quran — Mushaf Reader',
    url: 'https://www.iloveislam.life/',
    inLanguage: 'en',
    description:
      'Read the whole Quran in the Madani Mushaf — all 114 surahs, all 30 juz, all 604 pages — with an AI recitation coach that checks your recitation word by word. Free, no sign-up.',
  };
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <div className="sr-only">
        <h1>Read the Quran — Mushaf Reader</h1>
        <p>
          Read the whole Quran in the Madani Mushaf — all 114 surahs, all 30
          juz, all 604 pages from Al-Fatihah to An-Nas — and memorise it with
          an AI recitation coach that listens and gives instant word-by-word
          feedback. Free forever, no sign-up.
        </p>
        <nav aria-label="Site">
          <a href="/hifz">Memorise the Quran — Hifz Hub</a>
          <a href="/hifz/mushaf">Mushaf Reader — all 604 pages</a>
          <a href="/guides">Quran memorisation guides</a>
          <a href="/guides/how-to-memorize-the-quran">How to Memorize the Quran</a>
          <a href="/guides/memorize-quran-online-free">Memorize Quran Online Free</a>
          <a href="/guides/quran-recitation-checker">Quran Recitation Checker</a>
          <a href="/guides/learn-quran-online">Learn Quran Online</a>
          <a href="/guides/best-hifz-app">Best Hifz App</a>
          <a href="/guides/tajweed">Tajweed</a>
          <a href="/guides/quran-for-kids">Quran for Kids</a>
          <a href="/guides/revision-murajahah">Revision (Murajahah)</a>
        </nav>
      </div>
      <ReaderScreen initial={initial} />
    </>
  );
}
