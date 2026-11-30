// app/guides/memorize-quran-online-free/page.tsx — SEO guide page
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

const TITLE = 'Memorize Quran Online Free — No App, No Sign-Up';
const DESCRIPTION =
  'Memorize the Quran online for free in your browser — nothing to install, no sign-up, no payment. Recite aloud and get instant word-by-word feedback from the AI coach.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/memorize-quran-online-free` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/memorize-quran-online-free`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Memorize Quran Online Free — No App, No Sign-Up — I Love Islam',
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
    q: 'Is it really free to memorize the Quran online here?',
    a: 'Yes. Everything on this site is free: the whole Quran, the AI coach, the hifz plans, Test Mode and Voice Search. There is no paid tier, no paywall and no free-trial limit.',
  },
  {
    q: 'Do I need to download an app?',
    a: 'No. This is a website that works in your browser, on a phone, tablet or computer. There is nothing to install and nothing to update — just open the site and start.',
  },
  {
    q: 'Do I need an account or sign-up?',
    a: 'No. Everything works without an account. An account is optional, and it only backs up your progress so you can continue on another device.',
  },
  {
    q: 'Can I memorize the Quran on my phone?',
    a: 'Yes. The site works on phones, tablets and computers. You need a microphone so the coach can hear you recite — every phone and most laptops have one built in.',
  },
  {
    q: 'Does it work for beginners?',
    a: 'Yes. Beginners usually start with Al-Fatihah and the short surahs in Juz Amma, then move to longer surahs. The 7-day and 30-day hifz plans break each surah into small daily portions, so you always know what to learn next.',
  },
  {
    q: 'Is my recitation audio uploaded anywhere?',
    a: 'No. Your recitation audio is processed on your device and never uploaded. Your progress — streaks, memorized ayahs and mistakes — is stored only in your own browser, and you can export or delete it at any time.',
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

export default function MemorizeQuranOnlineFreeGuide() {
  return (
    <TrustShell title="Memorize Quran Online Free">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'memorize-quran-online-free',
              title: TITLE,
              shortTitle: 'Memorize Quran Online Free',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-28',
              dateModified: '2026-11-30',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="Memorize Quran Online Free" />
      <GuideByline published="28 November 2026" updated="30 November 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            You can memorize the Quran online, for free, without installing an app and without
            signing up. This site is a web tool: you open it in your browser, pick a surah, and
            recite aloud while the AI coach listens and checks every word. The whole Quran is
            here — all 114 surahs, all 30 juz, all 6,236 ayahs — with hifz plans, Test Mode and
            a revision queue to keep what you learn.
          </p>
        </div>

        <GuideImage
          src="/blog/night-recitation-tool.jpg"
          alt="Reciting the Quran at night — a quiet daily session is the heart of memorizing online."
        />

        <div className={card}>
          <h2 className={h2}>What is memorizing the Quran online?</h2>
          <p className={p}>
            Memorizing the Quran online means learning it with a website or app instead of only
            a printed Mushaf: the text, the audio, the plans and the checking are all in your
            browser. On this site that means the Mushaf to read, recitation to listen to,{' '}
            <Link href="/hifz/plans" className={link}>hifz plans</Link> that break each surah
            into daily portions, and an AI coach that listens while you recite aloud and checks
            every word. The alternative used to be memorizing alone with a book and no way to
            know whether you said a verse correctly — the online coach closes that gap. What it
            does not replace is a teacher: for{' '}
            <Link href="/guides/tajweed" className={link}>tajweed</Link>, the rules of recitation,
            a qualified teacher is still needed.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Why memorize in the browser?</h2>
          <p className={p}>
            An app you have to install is one more barrier between you and your daily practice.
            A web tool works on any device you already own — your phone in the morning, your
            laptop in the evening — with nothing to download and nothing to update. Your
            progress is stored in your browser, and an optional account backs it up so you can
            continue on another device. There is no payment step anywhere: everything is free,
            and it stays free.
          </p>
          <p className={p}>
            The other ways to memorize each have a place, and it helps to know what you are
            choosing between:
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Way to memorize</th>
                  <th className={th}>What it gives you</th>
                  <th className={th}>What it does not give you</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>This site (browser)</td>
                  <td className={td}>Whole Quran, AI coach with word-by-word feedback, plans, Test Mode — free, no sign-up</td>
                  <td className={td}>Tajweed checking; a teacher&apos;s ear</td>
                </tr>
                <tr>
                  <td className={td}>A hifz app</td>
                  <td className={td}>Works offline, often with reminders and streaks</td>
                  <td className={td}>Often has a paid tier; needs installing and updating</td>
                </tr>
                <tr>
                  <td className={td}>A printed Mushaf alone</td>
                  <td className={td}>No screen, no distractions, one familiar page layout</td>
                  <td className={td}>No audio, no checking, no plan — mistakes go unnoticed</td>
                </tr>
                <tr>
                  <td className={td}>A teacher or class</td>
                  <td className={td}>Corrects tajweed and recitation, keeps you accountable</td>
                  <td className={td}>Fixed times and place; not always available daily</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            Most people do best with a mix: the browser tool for daily practice and checking,
            and a teacher — even once a week — for tajweed and for reciting what you memorized
            to a real listener. If you are comparing apps, the{' '}
            <Link href="/guides/best-hifz-app" className={link}>best hifz app guide</Link>{' '}
            explains what to look for before you choose.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>How the online coach helps</h2>
          <p className={p}>
            The hardest part of memorizing alone is knowing whether you actually said the verse
            correctly. Reading silently cannot tell you that. The coach solves it: you recite
            aloud into your microphone, and it checks your recitation word by word, showing you
            straight away which words were right and which were skipped or wrong. You repeat
            the passage until it comes out clean. The coach checks word accuracy only — whether
            you said the right words in the right order. It does not check tajweed, and it is
            not a replacement for a qualified teacher. The full explanation is in the{' '}
            <Link href="/guides/quran-recitation-checker" className={link}>recitation checker guide</Link>.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What you need to start</h2>
          <ol className={ol}>
            <li>A device with a microphone — a phone, tablet or laptop.</li>
            <li>A quiet place, so the coach can hear you clearly.</li>
            <li>A few minutes a day. A short daily session beats a long session once a week.</li>
          </ol>
          <p className={p}>
            That is all. There is no account to create and nothing to pay before you begin.
            Beginners usually start with{' '}
            <Link href="/hifz/al-fatihah" className={link}>Al-Fatihah</Link> and the short surahs
            in <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link> — short surahs let
            you finish something quickly and build the habit before moving to longer ones.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What does a good daily routine look like?</h2>
          <p className={p}>
            Pick a plan — the 7-day and 30-day hifz plans break each surah into daily portions.
            Each day, listen to the new portion first, then recite it aloud to the coach until
            it is clean, then recite it together with what you learned yesterday. Finish by
            revising an older surah from your revision queue. Test Mode hides the verses and
            quizzes you, so you can check honestly whether a surah is really memorized. Keep
            the routine small enough to do every day: consistency is what turns new ayahs into
            lasting memorization.
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Day</th>
                  <th className={th}>New portion</th>
                  <th className={th}>Revision</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>Monday – Friday</td>
                  <td className={td}>One small daily portion from your plan</td>
                  <td className={td}>Yesterday&apos;s portion + one older surah</td>
                </tr>
                <tr>
                  <td className={td}>Saturday</td>
                  <td className={td}>No new portion — recite the whole week&apos;s portions together</td>
                  <td className={td}>The week&apos;s surahs, from memory</td>
                </tr>
                <tr>
                  <td className={td}>Sunday</td>
                  <td className={td}>Test a finished surah in Test Mode</td>
                  <td className={td}>Oldest surahs in your revision queue</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            If you miss a day, do not try to catch up by doubling the next day — just do
            today&apos;s portion and keep going. The{' '}
            <Link href="/guides/how-to-memorize-the-quran" className={link}>step-by-step memorization guide</Link>{' '}
            explains the method behind this routine, including the 3-3-3 method and the
            Sabaq-Sabqi-Manzil revision system.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Your privacy</h2>
          <p className={p}>
            Your recitation audio is processed on your device and never uploaded. No personal
            data is collected, and everything works without an account. If you do create an
            optional account, it only backs up your progress to your other devices.
          </p>
        </div>

        <GuideTakeaways
          items={[
            'Everything is free and works in the browser — nothing to install, no sign-up, no payment.',
            'Recite aloud to the coach: it checks every word and shows mistakes straight away.',
            'Follow a small daily routine — new portion, recent revision, old revision — and test weekly.',
            'Start with Al-Fatihah and Juz Amma; use the 7-day and 30-day plans for daily portions.',
            'The coach checks word accuracy only — for tajweed, learn with a qualified teacher.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="memorize-quran-online-free" />
      </div>
    </TrustShell>
  );
}
