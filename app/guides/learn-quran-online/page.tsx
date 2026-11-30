// app/guides/learn-quran-online/page.tsx — SEO guide page
// (2026-11-28; deepened 2026-11-30). Original article, written from the
// app's real features. No copied text, no invented hadith or benefits,
// no tajweed claims: the coach checks word accuracy only.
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

const TITLE = 'Learn Quran Online Free — Read, Listen & Recite';
const DESCRIPTION =
  'Learn the Quran online for free: read the Madani Mushaf page by page, listen to recitation, and practise aloud with instant word-by-word feedback. No sign-up needed.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/learn-quran-online` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/learn-quran-online`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Learn Quran Online Free — Read, Listen & Recite — I Love Islam',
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
    q: 'Can I learn the Quran online as a complete beginner?',
    a: 'Yes. A good place to start is Al-Fatihah and the short surahs at the end of the Quran (Juz Amma). You can read them in the Mushaf, listen to them recited, and practise them aloud with the coach — all on this site, for free.',
  },
  {
    q: 'Is it free to learn the Quran online here?',
    a: 'Yes. Everything is free: the whole Quran, the Mushaf reader, recitation audio, translations, tafsir, the AI coach and the hifz plans. There is no paid tier, no paywall and no sign-up needed.',
  },
  {
    q: 'Can I listen to the Quran online here?',
    a: 'Yes. You can listen to recitation by named reciters, including Mishary Alafasy, while following the words on the page. Listening is a good way to learn how the verses sound before you try to recite them yourself.',
  },
  {
    q: 'Are translations available?',
    a: 'Yes. The site offers translations in many languages, along with tafsir and word-by-word breakdowns that show the meaning of each word. Reading the translation beside the Arabic helps you understand what you are learning.',
  },
  {
    q: 'Do I need to know Arabic first?',
    a: 'No. You can start by reading the translation and listening to the recitation, and learn the Arabic words a few at a time. The word-by-word view shows each Arabic word with its meaning, and the coach listens to your Arabic recitation and checks it word by word.',
  },
  {
    q: 'How much time do I need each day?',
    a: 'Even a short daily session helps. A few minutes of reading, listening or reciting every day builds more than an occasional long session. Pick a small daily goal you can keep — for example, one short surah or a few ayahs — and keep it up.',
  },
];

const card = 'rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]';
const h2 = 'text-lg font-bold';
const p = 'mt-2 text-sm leading-relaxed text-[#6B7280]';
const ol = 'mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-[#6B7280]';
const tableWrap = 'mt-3 overflow-x-auto';
const table = 'w-full border-collapse text-sm leading-relaxed';
const th = 'border border-[#E5E7EB] bg-[#F8F8F8] px-3 py-2 text-left font-bold';
const td = 'border border-[#E5E7EB] px-3 py-2 text-[#6B7280]';
const link = 'font-bold text-[#111827] hover:underline';

export default function LearnQuranOnlineGuide() {
  return (
    <TrustShell title="Learn Quran Online">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'learn-quran-online',
              title: TITLE,
              shortTitle: 'Learn Quran Online',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-28',
              dateModified: '2026-11-30',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="Learn Quran Online" />
      <GuideByline published="28 November 2026" updated="30 November 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            Learning the Quran online means you can read, listen, understand and practise —
            all in your browser, for free, with no sign-up. This site brings the whole Quran
            together in one place: the Mushaf to read, recitation to listen to, translations
            and tafsir to understand, and an AI coach that listens while you recite aloud and
            checks every word. This guide explains how to use each part, whether you are
            starting from the beginning or working on memorization.
          </p>
        </div>

        <GuideImage
          src="/blog/quran-beginners-guide.jpg"
          alt="A beginner's guide to the Quran — read, listen, understand, and practise aloud."
        />

        <div className={card}>
          <h2 className={h2}>What does it mean to learn the Quran online?</h2>
          <p className={p}>
            Learning the Quran online means using a website or app as your learning place
            instead of only a printed book and a classroom. The four parts of learning are the
            same wherever you learn: reading the Arabic words, hearing how they sound,
            understanding what they mean, and practising them aloud until they are firm. This
            site covers all four — the Mushaf for reading, recitation audio for listening,
            translations and tafsir for understanding, and the AI coach for practising aloud.
            What an online tool cannot do on its own is teach you the Arabic alphabet from
            zero or correct your{' '}
            <Link href="/guides/tajweed" className={link}>tajweed</Link> — for those, a teacher
            or a beginner&apos;s reading course is still the right start, and this site is the
            place to practise what you learn there.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Starting from the alphabet</h2>
          <p className={p}>
            If you cannot read Arabic yet, the path is straightforward, and it is worth doing
            in order. First learn the Arabic letters and their sounds, then learn to join them
            into words, then read short words and verses slowly. A teacher, a local class, or
            a beginner&apos;s reading course is the best way to learn the letters — this site
            does not teach the alphabet, and it says so plainly. Once you can sound out words,
            even slowly, this site takes over: read the words in the Mushaf, listen to the same
            passage recited, and use the coach to check your reading aloud, word by word.
            Children learning the alphabet follow the same path — see the{' '}
            <Link href="/guides/quran-for-kids" className={link}>Quran for kids guide</Link>.
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Stage</th>
                  <th className={th}>What you do</th>
                  <th className={th}>Where</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>1. Letters</td>
                  <td className={td}>Learn the Arabic letters, their sounds and joining</td>
                  <td className={td}>A teacher or beginner&apos;s course</td>
                </tr>
                <tr>
                  <td className={td}>2. Words</td>
                  <td className={td}>Sound out short words, then short verses</td>
                  <td className={td}>Teacher + Mushaf here</td>
                </tr>
                <tr>
                  <td className={td}>3. Reading</td>
                  <td className={td}>Read short surahs fluently, a little every day</td>
                  <td className={td}>Mushaf reader here</td>
                </tr>
                <tr>
                  <td className={td}>4. Understanding</td>
                  <td className={td}>Read the translation and word-by-word meanings</td>
                  <td className={td}>Translation + tafsir here</td>
                </tr>
                <tr>
                  <td className={td}>5. Memorization</td>
                  <td className={td}>Memorize with the coach and revise daily</td>
                  <td className={td}>Coach + plans here</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className={card}>
          <h2 className={h2}>1. Read — the Mushaf, page by page</h2>
          <p className={p}>
            Start by reading. Mushaf mode shows the Quran page by page, all 604 pages, exactly
            like the printed Madani Mushaf, from{' '}
            <Link href="/hifz/al-fatihah" className={link}>Al-Fatihah</Link> to{' '}
            <Link href="/hifz/an-nas" className={link}>An-Nas</Link>. You can read in the
            Madani or Indo-Pak script, whichever you are used to. Reading a little every day —
            even one page — is the foundation everything else builds on. If you are new to
            reading, start at the end: the short surahs of{' '}
            <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link> are short, familiar, and
            quick to finish.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>2. Listen — hear how it sounds</h2>
          <p className={p}>
            Listening helps you learn how the verses sound before you try to say them yourself.
            You can listen to recitation by named reciters, including Mishary Alafasy, while
            following the words on the page. Listen to a passage a few times first, then try to
            recite along with it, and then try it on your own.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>3. Understand — translation, tafsir, word by word</h2>
          <p className={p}>
            Understanding what you read makes learning far easier. The site offers translations
            in many languages, tafsir for explanation, and a word-by-word view that shows the
            meaning of each Arabic word. If you are memorizing, knowing the meaning of a verse
            helps you remember it — and helps you connect one verse to the next. Try it on a
            surah you already know, such as{' '}
            <Link href="/hifz/al-mulk" className={link}>Al-Mulk</Link>: read the translation
            beside the Arabic first, then read the Arabic with the meaning in mind.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>4. Practise aloud — with the coach</h2>
          <p className={p}>
            Reading silently is not the same as reciting. Open the coach, pick a passage, and
            recite aloud. The coach listens and checks every word as you say it, showing you
            straight away which words were right and which were skipped or wrong. Your
            recitation audio is processed on your device and never uploaded. The coach checks
            word accuracy only — it does not judge tajweed, and it is not a replacement for a
            qualified teacher. When a passage comes out clean, test yourself in Test Mode,
            which hides the verses and quizzes you from memory. How the checker works is
            explained in the{' '}
            <Link href="/guides/quran-recitation-checker" className={link}>recitation checker guide</Link>.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>A beginner’s first week</h2>
          <ol className={ol}>
            <li>Day 1–2: Read and listen to Al-Fatihah. Practise it aloud with the coach until it comes out clean.</li>
            <li>Day 3–4: Move to a short surah from Juz Amma. Listen first, then recite it aloud.</li>
            <li>Day 5–6: Learn a second short surah, and revise the first one every day.</li>
            <li>Day 7: Test yourself in Test Mode, and pick your next surah.</li>
          </ol>
          <p className={p}>
            After the first week, keep the same pattern: a small new portion, daily revision of
            what you already learned, and a regular test. The{' '}
            <Link href="/hifz/plans" className={link}>7-day and 30-day hifz plans</Link> turn
            that pattern into a daily schedule for any surah, and the{' '}
            <Link href="/guides/how-to-memorize-the-quran" className={link}>step-by-step memorization guide</Link>{' '}
            explains the method in full.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What is the difference between learning and memorizing the Quran?</h2>
          <p className={p}>
            Learning to read and understand the Quran and memorizing it are related, but they
            are not the same goal, and they need different routines. If your goal is reading
            fluently, spend most of your time reading and listening. If your goal is
            memorization, spend most of your time reciting aloud to the coach and revising. You
            can do both — just be clear which one you are working on each day, so your practice
            matches your goal.
          </p>
        </div>

        <GuideTakeaways
          items={[
            'Learning the Quran has four parts: reading, listening, understanding, and practising aloud.',
            'Learn the alphabet with a teacher first — then use this site to read, listen, and practise.',
            'Start with Al-Fatihah and Juz Amma, a little every day, and revise what you already learned.',
            'Read the translation beside the Arabic — understanding helps you remember.',
            'Recite aloud to the coach and test yourself in Test Mode; silent reading alone is not enough.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="learn-quran-online" />
      </div>
    </TrustShell>
  );
}
