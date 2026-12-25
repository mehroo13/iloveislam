// app/hifz/challenges/page.tsx — group challenges (spec §15.9).
// No accounts: challenges live in localStorage and sync via share links.
import type { Metadata } from 'next';
import ChallengesClient from '../components/ChallengesClient';
import { Breadcrumb, BackToReader } from '../components/HifzShared';
import { SITE_URL, ogTwitter } from '../lib/fetch';
import PageHeader from '../components/PageHeader';

export const metadata: Metadata = {
  title: 'Group Challenges — Memorise Together | I Love Islam',
  description:
    'Start a memorisation challenge with family or friends: share a code, recite to the coach, and track group progress together. Free, no sign-up.',
  alternates: { canonical: `${SITE_URL}/hifz/challenges` },
  ...ogTwitter(
    'Group Challenges — Memorise Together | I Love Islam',
    'Start a memorisation challenge with family or friends: share a code, recite to the coach, and track group progress together. Free, no sign-up.',
    `${SITE_URL}/hifz/challenges`,
  ),
};

export default function ChallengesPage() {
  return (
    <main className="mx-auto max-w-3xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Challenges' },
        ]}
      />
      <BackToReader />
      <PageHeader titleKey="page.challenges.title" introKey="page.challenges.intro" />
      <div className="mt-6">
        <ChallengesClient />
      </div>
    </main>
  );
}
