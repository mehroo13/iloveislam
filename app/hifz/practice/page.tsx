// app/hifz/practice/page.tsx — v1.11 practice tools (talqin, weak
// words, mistake map, mutashabihat, revision, Ramadan, word
// meanings, family, milestones, offline audio, voice search,
// leagues). One route, ?tool=… selects the tool client-side.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import PracticeClient from '../components/PracticeClient';
import { SITE_URL } from '../lib/fetch';

export const metadata: Metadata = {
  title: 'Practice Tools — I Love Islam',
  description:
    'Free Quran memorisation practice: listen and repeat, weak-word drills, mistake map, similar verses, Ramadan khatm planner, word meanings, family mode and more. No sign-up.',
  alternates: { canonical: `${SITE_URL}/hifz/practice` },
  robots: { index: false, follow: true },
};

export default function PracticePage() {
  return (
    <main className="min-h-dvh bg-[#F4F5F7] text-[#1C2420]">
      <Suspense fallback={null}>
        <PracticeClient />
      </Suspense>
    </main>
  );
}
