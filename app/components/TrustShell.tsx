// app/components/TrustShell.tsx — shared shell for the trust pages
// (About, Contact, Privacy, Terms), rebuilt 2026-11-25 in the new
// app design: light-grey background, white cards, circular back
// button to Home. Replaces the old emerald-gradient pages and the
// dark-green Header/Footer chrome (deleted with them).
'use client';

import Link from 'next/link';
import { useT } from '../hifz/lib/i18n';
import AdSlot from './AdSlot';
import type { ReactNode } from 'react';

const FOOTER_LINKS = [
  { href: '/', labelKey: 'nav.home' },
  { href: '/hifz', labelKey: 'trust.hifzHub' },
  { href: '/about', labelKey: 'trust.about' },
  { href: '/contact', labelKey: 'trust.contact' },
  { href: '/privacy', labelKey: 'set.privacy' },
  { href: '/terms', labelKey: 'trust.terms' },
];

export default function TrustShell({ title, children }: { title: string; children: ReactNode }) {
  const t = useT();
  return (
    <div className="min-h-screen bg-[#F8F8F8] text-[#111827]">
      <header className="safe-pt-4 safe-px-4 mx-auto flex max-w-3xl items-center justify-between px-4 pb-3">
        <Link
          href="/"
          aria-label={t('trust.backHome')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#111827]/25 bg-transparent text-[#111827] hover:bg-white"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-5 w-5 rtl:-scale-x-100"
            aria-hidden="true"
          >
            <path d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
        </Link>
        <h1 className="text-xl font-bold leading-none">{title}</h1>
        <div className="w-11 shrink-0" />
      </header>
      <AdSlot position="header" />
      <main className="mx-auto max-w-3xl px-4 pb-8">{children}</main>
      <AdSlot position="footer" />
      <footer className="safe-pb-10 mx-auto max-w-3xl px-4 pt-2">
        <div className="border-t border-[#E5E7EB] pt-4 text-center">
          <p className="text-xs text-[#9CA3AF]">{t('trust.madeWithLove')}</p>
          <nav aria-label={t('trust.footer')}  className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            {FOOTER_LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="text-xs text-[#6B7280] hover:text-[#111827]">
                {t(l.labelKey)}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
