// app/hifz/mushaf/page.tsx — the Mushaf reader: your chosen edition
// (Madani 1405/1421/1441, Indo-Pak Qudratullah/Taj) in one
// continuous reader, or one page at a time (Part 2, §4–6).
import type { Metadata } from 'next';
import { Suspense } from 'react';
import MushafReader from '../components/MushafReader';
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
  },
};

export default function MushafReaderPage() {
  return (
    <>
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
      <Suspense fallback={null}>
        <MushafReader />
      </Suspense>
    </>
  );
}
