// app/hifz/plans/page.tsx — all memorisation plans (spec §5.2).
// 7-day and 30-day plans per surah, plus the Juz Amma 90-day plan.
// Plans have no limits.
//
// Plans + Challenges rebuild (2026-12-05): the page is a picker, not
// a wall — the "Your plan" card on top, then four plain choices
// (pick a surah, Juz Amma, Khatm). Tapping a choice shows that one
// plan only. The old page rendered all 228 surah cards at once
// (200,105px tall).
import type { Metadata } from 'next';
import PlansListClient from '../components/PlansListClient';
import { Breadcrumb, BackToReader} from '../components/HifzShared';
import { SITE_URL, ogTwitter } from '../lib/fetch';
import PageHeader from '../components/PageHeader';

export const metadata: Metadata = {
  title: 'Hifz Plans — 7-Day, 30-Day & 90-Day | I Love Islam',
  description:
    'Memorization plans for every surah: 7-day plans, 30-day plans and the Juz Amma 90-day plan, each paired with the recitation coach.',
  alternates: { canonical: `${SITE_URL}/hifz/plans` },
  ...ogTwitter(
    'Hifz Plans — 7-Day, 30-Day & 90-Day | I Love Islam',
    'Memorization plans for every surah: 7-day plans, 30-day plans and the Juz Amma 90-day plan, each paired with the recitation coach.',
    `${SITE_URL}/hifz/plans`,
  ),
};

export default function PlansPage() {
  return (
    <main className="mx-auto max-w-6xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Plans' },
        ]}
      />
      <BackToReader />
      <PageHeader titleKey="page.plans.title" introKey="page.plans.intro" introClassName="mt-2 max-w-2xl text-sm leading-relaxed text-[#5b6b62] sm:text-base" />

      <div className="mt-6">
        <PlansListClient />
      </div>

    </main>
  );
}
