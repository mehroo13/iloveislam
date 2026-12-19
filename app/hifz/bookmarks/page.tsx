// app/hifz/bookmarks/page.tsx — Bookmarks list (Stage 5, §6).
// Rebuilt 2026-12-10 (v1.5 FIX 2) in the new design: the screen now
// matches the rebuilt screens (Mistakes overview / My Progress):
// light-grey page, BackToReader + 22px ink heading, white cards.
// Metadata/SEO unchanged; all functionality lives in
// BookmarksClient (rebuilt in the same pass).
import type { Metadata } from 'next';
import BookmarksClient from '../components/BookmarksClient';
import { Breadcrumb, BackToReader } from '../components/HifzShared';
import { SITE_URL } from '../lib/fetch';
import PageHeader from '../components/PageHeader';

export const metadata: Metadata = {
  title: 'Bookmarks — Saved Ayahs & Mushaf Pages | I Love Islam',
  description:
    'Your saved ayahs and Mushaf pages, with notes. Stored only on this device, included in progress export/import.',
  alternates: { canonical: `${SITE_URL}/hifz/bookmarks` },
  robots: { index: false, follow: true },
};

export default function BookmarksPage() {
  return (
    <main className="mx-auto max-w-3xl bg-[#F4F5F7] safe-page-pt-4 safe-pb-16 safe-px-5 px-5">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Bookmarks' },
        ]}
      />
      <BackToReader />
      <PageHeader titleKey="page.bookmarks.title" introKey="page.bookmarks.intro" headerClassName="mt-2" titleClassName="page-title text-[22px] font-bold text-[#111827]" introClassName="mt-1 text-sm leading-relaxed text-[#6B7280]" />
      <div className="mt-6">
        <BookmarksClient />
      </div>
    </main>
  );
}
