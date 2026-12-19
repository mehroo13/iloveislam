// app/hifz/test/page.tsx — Test Mode (spec §15.1).
import type { Metadata } from 'next';
import TestClient from '../components/TestClient';
import { Breadcrumb, BackToReader } from '../components/HifzShared';
import { SITE_URL } from '../lib/fetch';
import PageHeader from '../components/PageHeader';

export const metadata: Metadata = {
  title: 'Test Mode — Exam-Style Recall Test | I Love Islam',
  description:
    'Test your hifz like a teacher would: random ayahs starting from what you have memorised, filled from the whole Quran when you have fewer memorised than the question count. Arabic hidden, no cue. Recite from memory and mark yourself honestly.',
  alternates: { canonical: `${SITE_URL}/hifz/test` },
  robots: { index: false, follow: true },
};

export default function TestPage() {
  return (
    <main className="mx-auto max-w-3xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Test Mode' },
        ]}
      />
      <BackToReader />
      <PageHeader titleKey="page.test.title" introKey="page.test.intro" />
      <div className="mt-6">
        <TestClient />
      </div>
    </main>
  );
}
