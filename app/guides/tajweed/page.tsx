// app/guides/tajweed/page.tsx — SEO guide page (2026-11-30).
// Original article. Tajweed rules are described in plain English at
// the level of the standard textbook rules (Noon Saakinah, Meem
// Saakinah, Madd, Qalqalah, Makharij). No invented hadith, no benefit
// claims. The coach's limit is stated plainly: it does not check
// tajweed, and a qualified teacher is still needed.
import type { Metadata } from 'next';
import Link from 'next/link';
import TrustShell from '../../components/TrustShell';
import { SITE_URL } from '../../hifz/lib/fetch';
import {
  GuideBreadcrumb,
  GuideByline,
  GuideCta,
  GuideFaq,
  GuideImage,
  GuideMore,
  GuideTakeaways,
  guideJsonLd,
  jsonLdHtml,
  type Faq,
} from '../guide-shared';

const TITLE = 'Tajweed — Learn the Rules of Quran Recitation';
const DESCRIPTION =
  'What is tajweed? The rules of Quran recitation explained in plain English — Noon Saakinah, Meem Saakinah, Madd, Qalqalah — and how to start learning them with a teacher.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/tajweed` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/tajweed`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Tajweed — Learn the Rules of Quran Recitation — I Love Islam',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    images: ['/optimized/og-image.webp'],
  },
};

const FAQS: Faq[] = [
  {
    q: 'What is tajweed?',
    a: 'Tajweed is the set of rules for reciting the Quran correctly — giving every letter its proper sound, its proper place of articulation, and its proper length. It covers how letters change when they meet, how long to stretch a sound, and where to stop.',
  },
  {
    q: 'Do I need to learn tajweed to read the Quran?',
    a: 'You can start reading and memorizing before your tajweed is perfect — many people do. But tajweed is part of reciting the Quran properly, so it is worth learning alongside your reading, with a teacher who can hear you and correct you.',
  },
  {
    q: 'Does the AI coach on this site check tajweed?',
    a: 'No. The coach checks word accuracy only: whether you recited the right words, in the right order, without skipping any. It does not judge tajweed, pronunciation details, or the beauty of your voice. For tajweed, a qualified teacher is still needed.',
  },
  {
    q: 'What are the main tajweed rules to learn first?',
    a: 'Start with the places where letters are formed (makharij), then the rules of Noon Saakinah and Tanween — Izhar, Idgham, Iqlab and Ikhfa — then Meem Saakinah, then Madd (lengthening) and Qalqalah (the echoing letters). Learn one rule at a time and practise it until it is natural.',
  },
  {
    q: 'Can I learn tajweed online?',
    a: 'Yes, up to a point: you can learn the rules from lessons and listen to reciters to hear them applied. But tajweed has to be heard — a teacher who listens to you recite and corrects you is the part no recording can replace.',
  },
  {
    q: 'How long does it take to learn tajweed?',
    a: 'The basic rules take a few months of regular practice with a teacher; applying them smoothly while reciting takes longer. It is a gradual skill — learn one rule, practise it in short surahs, then add the next.',
  },
];

const card = 'rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]';
const h2 = 'text-lg font-bold';
const p = 'mt-2 text-sm leading-relaxed text-[#6B7280]';
const ol = 'mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-[#6B7280]';
const ul = 'mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[#6B7280]';
const tableWrap = 'mt-3 overflow-x-auto';
const table = 'w-full border-collapse text-sm leading-relaxed';
const th = 'border border-[#E5E7EB] bg-[#F8F8F8] px-3 py-2 text-left font-bold';
const td = 'border border-[#E5E7EB] px-3 py-2 text-[#6B7280]';
const link = 'font-bold text-[#111827] hover:underline';

export default function TajweedGuide() {
  return (
    <TrustShell title="Tajweed">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'tajweed',
              title: TITLE,
              shortTitle: 'Tajweed',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-30',
              dateModified: '2026-11-30',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="Tajweed" />
      <GuideByline published="30 November 2026" updated="30 November 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            Tajweed is the set of rules for reciting the Quran the way it was revealed — giving
            every letter its proper sound, its proper place in the mouth, and its proper length.
            It is what makes recitation sound right, and it protects the meaning: a stretched
            sound or a merged letter can change a word. This guide explains what tajweed is, the
            main rules in plain English, and how to start learning them — honestly, including
            the fact that the AI coach on this site does not check tajweed.
          </p>
        </div>

        <GuideImage
          src="/optimized/og-image.webp"
          alt="I Love Islam — learn tajweed, the rules of Quran recitation, with a teacher."
        />

        <div className={card}>
          <h2 className={h2}>What is tajweed?</h2>
          <p className={p}>
            The word tajweed means to make something good or beautiful. In recitation it means
            giving every letter its due: pronouncing it from its correct place (makhraj),
            giving it its correct qualities (sifaat), and applying the rules that govern how
            letters behave when they meet each other. Tajweed is not about having a beautiful
            voice — a plain voice with correct tajweed is right, and a beautiful voice with
            wrong letters is not. The rules were written down by scholars from the recitation
            passed down from the Prophet (peace be upon him), and they are the same rules taught
            in hifz schools everywhere.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Where letters come from: makharij</h2>
          <p className={p}>
            The first thing to learn is where each letter is formed — the makharij (singular:
            makhraj). Arabic letters come from five places: the throat, the tongue, the lips,
            the nose, and the empty space of the mouth. This is why some letters that look
            similar to a beginner sound different: for example, the deep throat letters are
            formed far back, while the lip letters are formed at the lips. If two letters come
            from the same place, a teacher will show you the small difference — the shape of
            the tongue, or the breath — that separates them. Getting the makharij right is the
            foundation: every other rule assumes you are pronouncing the letters themselves
            correctly.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Noon Saakinah and Tanween: four rules</h2>
          <p className={p}>
            The most-used tajweed rules govern what happens to a Noon with no vowel (Noon
            Saakinah) or a Tanween (the double vowel marks that end a word with an &quot;n&quot;
            sound) when the next word starts with a certain letter. There are four rules:
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Rule</th>
                  <th className={th}>What happens</th>
                  <th className={th}>When</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>Izhar (clear)</td>
                  <td className={td}>The &quot;n&quot; sound is pronounced clearly, as it is</td>
                  <td className={td}>Before a throat letter</td>
                </tr>
                <tr>
                  <td className={td}>Idgham (merging)</td>
                  <td className={td}>The &quot;n&quot; merges into the next letter</td>
                  <td className={td}>Before one of the six merging letters, with or without a nasal sound</td>
                </tr>
                <tr>
                  <td className={td}>Iqlab (changing)</td>
                  <td className={td}>The &quot;n&quot; changes into an &quot;m&quot; sound</td>
                  <td className={td}>Before the letter Baa</td>
                </tr>
                <tr>
                  <td className={td}>Ikhfa (hiding)</td>
                  <td className={td}>The &quot;n&quot; is hidden — a light nasal sound between clear and merged</td>
                  <td className={td}>Before any of the remaining letters</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            You will meet these rules on almost every page of the Quran, which is why they are
            taught first. A good way to practise is to take a short surah you know — for
            example one from{' '}
            <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link> — and mark every Noon
            Saakinah and Tanween in it, then say which rule applies to each one.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Meem Saakinah, Madd, and Qalqalah</h2>
          <p className={p}>
            <strong className="text-[#111827]">Meem Saakinah.</strong> A Meem with no vowel has
            three rules, like the Noon rules: it hides before Baa (Ikhfa Shafawi), merges before
            another Meem (Idgham Shafawi), and is pronounced clearly before all other letters
            (Izhar Shafawi).
          </p>
          <p className={p}>
            <strong className="text-[#111827]">Madd (lengthening).</strong> Some vowels are
            stretched for a set length — usually two, four, or six counts — depending on what
            follows them. The basic rule (Madd Tabee&apos;i) stretches a vowel for two counts.
            Longer stretches apply when the stretched letter is followed by a Hamzah or a
            letter with a sukoon. Counting the length evenly is a skill in itself, and it is
            one of the first things a teacher will correct.
          </p>
          <p className={p}>
            <strong className="text-[#111827]">Qalqalah (echoing).</strong> Five letters — Qaf,
            Ta, Ba, Jeem and Dal — make a small echoing bounce when they carry a sukoon or when
            you stop on them. The echo is light in the middle of a word and stronger when you
            stop at the end of an ayah.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>How to start learning tajweed</h2>
          <ol className={ol}>
            <li><strong className="text-[#111827]">Find a teacher.</strong> Tajweed has to be heard — a teacher listens to you recite and corrects what no book or app can show you. A local class, a mosque teacher, or a qualified online teacher all work.</li>
            <li><strong className="text-[#111827]">Learn one rule at a time.</strong> Start with makharij, then the Noon Saakinah rules, then Meem Saakinah, then Madd and Qalqalah. Do not try to learn them all at once.</li>
            <li><strong className="text-[#111827]">Practise in short surahs.</strong> Apply each new rule in surahs you already know —{' '}
              <Link href="/hifz/al-fatihah" className={link}>Al-Fatihah</Link> and the short surahs
              of Juz Amma are ideal, because you can focus on the rules instead of the words.</li>
            <li><strong className="text-[#111827]">Listen to a reciter.</strong> Listen to the same passage recited by a named reciter while following the words, and hear how the rules sound in practice. This site offers recitation audio on every page.</li>
            <li><strong className="text-[#111827]">Recite to your teacher regularly.</strong> Even a short weekly session keeps your tajweed honest — mistakes you never hear yourself make become habits otherwise.</li>
          </ol>
          <p className={p}>
            While you learn tajweed, you can still use this site for what it is good at: reading
            the Mushaf, listening to recitation, memorizing with the coach, and checking your
            word accuracy. The coach checks whether you said the right words — see the{' '}
            <Link href="/guides/quran-recitation-checker" className={link}>recitation checker guide</Link> —
            and your teacher checks how you said them. Both matter, and neither replaces the other.
          </p>
        </div>

        <GuideTakeaways
          items={[
            'Tajweed means giving every letter its correct sound, place, and length.',
            'Learn makharij first, then the Noon Saakinah rules (Izhar, Idgham, Iqlab, Ikhfa), then Meem Saakinah, Madd, and Qalqalah.',
            'Practise one rule at a time in short surahs you already know.',
            'The coach on this site checks word accuracy only — it does not check tajweed.',
            'Tajweed has to be heard: learn it with a qualified teacher who listens to you recite.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="tajweed" />
      </div>
    </TrustShell>
  );
}
