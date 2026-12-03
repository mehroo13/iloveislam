// app/hifz/page.tsx — I Love Islam hub landing (spec §1.1, §2, Tarteel-simple
// redesign 2026-11-21). Server-rendered shell + client progress widget
// (localStorage) + the shared surah list. One screen of choices, not a
// dashboard: continue, surahs, and a single row of links to the rest.
// The translatable chrome lives in HubClient (client component) so this
// page can keep its metadata export.
import type { Metadata } from 'next';
import ProgressWidget from './components/ProgressWidget';
import SurahList from './components/SurahList';
import HubClient, { HubMoreLinks } from './components/HubClient';
import { Breadcrumb, Attribution} from './components/HifzShared';
import { SITE_URL } from './lib/fetch';
import { ALL_SURAHS } from './surahs';

export const metadata: Metadata = {
  title: 'Memorise the Quran — Hifz Hub | I Love Islam',
  description:
    'Recite Quran aloud and get instant word-by-word feedback. Memorise the whole Quran — all 114 surahs and all 30 juz — with 7-day and 30-day hifz plans. Free, no sign-up.',
  alternates: { canonical: `${SITE_URL}/hifz` },
  openGraph: {
    title: 'Memorise the Quran — Hifz Hub | I Love Islam',
    description:
      'Recite Quran aloud and get instant word-by-word feedback. Memorise with 7-day and 30-day hifz plans. Free, no sign-up.',
    url: `${SITE_URL}/hifz`,
    siteName: 'I Love Islam',
    type: 'website',
  },
};

export default function HifzHubPage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${SITE_URL}/hifz`,
    name: 'Memorise the Quran — Hifz Hub',
    url: `${SITE_URL}/hifz`,
    inLanguage: 'en',
    description:
      'Recite Quran aloud and get instant word-by-word feedback. Memorise the whole Quran — all 114 surahs and all 30 juz — with 7-day and 30-day hifz plans.',
  };
  return (
    <main className="mx-auto max-w-3xl px-4 pb-16 pt-6 sm:pt-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Hifz' }]} />

      <HubClient />

      {/* Continue */}
      <div className="mt-6">
        <ProgressWidget />
      </div>

      {/* Surah list */}
      <div className="mt-6">
        <SurahList />
      </div>

      {/* Everything else — one row of links, not sections */}
      <HubMoreLinks />

      {/* SEO (2026-11-30, audit findings 3 + 5): the 114 surah links live
          behind the Surah tab, which crawlers never click, and no page
          outside /guides linked to the guides. This server-rendered,
          screen-reader-only nav puts every surah one click from the hub
          and links the guides — no visible change, tabs untouched.
          Plain <a> links on purpose: no client JS, no prefetch storm. */}
      <nav aria-label="All 114 surahs" className="sr-only">
        <ul>
          {ALL_SURAHS.map((s) => (
            <li key={s.id}>
              <a href={`/hifz/${s.slug}`}>
                Surah {s.id}: {s.name}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label="Quran memorisation guides" className="sr-only">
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

      <Attribution reciterName="Mishary Alafasy" />
    </main>
  );
}
