import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'About Us — I Love Islam | AI Quran Memorization App',
  description:
    'Learn about I Love Islam — an AI recitation coach that helps you memorise the whole Quran: all 114 surahs and 30 juz, with hifz plans, Mushaf reading, Test Mode and Voice Search. Private by design.',
  openGraph: {
    title: 'About I Love Islam — AI Quran Memorization App',
    description: 'An AI recitation coach to help you memorise the Quran — the whole Quran, with plans, Mushaf reading and tests. ',
    type: 'website',
    images: [{ url: '/optimized/og-image.webp', width: 1200, height: 630, alt: 'I Love Islam — Memorise the Quran with AI' }],
    url: 'https://www.iloveislam.life/about',
    siteName: 'I Love Islam',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'About I Love Islam',
    description: 'AI Quran memorisation app — the whole Quran, with a coach that listens. Learn about our mission.',
  },
  alternates: { canonical: 'https://www.iloveislam.life/about' },
  robots: {
    index: true, follow: true,
    googleBot: { index: true, follow: true, 'max-snippet': -1, 'max-image-preview': 'large' },
  },
};

// Breadcrumb only here — the AboutPage node itself lives in
// app/about/page.tsx (SEO 2026-12-25: both files declared an
// AboutPage for the same URL, so the page carried two).
const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.iloveislam.life' },
    { '@type': 'ListItem', position: 2, name: 'About', item: 'https://www.iloveislam.life/about' },
  ],
};

export default function AboutLayout({ children }: { children: React.ReactNode }) {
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
