import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy — I Love Islam',
  description:
    'Your Hifz app works without an account. As a guest, we do not ask for personal information to use it. Read how optional accounts, cookies, analytics and the contact form work.',
  openGraph: {
    title: 'Privacy Policy — I Love Islam',
    description: 'Your privacy is protected. No registration required — the Hifz app works as a guest.',
    type: 'website',
    url: 'https://www.iloveislam.life/privacy',
    siteName: 'I Love Islam',
    locale: 'en_US',
    images: [{ url: '/optimized/og-image.webp', width: 1200, height: 630, alt: 'Privacy Policy — I Love Islam' }],
  },
  twitter: {
    card: 'summary',
    title: 'Privacy Policy — I Love Islam',
    description: 'How the Hifz app handles your data. The app works as a guest, with no registration.',
  },
  alternates: { canonical: 'https://www.iloveislam.life/privacy' },
  robots: {
    index: true, follow: true,
    googleBot: { index: true, follow: true },
  },
};

// 2026-12-03 (SEO audit, finding 19 residual): the legal pages had
// only a BreadcrumbList — no WebPage node. The array keeps the
// breadcrumb and adds the page node. Head-only, no visible change.
const jsonLd = [
  {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.iloveislam.life' },
      { '@type': 'ListItem', position: 2, name: 'Privacy Policy', item: 'https://www.iloveislam.life/privacy' },
    ],
  },
  {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': 'https://www.iloveislam.life/privacy',
    url: 'https://www.iloveislam.life/privacy',
    name: 'Privacy Policy — I Love Islam',
    description:
      'Your Hifz app works without an account. As a guest, we do not ask for personal information to use it. Read how optional accounts, cookies, analytics and the contact form work.',
    inLanguage: 'en',
  },
];

export default function PrivacyLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {children}
    </>
  );
}
