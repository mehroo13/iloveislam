// app/hifz/search/page.tsx — Search hub (spec §22).
// The ONE search screen: Tarteel-style minimal layout (back arrow +
// "Search" title, sticky pill at the top, live suggestions, one
// result list). ?q= deep-links a query (mistake sheet, shared link);
// ?surah=N scopes the search to one surah (from a surah page).
import type { Metadata } from 'next';
import SearchClient from '../components/SearchClient';
import { Attribution } from '../components/HifzShared';
import { SITE_URL } from '../lib/fetch';

export const metadata: Metadata = {
  title: 'Search the Quran — Text & Voice | I Love Islam',
  description:
    'Find any ayah by Arabic or English words, or by reciting it. Jump to any surah, juz or mushaf page. Free, no sign-up.',
  alternates: { canonical: `${SITE_URL}/hifz/search` },
  robots: { index: false, follow: true },
};

export default async function SearchPage({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string; surah?: string }>;
}) {
  const params = await searchParams;
  const q = params?.q ?? '';
  const surahRaw = Number(params?.surah ?? '');
  const surahScopeId =
    Number.isInteger(surahRaw) && surahRaw >= 1 && surahRaw <= 114 ? surahRaw : null;
  return (
    <main className="mx-auto w-full max-w-3xl pb-10">
      <SearchClient initialQuery={q} surahScopeId={surahScopeId} />
      <div className="px-4 pt-6">
        <Attribution reciterName="Mishary Alafasy" />
      </div>
    </main>
  );
}
