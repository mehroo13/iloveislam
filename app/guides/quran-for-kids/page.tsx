// app/guides/quran-for-kids/page.tsx — SEO guide page (2026-11-30).
// Original article. Age guidance is general and practical — no
// invented statistics, no claims about what children "should" achieve
// by a given age. No account or payment is needed to use any of the
// tools mentioned here.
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

const TITLE = 'Quran for Kids — How Children Can Learn & Memorize the Quran';
const DESCRIPTION =
  'How children can start learning and memorizing the Quran: short surahs, small daily steps, listening and reciting together, and a routine that sticks. Free, no sign-up.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/quran-for-kids` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/quran-for-kids`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Quran for Kids — How Children Can Learn & Memorize the Quran — I Love Islam',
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
    q: 'At what age can a child start learning the Quran?',
    a: 'Children can start listening to the Quran from a very young age, and most begin learning the Arabic letters around age four or five, when they start school. There is no fixed age — start when the child is ready to sit and focus for a few minutes, and keep the sessions short.',
  },
  {
    q: 'What is the best surah for a child to memorize first?',
    a: 'Al-Fatihah first — every Muslim child needs it for prayer — then the short surahs at the end of the Quran, in Juz Amma. Surahs like Al-Ikhlas, Al-Falaq and An-Nas are short, familiar, and quick to finish, which keeps a child motivated.',
  },
  {
    q: 'How can I help my child memorize the Quran at home?',
    a: 'Keep it short and daily: listen to the surah together, recite it together a few times, and let the child recite it back. Praise the effort, not just the result, and revise yesterday’s surah before starting a new one. A few minutes every day works far better than a long session once a week.',
  },
  {
    q: 'Is this site safe for children to use?',
    a: 'Yes. There is nothing to install and no sign-up, no ads are shown, and no personal data is collected. Recitation audio is processed on the child’s device and never uploaded. A parent should still sit with a young child — the coach listens, but it is not a teacher.',
  },
  {
    q: 'Does my child need a teacher, or is the website enough?',
    a: 'A teacher is still the best guide, especially for learning the letters and for tajweed — the rules of recitation. This site is a practice helper: it plays recitation audio, shows the words, and checks recitation word by word. Use it alongside a teacher or a class, not instead of one.',
  },
  {
    q: 'How much should a child practise each day?',
    a: 'A few minutes a day is enough to start — five to ten minutes for a young child, longer as they grow and if they enjoy it. Stop while it is still fun, not after the child is tired or frustrated. A short happy session today is worth more than a long unhappy one.',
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

export default function QuranForKidsGuide() {
  return (
    <TrustShell title="Quran for Kids">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'quran-for-kids',
              title: TITLE,
              shortTitle: 'Quran for Kids',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-30',
              dateModified: '2026-11-30',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="Quran for Kids" />
      <GuideByline published="30 November 2026" updated="30 November 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            Children learn the Quran the same way adults do — a little at a time, out loud,
            every day — but they need it shorter, more playful, and with a parent beside them.
            This guide explains how children can start learning and memorizing the Quran: which
            surahs to begin with, how long a session should be, how to use listening and the
            AI coach together, and how parents can keep the habit going without turning it
            into a chore. Everything here is free, with no sign-up.
          </p>
        </div>

        <GuideImage
          src="/blog/teaching-children-islam.jpg"
          alt="Teaching children Islam — short daily sessions, listening together, and lots of praise."
        />

        <div className={card}>
          <h2 className={h2}>What is the best way for a child to learn the Quran?</h2>
          <p className={p}>
            The best way is the one the child enjoys enough to come back to tomorrow: short,
            daily, and together with a parent. A child who listens to a surah, recites it with
            a parent, and hears praise for trying will learn far more than a child who is made
            to sit through a long session alone. Start with listening — children absorb the
            sounds of the Quran long before they can read the words — then add reading the
            letters, then memorizing short surahs. Keep every step small: one surah, or even
            one ayah, at a time.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Stages: from listening to memorizing</h2>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Stage</th>
                  <th className={th}>What the child does</th>
                  <th className={th}>How a parent helps</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>Listening</td>
                  <td className={td}>Hears the Quran recited, learns the sounds</td>
                  <td className={td}>Play recitation at home and in the car</td>
                </tr>
                <tr>
                  <td className={td}>Letters</td>
                  <td className={td}>Learns the Arabic letters and their sounds</td>
                  <td className={td}>A teacher or class; practise letters together</td>
                </tr>
                <tr>
                  <td className={td}>Reading</td>
                  <td className={td}>Sounds out short words, then short verses</td>
                  <td className={td}>Read together daily; listen to the same passage here</td>
                </tr>
                <tr>
                  <td className={td}>Memorizing</td>
                  <td className={td}>Memorizes short surahs from Juz Amma</td>
                  <td className={td}>Recite together; use the coach to check; revise daily</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            Children move through these stages at their own pace — some read early, some
            memorize early, and that is fine. Do not compare a child with a sibling or a
            classmate; compare them with where they were last month.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Which surahs should a child start with?</h2>
          <p className={p}>
            Start with{' '}
            <Link href="/hifz/al-fatihah" className={link}>Al-Fatihah</Link> — every Muslim child
            needs it for prayer. Then move to the short surahs at the end of the Quran, in{' '}
            <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link>: Al-Ikhlas, Al-Falaq and{' '}
            <Link href="/hifz/an-nas" className={link}>An-Nas</Link> are short, familiar, and quick
            to finish, which gives a child the feeling of completing something. After those,
            work backwards through Juz Amma a few surahs at a time. A child who finishes a whole
            surah — even a three-ayah one — has something real to be proud of, and that pride
            is what keeps them going.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>A daily routine that works for children</h2>
          <ol className={ol}>
            <li><strong className="text-[#111827]">Listen together (2 minutes).</strong> Play the surah recited while the child follows the words on the page.</li>
            <li><strong className="text-[#111827]">Recite together (3 minutes).</strong> Say it together, a few ayahs at a time, then let the child try alone.</li>
            <li><strong className="text-[#111827]">Check with the coach (2 minutes).</strong> Let the child recite aloud to the coach, which checks every word and shows mistakes kindly — no score, just which words to fix.</li>
            <li><strong className="text-[#111827]">Revise yesterday (2 minutes).</strong> Recite yesterday&apos;s surah before starting anything new. Revision is what makes it stick — see the{' '}
              <Link href="/guides/revision-murajahah" className={link}>revision guide</Link>.</li>
          </ol>
          <p className={p}>
            That is under ten minutes. Do it at the same time every day — after Fajr, after
            school, or before bed — so it becomes part of the day rather than a negotiation.
            Stop while it is still fun: a session that ends with a smile gets repeated tomorrow.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Tips for parents</h2>
          <ul className={ul}>
            <li>Praise the effort, not just the result — &quot;you practised every day this week&quot; matters more than &quot;you finished the surah&quot;.</li>
            <li>Never use the Quran as a punishment, and never compare your child with another child.</li>
            <li>Let the child hear you recite too — children copy what they see, and a parent who practises is the best example.</li>
            <li>Use the translation: a child who knows what a surah means remembers it more easily. Read the meaning together before memorizing.</li>
            <li>Keep a simple streak: a calendar with a tick for every day practised. Children love seeing the row of ticks grow.</li>
            <li>If the child is stuck on a surah for a long time, go back to an easier one for a few days, then return. Confidence comes first.</li>
          </ul>
          <p className={p}>
            For the full method behind the routine — the 3-3-3 method and the Sabaq-Sabqi-Manzil
            revision system — see the{' '}
            <Link href="/guides/how-to-memorize-the-quran" className={link}>step-by-step memorization guide</Link>.
            And for tajweed, a teacher is still needed: the coach checks word accuracy only, as
            explained in the{' '}
            <Link href="/guides/tajweed" className={link}>tajweed guide</Link>.
          </p>
        </div>

        <GuideTakeaways
          items={[
            'Keep it short and daily — under ten minutes, at the same time every day.',
            'Start with Al-Fatihah, then the short surahs of Juz Amma.',
            'Listen together, recite together, then let the child check with the coach.',
            'Revise yesterday before learning anything new.',
            'Praise effort, never compare children, and stop while it is still fun.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="quran-for-kids" />
      </div>
    </TrustShell>
  );
}
