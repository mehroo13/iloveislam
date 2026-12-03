import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service — I Love Islam | Free Quran Memorization App',
  description:
    'Read the terms of service for I Love Islam — a free AI Quran memorisation app, provided as-is for educational and personal use.',
  openGraph: {
    title: 'Terms of Service — I Love Islam',
    description: 'Free Quran memorisation app terms of service. All features are provided as-is for educational use.',
    type: 'website',
    url: 'https://www.iloveislam.life/terms',
    siteName: 'I Love Islam',
    locale: 'en_US',
    images: [{ url: '/optimized/og-image.webp', width: 1200, height: 630, alt: 'Terms of Service — I Love Islam' }],
  },
  twitter: {
    card: 'summary',
    title: 'Terms of Service — I Love Islam',
    description: 'Free Quran memorisation app terms of service.',
  },
  alternates: { canonical: 'https://www.iloveislam.life/terms' },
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
      { '@type': 'ListItem', position: 2, name: 'Terms of Service', item: 'https://www.iloveislam.life/terms' },
    ],
  },
  {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': 'https://www.iloveislam.life/terms',
    url: 'https://www.iloveislam.life/terms',
    name: 'Terms of Service — I Love Islam',
    description:
      'Read the terms of service for I Love Islam — a free AI Quran memorisation app, provided as-is for educational and personal use.',
    inLanguage: 'en',
  },
];

export default function TermsLayout({ children }: { children: React.ReactNode }) {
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
