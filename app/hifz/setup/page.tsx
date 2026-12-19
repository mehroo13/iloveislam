// app/hifz/setup/page.tsx — Book Settings (mushaf edition picker),
// standalone, so Settings can link to it (Mushaf Layout row).
//
// Header: pale mint-green gradient wash fading to light grey, "Setup"
// centred — matching the reference. No back pill on this screen.
import type { Metadata } from 'next';
import BookSettings from '../components/BookSettings';
import { SITE_URL } from '../lib/fetch';
import PageHeader from '../components/PageHeader';

export const metadata: Metadata = {
  title: 'Book Settings — Choose your Mushaf | I Love Islam',
  description:
    'Choose your Mushaf edition — Madani 1405, 1421 or 1441, or Indo-Pak Qudratullah and Taj prints. Everything stays on your device.',
  alternates: { canonical: `${SITE_URL}/hifz/setup` },
  robots: { index: false, follow: true },
};

export default function SetupPage() {
  return (
    <main className="mx-auto max-w-3xl px-4">
      <div className="safe-page-pt-8 -mx-4 bg-[linear-gradient(180deg,#D2EFDF_0%,#E2F4EB_45%,#F4F5F7_100%)] px-4 pb-6">
        <PageHeader titleKey="page.setup.title" headerClassName="" titleClassName="text-center text-xl font-bold text-[#111827]" />
      </div>
      <div className="safe-pb-24 -mx-4 bg-[#F4F5F7] px-4 pt-4">
        <BookSettings continueHref="/hifz/settings" />
      </div>
    </main>
  );
}
