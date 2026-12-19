// app/hifz/settings/page.tsx — Settings (v1.32 unified surface:
// the same ReaderSettings as the dashboard/reader gear).
import type { Metadata } from 'next';
import SettingsStandalone from '../components/SettingsStandalone';
import { SITE_URL } from '../lib/fetch';

export const metadata: Metadata = {
  title: 'Settings — Language, Theme & Privacy | I Love Islam',
  description:
    'Hifz settings: language, theme, mushaf layout, recitation and privacy. Everything stays on your device.',
  alternates: { canonical: `${SITE_URL}/hifz/settings` },
  robots: { index: false, follow: true },
};

export default function SettingsPage() {
  return <SettingsStandalone />;
}
