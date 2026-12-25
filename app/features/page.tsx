// app/features/page.tsx — public Features directory (website, 2026-12-25).
// Same registry + directory component as the Dashboard overlay's
// Features tab. Indexable; no personal data is rendered here.
import type { Metadata } from 'next';
import Link from 'next/link';
import FeaturesDirectory from '../hifz/components/FeaturesDirectory';
import { SITE_URL, ogTwitter, breadcrumbJsonLd } from '../hifz/lib/fetch';

export const metadata: Metadata = {
  title: 'Features — I Love Islam',
  description:
    'Every I Love Islam feature in one place: printed Mushaf editions, AI recitation coach, Hifz memorisation, revision, tafsir, word meanings, plans and progress. Free, no sign-up.',
  alternates: { canonical: `${SITE_URL}/features` },
  ...ogTwitter(
    'Features — I Love Islam',
    'Every I Love Islam feature in one place: printed Mushaf editions, AI recitation coach, Hifz memorisation, revision, tafsir, word meanings, plans and progress. Free, no sign-up.',
    `${SITE_URL}/features`,
  ),
};

export default function FeaturesPage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-4 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            {
              '@context': 'https://schema.org',
              '@type': 'WebPage',
              '@id': `${SITE_URL}/features`,
              url: `${SITE_URL}/features`,
              name: 'Features — I Love Islam',
              inLanguage: 'en',
            },
            breadcrumbJsonLd([
              { name: 'Home', url: SITE_URL },
              { name: 'Features', url: `${SITE_URL}/features` },
            ]),
          ]),
        }}
      />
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
