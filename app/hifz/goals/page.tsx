// app/hifz/goals/page.tsx — Goals (spec §22).
import type { Metadata } from 'next';
import GoalsClient from '../components/GoalsClient';
import { Breadcrumb, BackToReader } from '../components/HifzShared';
import { SITE_URL } from '../lib/fetch';
import PageHeader from '../components/PageHeader';

export const metadata: Metadata = {
  title: 'Goals — Smart Hifz Goals | I Love Islam',
  description:
    'Set a custom hifz goal — portion, deadline and type — and get a daily plan. Unlimited goals.',
  alternates: { canonical: `${SITE_URL}/hifz/goals` },
  robots: { index: false, follow: true },
};

export default async function GoalsPage() {
  // CAPACITOR (static export): no searchParams at build — GoalsClient
  // reads ?preset= client-side (see urlPreset fallback there).
  const preset = undefined;
  return (
    <main className="mx-auto max-w-3xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Goals' },
        ]}
      />
      <BackToReader />
      <PageHeader titleKey="page.goals.title" introKey="page.goals.intro" />
      <div className="mt-6">
        <GoalsClient preset={preset} />
      </div>
    </main>
  );
}
