// app/features/page.tsx — public Features directory (website, 2026-12-25).
// Same registry + directory component as the Dashboard overlay's
// Features tab. Indexable; no personal data is rendered here.
import type { Metadata } from 'next';
import Link from 'next/link';
import FeaturesDirectory from '../hifz/components/FeaturesDirectory';
import { SITE_URL } from '../hifz/lib/fetch';

export const metadata: Metadata = {
  title: 'Features — I Love Islam',
  description:
    'Every I Love Islam feature in one place: printed Mushaf editions, AI recitation coach, Hifz memorisation, revision, tafsir, word meanings, plans and progress. Free, no sign-up.',
  alternates: { canonical: `${SITE_URL}/features` },
  openGraph: {
    title: 'Features — I Love Islam',
    description:
      'Printed Mushaf, AI recitation coach, Hifz, revision, tafsir and more — free, no sign-up.',
    url: `${SITE_URL}/features`,
    siteName: 'I Love Islam',
    type: 'website',
  },
};

export default function FeaturesPage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-4 sm:px-6">
      <nav aria-label="Primary" className="flex items-center gap-5 border-b border-hairline pb-1">
        <Link href="/?dashboard=1" prefetch={false} className="flex min-h-[48px] items-center text-[15px] font-medium text-muted">
          Dashboard
        </Link>
        <Link href="/features" aria-current="page" className="flex min-h-[48px] items-center border-b-2 border-current text-[15px] font-bold" style={{ color: 'var(--t-accent-text)' }}>
          Features
        </Link>
        <Link href="/hifz/goals" prefetch={false} className="flex min-h-[48px] items-center text-[15px] font-medium text-muted">
          Goals
        </Link>
      </nav>
      <FeaturesDirectory headingLevel={1} />
    </main>
  );
}
