// app/hifz/memorize/page.tsx — Memorize tab (spec §22).
import type { Metadata } from 'next';
import MemorizeClient from '../components/MemorizeClient';
import { Breadcrumb, BackToReader } from '../components/HifzShared';
import { SITE_URL } from '../lib/fetch';
import PageHeader from '../components/PageHeader';

export const metadata: Metadata = {
  title: 'Memorize — Hide & Recite | I Love Islam',
  description:
    'Test your memorisation by hiding the verses and reciting from memory. Track every surah, juz and hizb..',
  alternates: { canonical: `${SITE_URL}/hifz/memorize` },
  robots: { index: false, follow: true },
};

export default function MemorizePage() {
  return (
    <main className="mx-auto max-w-3xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Memorize' },
        ]}
      />
      <BackToReader />
      <PageHeader titleKey="page.memorize.title" introKey="page.memorize.intro" titleClassName="page-title text-3xl font-bold tracking-tight text-[#111827] sm:text-4xl" introClassName="mt-2 text-sm leading-relaxed text-[#6B7280] sm:text-base" />
      <div className="mt-6">
        <MemorizeClient />
      </div>
    </main>
  );
}
