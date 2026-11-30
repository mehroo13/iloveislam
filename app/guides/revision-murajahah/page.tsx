// app/guides/revision-murajahah/page.tsx — SEO guide page (2026-11-30).
// Original article. The revision system described here is the
// traditional Sabaq-Sabqi-Manzil system used in hifz schools, plus
// spaced repetition in general terms — no invented statistics about
// forgetting rates, no invented hadith or benefits.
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

const TITLE = 'Revision (Murajahah) — How to Keep What You Memorized';
const DESCRIPTION =
  'How to stop forgetting the Quran: the Sabaq, Sabqi and Manzil revision system, spaced repetition, and a daily murajahah routine that keeps your hifz strong.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/revision-murajahah` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/revision-murajahah`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Revision (Murajahah) — How to Keep What You Memorized — I Love Islam',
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
    q: 'What is murajahah?',
    a: 'Murajahah is revision — going back over what you have already memorized so you do not forget it. In hifz, it is as important as learning new verses: new memorization fades quickly without revision, so every day includes time for old portions as well as new ones.',
  },
  {
    q: 'Why do I forget what I memorized?',
    a: 'Forgetting is normal — new memorization fades fast unless you go back to it. That is why revision is a daily habit, not something you do once in a while. The fix is not learning it again from scratch, but revising it regularly: the more often you recite a passage from memory, the longer it stays.',
  },
  {
    q: 'What is the Sabaq-Sabqi-Manzil system?',
    a: 'It is the traditional three-layer revision system. Sabaq is the new lesson you learn today. Sabqi is the recent revision — the last few days of lessons, recited every day until firm. Manzil is the old revision — everything memorized earlier, worked through in a rolling cycle so nothing goes untouched for long.',
  },
  {
    q: 'How much time should I spend revising each day?',
    a: 'About half your session. If you practise for 30 minutes, spend around 15 on revision — recent revision first, then old revision — and the rest on the new lesson. As you memorize more, revision takes a bigger share of the session, and that is correct.',
  },
  {
    q: 'What should I do when I keep forgetting the same ayah?',
    a: 'Go back to the basics for that ayah: listen to it recited, repeat it three times while looking, then three times from memory, then join it to the ayahs before and after it. Recite it to the coach until it comes out clean, and add it to the next few days of recent revision instead of moving on.',
  },
  {
    q: 'Can the app help me revise?',
    a: 'Yes. The app keeps a revision queue and tracks the strength of each surah, so you can see which surahs are solid and which need more work. Test Mode hides the verses and quizzes you from memory, which is the honest check of whether revision is working.',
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

export default function RevisionMurajahahGuide() {
  return (
    <TrustShell title="Revision (Murajahah)">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'revision-murajahah',
              title: TITLE,
              shortTitle: 'Revision (Murajahah)',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-30',
              dateModified: '2026-11-30',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="Revision (Murajahah)" />
      <GuideByline published="30 November 2026" updated="30 November 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            The hardest part of memorizing the Quran is not learning it — it is keeping it.
            Every hafiz knows the same experience: a surah that was perfect last month is
            shaky today. That is normal, and it has a fix: murajahah, revision, done every
            day as a system rather than whenever you remember. This guide explains the
            traditional Sabaq-Sabqi-Manzil revision system, how spaced repetition works, and
            a daily routine that keeps your hifz strong.
          </p>
        </div>

        <GuideImage
          src="/blog/dhikr-guide.jpg"
          alt="Remembrance and revision — going back over what you memorized, every day, keeps it firm."
        />

        <div className={card}>
          <h2 className={h2}>What is murajahah?</h2>
          <p className={p}>
            Murajahah means going back over what you have already memorized — reciting it from
            memory, checking it, and fixing the weak spots. It is different from learning: when
            you learn, you are putting new words in; when you revise, you are proving to
            yourself that the old words are still there, and repairing the ones that are not.
            New memorization fades quickly without revision, so revision is not an extra — it
            is half of hifz. The rule is simple: if you do not revise it, you will lose it, and
            if you revise it regularly, it stays.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Why we forget — and why revision works</h2>
          <p className={p}>
            Forgetting is not a sign that you are bad at memorizing; it is how memory works.
            A passage you learned today is fragile — it feels solid in the session where you
            learned it, then fades over the next days unless you go back to it. Each time you
            recite it from memory, it becomes a little firmer, and the gaps between revisions
            can grow: first the next day, then after a few days, then after a week, then after
            a month. This is spaced repetition — revising just before you would forget, rather
            than revising everything every day. The app&apos;s revision queue and per-surah
            strength tracking follow the same idea: they show you which surahs are solid and
            which ones need to come back sooner.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>The Sabaq-Sabqi-Manzil system</h2>
          <p className={p}>
            The traditional system used in hifz schools has three layers, and every day
            includes all three:
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Layer</th>
                  <th className={th}>What it is</th>
                  <th className={th}>How often</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>Sabaq (new lesson)</td>
                  <td className={td}>The new portion you learn today</td>
                  <td className={td}>Every day</td>
                </tr>
                <tr>
                  <td className={td}>Sabqi (recent revision)</td>
                  <td className={td}>The last few days of lessons, recited from memory until firm</td>
                  <td className={td}>Every day</td>
                </tr>
                <tr>
                  <td className={td}>Manzil (old revision)</td>
                  <td className={td}>Everything memorized earlier, worked through in a rolling cycle</td>
                  <td className={td}>Every day — one part of the cycle</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            The Manzil cycle is the part most people skip, and it is the part that matters most
            once you have memorized a lot. Divide everything you have memorized into portions —
            a juz a day, or a few surahs a day — and work through them in order, so that every
            surah gets revised regularly and none goes untouched for long. If you have memorized
            five juz, a one-juz-a-day Manzil means every juz comes back every five days. If you
            have memorized the whole Quran, one juz a day means you complete the whole Quran
            every month — which is how many huffaz keep their hifz for life.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>A daily revision routine</h2>
          <p className={p}>
            A realistic revision routine fits inside a normal practice session. The order
            matters: new lesson first while your mind is fresh, then recent revision, then old
            revision. Never do the new lesson and skip the revision — that is how hifz is lost.
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Block</th>
                  <th className={th}>What to do</th>
                  <th className={th}>Time</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>Sabaq</td>
                  <td className={td}>Learn today&apos;s new portion; recite it to the coach until clean</td>
                  <td className={td}>15 min</td>
                </tr>
                <tr>
                  <td className={td}>Sabqi</td>
                  <td className={td}>Recite the last few days of lessons from memory</td>
                  <td className={td}>10 min</td>
                </tr>
                <tr>
                  <td className={td}>Manzil</td>
                  <td className={td}>Recite today&apos;s part of the old-revision cycle from memory</td>
                  <td className={td}>10 min</td>
                </tr>
                <tr>
                  <td className={td}>Test</td>
                  <td className={td}>Once a week, test a finished surah in Test Mode instead of one revision block</td>
                  <td className={td}>Weekly</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            Short on time? Halve everything, but keep all three layers. A five-minute Sabqi
            and a five-minute Manzil protect far more than a long Sabaq with no revision at all.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>How to fix a surah you have forgotten</h2>
          <p className={p}>
            It happens to everyone: you open a surah you once knew well and you cannot get past
            the first ayahs. Do not start again from the beginning as if it were new — relearning
            is much faster than learning. Listen to the surah a few times, then recite it with
            the page open, then try it from memory with the coach checking every word. The
            coach will show you exactly which words are gone and which are still there — usually
            far more is still there than you feared. Fix the weak ayahs one at a time with the
            3-3-3 method from the{' '}
            <Link href="/guides/how-to-memorize-the-quran" className={link}>step-by-step memorization guide</Link>,
            then put the surah into your Sabqi for the next few days. A surah that comes back
            once comes back faster the second time.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Using the app to revise</h2>
          <ul className={ul}>
            <li><strong className="text-[#111827]">Revision queue.</strong> The app keeps a queue of what needs revising, so you do not have to remember what to revise — open it and follow it.</li>
            <li><strong className="text-[#111827]">Per-surah strength.</strong> Each surah has a strength score. A surah that drops is a surah to bring back into your Sabqi.</li>
            <li><strong className="text-[#111827]">Mistake log.</strong> The words you keep getting wrong are the words to practise. Recite those ayahs slowly until they come out clean.</li>
            <li><strong className="text-[#111827]">Test Mode.</strong> The honest check: hide the verses and recite from memory. If a surah passes Test Mode, your revision is working.</li>
          </ul>
          <p className={p}>
            Start your revision with the short surahs you already know —{' '}
            <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link> is a good Manzil cycle
            for anyone — then work outwards to longer surahs such as{' '}
            <Link href="/hifz/al-mulk" className={link}>Al-Mulk</Link> and{' '}
            <Link href="/hifz/al-kahf" className={link}>Al-Kahf</Link>.
          </p>
        </div>

        <GuideTakeaways
          items={[
            'Revision is half of hifz: new memorization fades fast without it.',
            'Every day has three layers — Sabaq (new), Sabqi (recent), Manzil (old).',
            'Use spaced repetition: revise a passage the next day, then after a few days, then weekly.',
            'Keep a Manzil cycle so no surah goes untouched for long — one juz a day covers the whole Quran in a month.',
            'Test in Test Mode: it is the honest check of whether revision is working.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="revision-murajahah" />
      </div>
    </TrustShell>
  );
}
