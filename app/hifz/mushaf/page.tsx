// app/hifz/mushaf/page.tsx — the Mushaf reader: your chosen edition
// (Madani 1405/1421/1441, Indo-Pak Qudratullah/Taj) in one
// continuous reader, or one page at a time (Part 2, §4–6).
import type { Metadata } from 'next';
import ReaderScreen from '../components/ReaderScreen';
import { fetchReaderPage } from '../lib/reader-page';
import { MUSHAF_TOTAL_PAGES } from '../mushaf';

export const metadata: Metadata = {
  title: 'Mushaf Reader — Read the Quran Continuously | I Love Islam',
  description:
    'Read the whole Quran in your chosen Mushaf edition — continuous scroll or one page at a time. Pinch to zoom, jump to any page, Surah or ayah, and pick up where you left off.',
  alternates: { canonical: 'https://www.iloveislam.life/hifz/mushaf' },
  openGraph: {
    title: 'Mushaf Reader — Read the Quran Continuously | I Love Islam',
    description:
      'Your chosen Mushaf edition in one continuous reader, or one page at a time.',
    url: 'https://www.iloveislam.life/hifz/mushaf',
    siteName: 'I Love Islam',
    type: 'website',
    // Sitewalk 2026-12-29: this was the only indexable page with no
    // og:image (its hand-written openGraph block replaced the layout
    // card), and its Twitter card fell back to the homepage's.
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Mushaf Reader — Read the Quran Continuously | I Love Islam',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Mushaf Reader — Read the Quran Continuously | I Love Islam',
    description:
      'Your chosen Mushaf edition in one continuous reader, or one page at a time.',
    images: ['/optimized/og-image.webp'],
  },
};

export default async function MushafReaderPage() {
  // ONE Mushaf reader (2026-12-25): this route renders the same
  // ReaderScreen as the homepage — same controls, edition, mic,
  // settings and Back behaviour. ?page/surah/ayah/edition/mode/
  // memorize deep links are honoured by the reader itself; with
  // no location it resumes the saved position. The URL is
  // preserved exactly (no redirect losing the location).
  const initial = await fetchReaderPage(1);
  return (
    <>
      <h1 className="sr-only">Mushaf Reader — Read the Quran Continuously</h1>
      {/* SEO (2026-11-30, audit finding 5): the 604 mushaf pages formed
          a next-only chain 603 hops deep. This server-rendered,
          screen-reader-only index links every page from the landing —
          no visible change. Plain <a> links on purpose: no client JS,
          no prefetch storm. */}
      <nav aria-label="All mushaf pages" className="sr-only">
        <ul>
          {Array.from({ length: MUSHAF_TOTAL_PAGES }, (_, i) => (
            <li key={i + 1}>
              <a href={`/hifz/mushaf/${i + 1}`}>Mushaf page {i + 1}</a>
            </li>
          ))}
        </ul>
      </nav>
      <ReaderScreen initial={initial} />
    </>
  );
}
