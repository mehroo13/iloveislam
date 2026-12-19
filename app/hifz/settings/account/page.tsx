// app/hifz/settings/account/page.tsx — Account & backup detail screen.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import DetailShell from '../DetailShell';
import AccountSection from '../../components/AccountSection';
import { SITE_URL } from '../../lib/fetch';

export const metadata: Metadata = {
  title: 'Account — Settings | I Love Islam',
  description: 'Optional account and cloud backup for your Hifz progress. Everything works as a guest too.',
  alternates: { canonical: `${SITE_URL}/hifz/settings/account` },
  robots: { index: false, follow: true },
};

export default function AccountSettingsPage() {
  // CAPACITOR (static export): the page cannot read ?auth= server-side
  // — AccountSection reads it client-side via useSearchParams (under
  // this Suspense boundary).
  return (
    <DetailShell titleKey="rb.set.account">
      <Suspense fallback={null}>
        <AccountSection />
      </Suspense>
    </DetailShell>
  );
}
