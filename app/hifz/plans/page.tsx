// app/hifz/plans/page.tsx — all memorisation plans (spec §5.2).
// 7-day and 30-day plans per surah, plus the Juz Amma 90-day plan.
// Every plan is free — no paid tier, no limits.
//
// Plans + Challenges rebuild (2026-12-05): the page is a picker, not
// a wall — the "Your plan" card on top, then four plain choices
// (pick a surah, Juz Amma, Khatm). Tapping a choice shows that one
// plan only. The old page rendered all 228 surah cards at once
// (200,105px tall).
import type { Metadata } from 'next';
import PlansListClient from '../components/PlansListClient';
import { Breadcrumb, Attribution, BackToReader} from '../components/HifzShared';
import { SITE_URL } from '../lib/fetch';

export const metadata: Metadata = {
  title: 'Hifz Plans — 7-Day, 30-Day & 90-Day | I Love Islam',
  description:
    'Memorization plans for every surah: 7-day plans, 30-day plans and the Juz Amma 90-day plan, each paired with the recitation coach.',
  alternates: { canonical: `${SITE_URL}/hifz/plans` },
};

export default function PlansPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:pt-8">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Plans' },
        ]}
      />
      <BackToReader />
      <header className="mt-4">
        <h1 className="text-3xl font-bold tracking-tight text-[#102E26] sm:text-4xl">Memorization plans</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#5b6b62] sm:text-base">
          Every plan pairs each day&apos;s ayahs with the recitation coach. A day shows a tick
          once you have recited its ayahs with the coach.
        </p>
      </header>

      <div className="mt-6">
        <PlansListClient />
      </div>

      <Attribution reciterName="Mishary Alafasy" />
    </main>
  );
}
