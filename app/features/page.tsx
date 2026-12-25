// app/features/page.tsx — public Features directory (website, 2026-12-25).
// Same registry + directory component as the Dashboard overlay's
// Features tab. Indexable; no personal data is rendered here.
import type { Metadata } from 'next';
import FeaturesDirectory from '../hifz/components/FeaturesDirectory';
import FeaturesNav from './FeaturesNav';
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
      <FeaturesNav />
      <FeaturesDirectory headingLevel={1} />
    </main>
  );
}
