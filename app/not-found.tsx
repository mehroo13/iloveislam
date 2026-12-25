// app/not-found.tsx — 404 page (SEO 2026-12-25). The default Next
// 404 inherited the root layout's homepage title, canonical and
// index,follow robots (alongside its own noindex), so a missing URL
// presented itself as an indexable copy of the homepage. This page
// is honestly noindex, carries no canonical, and links back into the
// site graph. Same plain card look as the trust pages.
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Page not found | I Love Islam',
  description: 'This page does not exist. Read the Mushaf, open the Hifz hub, or browse the Quran guides.',
  robots: { index: false, follow: true },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
};

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-3xl flex-col items-center justify-center px-5 py-16 text-center">
      <p className="text-sm font-bold uppercase tracking-[0.15em] text-[#15803D]">404</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#102E26]">Page not found</h1>
      <p className="mt-3 max-w-md text-sm leading-relaxed text-[#5b6b62]">
        The page you asked for does not exist. You can read the Quran in the Mushaf,
        memorise with the recitation coach, or browse the guides.
      </p>
      <nav aria-label="Site" className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-6 py-3 text-sm font-bold text-white hover:bg-[#15803D]"
        >
          Mushaf Reader
        </Link>
        <Link
          href="/hifz"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-6 py-3 text-sm font-bold text-[#102E26] hover:border-[#15803D]"
        >
          Hifz Hub
        </Link>
        <Link
          href="/guides"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-6 py-3 text-sm font-bold text-[#102E26] hover:border-[#15803D]"
        >
          Quran Guides
        </Link>
      </nav>
    </main>
  );
}
