// app/guides/best-hifz-app/page.tsx — SEO guide page (2026-11-30).
// Original article. The comparison is honest: it names the apps that
// appear in public "best hifz app" roundups, says plainly where this
// site wins (free, no sign-up, on-device) and where it does not
// (no tajweed checking), and tells the reader to check each app's own
// listing — prices and features change, so nothing here invents a
// price or a feature for a competitor.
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

const TITLE = 'Best Hifz App — How to Choose a Quran Memorization App';
const DESCRIPTION =
  'How to choose the best hifz app: what to compare — price, sign-up, word-by-word checking, tajweed, and revision — and how the free I Love Islam coach compares.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/best-hifz-app` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/best-hifz-app`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Best Hifz App — How to Choose a Quran Memorization App — I Love Islam',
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
    q: 'What is the best hifz app?',
    a: 'It depends on what you need. If you want a free tool with no sign-up that checks your recitation word by word, this site does that in the browser. If you want tajweed checking or a teacher, look for an app that offers it — and check its price and reviews before you commit.',
  },
  {
    q: 'Is there a completely free hifz app?',
    a: 'Yes — this site is free, with no paid tier and no sign-up: the whole Quran, the AI coach, hifz plans, Test Mode and Voice Search. Some other apps are free to download with a paid tier for their full features, so check what is actually free before you choose.',
  },
  {
    q: 'Do hifz apps check tajweed?',
    a: 'Some do and some do not. This site’s coach checks word accuracy only — it does not judge tajweed. Apps that check tajweed say so in their own descriptions; if tajweed matters to you, that is the first thing to check, and a qualified teacher is still the best judge of it.',
  },
  {
    q: 'Can I memorize the Quran without an app?',
    a: 'Yes. People memorized with a printed Mushaf and a teacher long before apps existed. An app or website helps by giving you audio, plans, and a way to check your mistakes alone — but the method is the same: listen, recite aloud, check, and revise every day.',
  },
  {
    q: 'Do I need an account to use a hifz app?',
    a: 'Not here. Everything on this site works without an account; an account is optional and only backs up your progress to another device. Other apps may need an account — check before you sign up, and check what data they collect.',
  },
  {
    q: 'What should a good hifz app include?',
    a: 'At minimum: the whole Quran, recitation audio, a way to check your recitation, hifz plans that break surahs into daily portions, and a revision system so you do not forget what you learned. Test Mode, a mistake log, and streaks help, but they are not a substitute for daily revision.',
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

export default function BestHifzAppGuide() {
  return (
    <TrustShell title="Best Hifz App">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'best-hifz-app',
              title: TITLE,
              shortTitle: 'Best Hifz App',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-30',
              dateModified: '2026-11-30',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="Best Hifz App" />
      <GuideByline published="30 November 2026" updated="30 November 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            The best hifz app is the one you will actually open every day — and the honest
            answer is that no single app wins for everyone. What matters is what the app
            checks, what it costs, whether it needs an account, and whether it helps you
            revise, not just learn. This guide explains what to compare, how the best-known
            hifz apps differ, and where this site — free, no sign-up, with an on-device AI
            coach — fits.
          </p>
        </div>

        <GuideImage
          src="/optimized/og-image.webp"
          alt="I Love Islam — a free hifz app in the browser, with an AI coach that checks every word."
        />

        <div className={card}>
          <h2 className={h2}>What is a hifz app?</h2>
          <p className={p}>
            A hifz app is an app or website built to help you memorize the Quran. The good
            ones all do the same few things: they show you the Quran text, play recitation
            audio, break surahs into daily portions, and give you some way to check whether
            you recited correctly. The best ones also help you revise — because learning new
            verses without revising old ones is the fastest way to forget them. This site is
            a hifz tool in the browser rather than an installed app: you open it, pick a
            surah, and recite aloud while the AI coach listens and checks every word.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What to compare before you choose</h2>
          <ol className={ol}>
            <li><strong className="text-[#111827]">Price.</strong> Is it really free, or free to download with a paid tier? Check what the paid tier unlocks — on this site there is no paid tier at all.</li>
            <li><strong className="text-[#111827]">Sign-up.</strong> Does it work without an account? Everything here works without one; an account only backs up your progress.</li>
            <li><strong className="text-[#111827]">What it checks.</strong> Does it check word accuracy, tajweed, or nothing at all? This site&apos;s coach checks word accuracy only — it does not judge tajweed.</li>
            <li><strong className="text-[#111827]">Revision.</strong> Does it have a revision queue, per-surah strength, or a spaced-repetition system? Learning without revision fades.</li>
            <li><strong className="text-[#111827]">The whole Quran.</strong> Does it include all 114 surahs and 30 juz, or only part of it? This site has all 6,236 ayahs.</li>
            <li><strong className="text-[#111827]">Privacy.</strong> Is your voice uploaded, or processed on your device? Your recitation audio here never leaves your device.</li>
          </ol>
        </div>

        <div className={card}>
          <h2 className={h2}>How the well-known hifz apps compare</h2>
          <p className={p}>
            The apps below are the ones that appear again and again in public &quot;best hifz
            app&quot; roundups. Apps change their prices and features, so check each one&apos;s
            own listing before you choose — this table was written in November 2026 and
            describes what each app is known for, not a price list.
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>App</th>
                  <th className={th}>What it is known for</th>
                  <th className={th}>Price</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>I Love Islam (this site)</td>
                  <td className={td}>Browser tool; on-device AI coach checks word accuracy; plans, Test Mode, revision queue, Mushaf</td>
                  <td className={td}>Free — no paid tier, no sign-up</td>
                </tr>
                <tr>
                  <td className={td}>Tarteel</td>
                  <td className={td}>Full-featured app with an AI recitation coach; memorization and mistake tracking</td>
                  <td className={td}>Free tier plus a Premium tier — check its listing for current prices</td>
                </tr>
                <tr>
                  <td className={td}>Quran Companion</td>
                  <td className={td}>Memorization with quizzes, challenges and community features</td>
                  <td className={td}>Check its listing — pricing has changed over time</td>
                </tr>
                <tr>
                  <td className={td}>Ayah / Al Muhaffiz</td>
                  <td className={td}>Memorization-focused apps with repetition and revision tools</td>
                  <td className={td}>Check their listings for current pricing</td>
                </tr>
                <tr>
                  <td className={td}>Tilawa / Tahfeez AI</td>
                  <td className={td}>Recitation checking that includes tajweed feedback</td>
                  <td className={td}>Check their listings for current pricing</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            The honest difference: this site is the only one of these that is a free website
            with no account and no paid tier — and it is also the one that is most limited, because
            it checks words only and does not check tajweed. If tajweed feedback matters to you,
            an app that checks it, or a teacher, is the better choice — see the{' '}
            <Link href="/guides/tajweed" className={link}>tajweed guide</Link>.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What this site does differently</h2>
          <ul className={ul}>
            <li><strong className="text-[#111827]">Nothing to install.</strong> It is a website — open it in any browser, on any device, with nothing to download or update.</li>
            <li><strong className="text-[#111827]">No sign-up, no payment.</strong> The whole Quran, the coach, the plans and Test Mode are free, with no free-trial limit.</li>
            <li><strong className="text-[#111827]">On-device checking.</strong> Your recitation audio is processed on your device and never uploaded.</li>
            <li><strong className="text-[#111827]">The whole Quran.</strong> All 114 surahs, all 30 juz, all 6,236 ayahs — plus the Mushaf page by page, translations, tafsir and word-by-word meanings.</li>
            <li><strong className="text-[#111827]">Revision built in.</strong> A revision queue, per-surah strength, and a mistake log, so you can see what needs work.</li>
          </ul>
          <p className={p}>
            And what it does not do: it does not check tajweed, it does not teach the Arabic
            alphabet from zero, and it is not a teacher. Those need a person — which is why
            the guides here keep saying so.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>How to decide in ten minutes</h2>
          <p className={p}>
            Pick the two apps that look closest to what you need and try each for one short
            session: open it, pick{' '}
            <Link href="/hifz/al-fatihah" className={link}>Al-Fatihah</Link> or a short surah from{' '}
            <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link>, recite it aloud, and see
            what feedback you get. Ask three questions: did it tell you clearly which words were
            wrong, does it show you what to revise tomorrow, and does it ask you to pay or sign
            up before you can do anything useful? The app that answers all three well is the one
            to keep. Whichever you choose, the method is the same — it is explained step by step
            in the <Link href="/guides/how-to-memorize-the-quran" className={link}>how to memorize the Quran guide</Link>.
          </p>
        </div>

        <GuideTakeaways
          items={[
            'Compare price, sign-up, what the app checks, revision tools, and privacy — not just the download count.',
            'This site is free with no paid tier and no sign-up, and its coach checks word accuracy on-device.',
            'It does not check tajweed — if that matters to you, choose an app that does, or learn with a teacher.',
            'Try two apps for one short session each, then keep the one whose feedback and revision plan are clearest.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="best-hifz-app" />
      </div>
    </TrustShell>
  );
}
