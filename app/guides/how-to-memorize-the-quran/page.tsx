// app/guides/how-to-memorize-the-quran/page.tsx — SEO guide page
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

const TITLE = 'How to Memorize the Quran — Step by Step';
const DESCRIPTION =
  'Learn how to memorize the Quran step by step: choose a starting point, listen first, recite aloud to the AI coach, and revise every day. Free, no sign-up — all 114 surahs and 30 juz.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/how-to-memorize-the-quran` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/how-to-memorize-the-quran`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'How to Memorize the Quran — Step by Step — I Love Islam',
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
    q: 'How long does it take to memorize the Quran?',
    a: 'There is no fixed time — it depends on how much you memorize each day and how regularly you revise. A small daily portion, revised every day, works better than long sessions done once in a while. The 7-day and 30-day hifz plans on this site break surahs into daily portions so you can see steady progress.',
  },
  {
    q: 'Do I need a teacher to memorize the Quran?',
    a: 'A teacher is still the best guide for learning the Quran properly, especially for tajweed — the rules of recitation. This site’s AI coach is a practice helper: it listens while you recite and checks which words you said correctly, word by word. It does not check tajweed and it is not a replacement for a qualified teacher.',
  },
  {
    q: 'Can I memorize the Quran online for free?',
    a: 'Yes. The whole Quran — all 114 surahs, all 30 juz, all 6,236 ayahs — is here for free, with the AI coach, hifz plans and Test Mode. There is nothing to pay for and no sign-up is needed.',
  },
  {
    q: 'What is the best surah to start memorizing?',
    a: 'Start with something short. Most people begin with Al-Fatihah and then the short surahs at the end of the Quran (Juz Amma). Short surahs let you finish something quickly, practise the method, and build confidence before moving to longer surahs.',
  },
  {
    q: 'How do I stop forgetting what I memorized?',
    a: 'Revise every day. New memorization fades quickly without revision, so set aside time each day to recite what you already learned — not just the new portion. The app’s revision queue and per-surah strength tracking help you see which surahs need more revision.',
  },
  {
    q: 'Does the coach check tajweed?',
    a: 'No. The coach checks word accuracy only: whether you recited the right words, in the right order, without skipping any. It does not judge tajweed, the beauty of your voice, or your understanding of the meaning. For tajweed, a qualified teacher is still needed.',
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

export default function HowToMemorizeQuranGuide() {
  return (
    <TrustShell title="How to Memorize the Quran">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'how-to-memorize-the-quran',
              title: TITLE,
              shortTitle: 'How to Memorize the Quran',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-28',
              dateModified: '2026-11-30',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="How to Memorize the Quran" />
      <GuideByline published="28 November 2026" updated="30 November 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            Memorizing the Quran — hifz — is a long journey, but the method itself is simple:
            listen, recite aloud, check your mistakes, and revise. You do not need a special
            talent to start, and you do not need to memorize a lot at once. What matters is a
            small daily portion, done every day, with your mistakes checked as you go. This
            guide walks through the method step by step, using the free AI coach on this site.
          </p>
        </div>

        <GuideImage
          src="/blog/quran-beginners-guide.jpg"
          alt="A beginner's guide to the Quran — start small, listen first, and recite aloud every day."
        />

        <div className={card}>
          <h2 className={h2}>What is hifz?</h2>
          <p className={p}>
            Hifz means memorizing the Quran so you can recite it from memory, without looking
            at the page. A person who has memorized the whole Quran is called a hafiz (or
            hafiza). Hifz is not about reading fast or reading once — it is about learning a
            passage so well that you can recite it accurately, in order, days and weeks later.
            That is why the method below spends as much time on revision as on learning new
            verses: learning without revision fades, and revision is what turns a new passage
            into lasting memorization.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Step 1 — Start small, and start where you are</h2>
          <p className={p}>
            Pick a starting point you can finish. Most people begin with{' '}
            <Link href="/hifz/al-fatihah" className={link}>Al-Fatihah</Link> and then
            the short surahs at the end of the Quran, in{' '}
            <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link>. A short surah lets you
            complete something in one sitting, which keeps you going. Do not start with a long
            surah just because it is famous — you can come back to it once the habit is built.
            If you already know some surahs, start with the ones you half-know: finishing them
            properly gives you a quick win and a solid base to build on.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Step 2 — Listen before you recite</h2>
          <p className={p}>
            Before you try to memorize a passage, listen to it a few times. Listening helps
            you hear the words correctly and fixes the flow of the ayahs in your mind. On this
            site you can listen to recitation by named reciters while following the words on
            the page, in the Madani or Indo-Pak script, with a translation beside it if you
            want to understand what you are memorizing. Listen first, then recite along with
            the audio, and only then try it on your own — that order saves you from memorizing
            a misreading.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Step 3 — Learn a little at a time</h2>
          <p className={p}>
            Take only a few ayahs at a time — one small portion, not a whole page. Read the
            portion, then try to recite it from memory, then look again. Repeat until you can
            say it without looking. The{' '}
            <Link href="/hifz/plans" className={link}>7-day and 30-day hifz plans</Link> on this
            site break every surah into daily portions for you, so you always know exactly how
            much to learn today. As a rule of thumb, your new portion should be small enough
            that you can learn it well in one sitting — if you keep getting stuck on the same
            lines, the portion is too big, not too hard.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Step 4 — Recite aloud to the coach</h2>
          <p className={p}>
            Memorizing silently is a common mistake: you can think you know a verse when you
            only recognize it. Recite aloud instead, and let the AI coach listen. Open the
            coach, pick your passage, and recite. The coach checks every word as you say it
            and shows you straight away which words were right and which were skipped or
            wrong. Recite the passage again until the coach shows no mistakes. Your recitation
            audio is processed on your device and is never uploaded. Read how the checker
            works in the{' '}
            <Link href="/guides/quran-recitation-checker" className={link}>Quran recitation checker guide</Link>.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Step 5 — Connect the pieces</h2>
          <p className={p}>
            When you learn a new portion, always recite it together with the portion before
            it. Memorizing in separate pieces is not enough — the pieces have to join up, or
            you will stop at every join. A good check is to recite from the start of the
            surah, or from the start of the page, without stopping. If you stumble at a join,
            go back and practise the last two ayahs of the old portion together with the first
            two ayahs of the new one until the join is smooth.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Step 6 — Revise every day</h2>
          <p className={p}>
            Revision is half of memorization. New ayahs fade fast if you do not go back to
            them, so set aside time each day to recite what you already learned — not only
            the new portion. The app keeps a revision queue and tracks the strength of each
            surah, so you can see which surahs are solid and which need more work. A short
            daily revision session protects everything you have already memorized. The full
            revision system is explained in the{' '}
            <Link href="/guides/revision-murajahah" className={link}>revision (murajahah) guide</Link>.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Step 7 — Test yourself regularly</h2>
          <p className={p}>
            Every so often, test yourself properly: hide the text and recite from memory.
            Test Mode on this site does exactly that — it hides the verses and quizzes you,
            like an exam. Testing shows you the gaps that ordinary practice hides, and it is
            the best way to know whether a surah is really memorized or only familiar. A good
            rhythm is to test each surah the day after you finish it, then again a week later.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Two methods that work: 3-3-3 and Sabaq-Sabqi-Manzil</h2>
          <p className={p}>
            The steps above are the method, but two named systems help you run them every day.
            Both are used in hifz schools around the world, and both fit the tools on this site.
          </p>
          <p className={p}>
            <strong className="text-[#111827]">The 3-3-3 method.</strong> Take three ayahs (or
            three lines) and repeat them three times while looking, then three times from
            memory, then move on to the next three — and at the end, recite all of them together
            three times. The numbers are not magic; the point is that you repeat a small chunk
            until it is firm before adding more, and you always finish by joining the chunks.
            Use the coach for the from-memory repetitions: it will catch a skipped word you
            would otherwise miss.
          </p>
          <p className={p}>
            <strong className="text-[#111827]">Sabaq, Sabqi, Manzil.</strong> This is the
            traditional three-layer system. Sabaq is your new lesson — the new portion you
            learn today. Sabqi is the recent revision — the last few days of lessons, recited
            every day until they are firm. Manzil is the old revision — everything you
            memorized earlier, worked through in a rolling cycle so no surah goes untouched for
            long. Every day has all three layers: a little new, some recent, and some old.
            The app&apos;s revision queue and per-surah strength tracking are built for exactly
            this pattern — your Sabqi is the surahs you just finished, your Manzil is the rest.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>A sample daily timetable</h2>
          <p className={p}>
            A realistic day of hifz takes 30 to 45 minutes, split into short blocks. The table
            below is a starting point — adjust the times to your day, but keep the order: new
            lesson first while your mind is fresh, then recent revision, then old revision.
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
                  <td className={td}>Listen</td>
                  <td className={td}>Listen to today&apos;s new portion a few times</td>
                  <td className={td}>5 min</td>
                </tr>
                <tr>
                  <td className={td}>Sabaq (new)</td>
                  <td className={td}>Learn the new portion, recite it aloud to the coach until clean</td>
                  <td className={td}>15 min</td>
                </tr>
                <tr>
                  <td className={td}>Sabqi (recent)</td>
                  <td className={td}>Recite the last few days of lessons from memory</td>
                  <td className={td}>10 min</td>
                </tr>
                <tr>
                  <td className={td}>Manzil (old)</td>
                  <td className={td}>Recite one older surah or juz from your revision queue</td>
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
            Short on time? Do the Sabaq and the Sabqi and skip the Manzil that day — but never
            skip two days in a row. A missed day is easy to recover; a missed week is not.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>How long will it take?</h2>
          <p className={p}>
            It depends only on your daily portion and how many days a week you keep it up. The
            Quran has 604 Mushaf pages, so the arithmetic is simple — the table below assumes
            you revise as you go, so the pace is one you can actually keep.
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>New portion per day</th>
                  <th className={th}>Time to finish the whole Quran</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>Half a page a day</td>
                  <td className={td}>About 3½ years</td>
                </tr>
                <tr>
                  <td className={td}>One page a day</td>
                  <td className={td}>About 20 months</td>
                </tr>
                <tr>
                  <td className={td}>Two pages a day</td>
                  <td className={td}>About 10 months</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            Do not pick the fastest row — pick the row you will still be doing in six months.
            Most people do best starting with half a page a day (or a few short ayahs), then
            increasing the portion only after a month of unbroken days. Finishing one surah
            well matters more than starting five.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What mistakes should you avoid when memorizing the Quran?</h2>
          <ol className={ol}>
            <li>Memorizing silently instead of reciting aloud.</li>
            <li>Taking on too much at once and then stopping altogether.</li>
            <li>Learning new portions while skipping revision of the old ones.</li>
            <li>Practising without checking your mistakes — errors you never notice become habits.</li>
            <li>Waiting for the perfect time. A short session today is worth more than a long session you keep postponing.</li>
            <li>Switching Mushafs. Learn from one Mushaf — the same page layout every day — so your memory can use the look of the page. The reader here offers the Madani and Indo-Pak scripts; pick one and stay with it.</li>
            <li>Memorizing without understanding. Read the translation of what you memorize — knowing the meaning helps you remember the words and connect one verse to the next. Start with a surah whose meaning moves you, such as{' '}
              <Link href="/hifz/al-mulk" className={link}>Al-Mulk</Link> or{' '}
              <Link href="/hifz/al-baqarah/2-255" className={link}>Ayat al-Kursi (2:255)</Link>.</li>
          </ol>
          <p className={p}>
            One more limit to know honestly: the coach checks word accuracy only. It does not
            check{' '}
            <Link href="/guides/tajweed" className={link}>tajweed</Link>, the rules of recitation.
            For tajweed, a qualified teacher is still needed — see the tajweed guide for what
            the rules are and how to start learning them.
          </p>
        </div>

        <GuideTakeaways
          items={[
            'Learn a small portion every day, and revise every day — revision is half of memorization.',
            'Listen first, then recite aloud to the coach until it shows no mistakes.',
            'Use the 3-3-3 method for new portions and Sabaq-Sabqi-Manzil for revision: new, recent, and old every day.',
            'Start with Al-Fatihah and Juz Amma, and learn from one Mushaf.',
            'Test yourself in Test Mode — it shows gaps that ordinary practice hides.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="how-to-memorize-the-quran" />
      </div>
    </TrustShell>
  );
}
