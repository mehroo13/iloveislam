// app/page.tsx — the landing page is the Mushaf Reader (Step 1 of
// the step-by-step Tarteel match): the reader screen opens when the
// website opens. Server-rendered with page 1 (Al-Fatihah) so the
// first paint already has the real text.

import type { Metadata } from 'next';
import OpeningScreen from './components/OpeningScreen';
import ReaderFontPreloads from './components/ReaderFontPreloads';
import ReaderScreen from './hifz/components/ReaderScreen';
import { fetchReaderPage } from './hifz/lib/reader-page';

export const metadata: Metadata = {
  title: 'Read the Quran — Mushaf Reader | I Love Islam',
  description:
    'Read the Quran in your chosen Mushaf edition with tajweed colours, page by page — free, no sign-up, with an AI recitation coach that checks your recitation word by word.',
  alternates: { canonical: 'https://www.iloveislam.life/' },
  openGraph: {
    title: 'Read the Quran — Mushaf Reader | I Love Islam',
    description:
      'Read the Quran in your chosen Mushaf edition with tajweed colours, page by page.',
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
      'Read the Quran in your chosen Mushaf edition with tajweed colours, page by page — free, no sign-up, with an AI recitation coach that checks your recitation word by word.',
    images: ['/optimized/og-image.webp'],
  },
};

// Website ISR (v2.0 app copy drops this for static export; the
// website keeps hourly revalidation of the home shell).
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
      'Read the whole Quran in your chosen Mushaf edition — all 114 surahs, all 30 juz — with an AI recitation coach that checks your recitation word by word.',
  };
  return (
    <>
      {/* v1.12 opening screen (packaged app only): Bismillah in
          Arabic on cream instead of a plain white screen. Only on
          the home route — the app always launches here, and putting
          this in the root layout repeated it in all ~7,000 static
          pages and pushed the AAB over Play's 150 MB cap. The
          component owns show/hide (v1.11's external opening.js never
          re-ran on soft navigation back home, so the screen stuck);
          see app/components/OpeningScreen.tsx. */}
      <ReaderFontPreloads />
      <OpeningScreen />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <div className="sr-only">
        <h1>Read the Quran — Mushaf Reader</h1>
        <p>
          Read the whole Quran in your chosen Mushaf edition — all 114 surahs, all 30
          juz, from Al-Fatihah to An-Nas — and memorise it with
          an AI recitation coach that listens and gives instant word-by-word
          feedback.
        </p>
        <nav aria-label="Site">
          <a href="/hifz">Memorise the Quran — Hifz Hub</a>
          <a href="/hifz/mushaf">Mushaf Reader</a>
          <a href="/guides">Quran memorisation guides</a>
          <a href="/guides/how-to-memorize-the-quran">How to Memorize the Quran</a>
          <a href="/guides/memorize-quran-online-free">Memorize Quran Online</a>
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
