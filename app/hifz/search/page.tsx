// app/hifz/search/page.tsx — Search hub (spec §22).
// The ONE search screen: Tarteel-style minimal layout (back arrow +
// "Search" title, sticky pill at the top, live suggestions, one
// result list). ?q= deep-links a query (mistake sheet, shared link);
// ?surah=N scopes the search to one surah (from a surah page).
import type { Metadata } from 'next';
import { Suspense } from 'react';
import SearchClient from '../components/SearchClient';
import { SITE_URL } from '../lib/fetch';

export const metadata: Metadata = {
  title: 'Search the Quran — Text & Voice | I Love Islam',
  description:
    'Find any ayah by Arabic or English words, or by reciting it. Jump to any surah, juz or mushaf page..',
  alternates: { canonical: `${SITE_URL}/hifz/search` },
  robots: { index: false, follow: true },
};

export default function SearchPage() {
  // CAPACITOR (static export): the page cannot read ?q=/?surah=
  // server-side — SearchClient reads them client-side via
  // useSearchParams (under this Suspense boundary).
  return (
    <main className="safe-pb-10 mx-auto w-full max-w-3xl">
      <Suspense fallback={null}>
        <SearchClient />
      </Suspense>
      <div className="px-4 pt-6">
      </div>
    </main>
  );
}
