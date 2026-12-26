// app/guides/quran-recitation-checker/page.tsx — SEO guide page
// (2026-11-28; deepened 2026-11-30). Original article, written from the
// app's real features. No copied text, no invented hadith or benefits.
// The tajweed limit is stated plainly, here and in the FAQ: the coach
// checks word accuracy only — it does not judge tajweed.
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

const TITLE = 'Quran Recitation Checker — AI Word-by-Word Feedback';
const DESCRIPTION =
  'How the Quran recitation checker works: recite aloud and the AI coach checks every word as you say it, and shows mistakes word by word. Word accuracy only — it does not judge tajweed.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides/quran-recitation-checker` },
  openGraph: {
    title: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    url: `${SITE_URL}/guides/quran-recitation-checker`,
    siteName: 'I Love Islam',
    type: 'article',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'Quran Recitation Checker — AI Word-by-Word Feedback — I Love Islam',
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
    q: 'How do I use the Quran recitation checker?',
    a: 'Open the coach, pick a passage, and recite aloud — the feedback is instant.',
  },
  {
    q: 'Does the recitation checker check tajweed?',
    a: 'No. The checker checks word accuracy only: whether you recited the right words, in the right order, without skipping any. It does not judge tajweed, the rules of recitation. For tajweed, a qualified teacher is still needed, and the checker is never a substitute for one.',
  },
  {
    q: 'What do I need to use the recitation checker?',
    a: 'A browser and a microphone — a phone, tablet or laptop will do. When you open the coach, allow microphone access, pick a surah or passage, and recite aloud. A quiet room helps the checker hear you clearly.',
  },
  {
    q: 'What happens to my voice recording?',
    a: 'Nothing is uploaded. Your recitation audio is processed on your device and never leaves it. Your mistakes and progress are stored only in your own browser, and you can export or delete them at any time.',
  },
  {
    q: 'Can it tell me if my pronunciation is wrong?',
    a: 'Memorisation mode (the default) checks which words you recited and flags skipped or different words. Optional Pronunciation mode adds separate educational notes on some sounds and lengths. It is not tajweed certification — a qualified teacher is still needed for that.',
  },
  {
    q: 'What should I do if it marks a correct word wrong?',
    a: 'Recite the passage again, a little more slowly and clearly, in a quiet room. If the checker keeps flagging a word you said correctly, tell us through the Contact page so we can keep improving it.',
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

export default function QuranRecitationCheckerGuide() {
  return (
    <TrustShell title="Quran Recitation Checker">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdHtml(
            guideJsonLd({
              slug: 'quran-recitation-checker',
              title: TITLE,
              shortTitle: 'Quran Recitation Checker',
              description: DESCRIPTION,
              faqs: FAQS,
              datePublished: '2026-11-28',
              dateModified: '2026-12-25',
            }),
          ),
        }}
      />
      <GuideBreadcrumb current="Quran Recitation Checker" />
      <GuideByline published="28 November 2026" updated="25 December 2026" />
      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm leading-relaxed text-[#6B7280]">
            A Quran recitation checker listens while you recite and tells you, word by word,
            whether you said the verse correctly. On this site the checker is the AI coach
            in your browser, powered by Tilawa v6 on your device. You recite aloud, and it shows you
            straight away which words were right and which were skipped or wrong — so you can
            fix mistakes at once instead of practising them into habit.
          </p>
          <p className="mt-4">
            <Link
              href="/hifz/recite"
              className="inline-block rounded-full bg-[#102E26] px-5 py-3 text-sm font-bold text-white hover:opacity-90"
            >
              Open the recitation checker
            </Link>
          </p>
          <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
            Free, in your browser, no sign-up. Pick any passage and recite aloud.
          </p>
        </div>

        <GuideImage
          src="/optimized/og-image.webp"
          alt="I Love Islam — the Quran recitation checker with word-by-word feedback."
        />

        <div className={card}>
          <h2 className={h2}>What is a Quran recitation checker?</h2>
          <p className={p}>
            A recitation checker is a tool that listens to you reciting the Quran and compares
            what you said with the text, word by word. Before such tools existed, the only way
            to know whether you recited correctly was to recite to someone else — a teacher, a
            family member, or a study partner. The checker gives you that feedback on your own,
            any hour of the day: it marks each word as you say it, counts your mistakes, and
            shows you exactly which words were skipped or wrong. This checker works in the
            browser, on your device, and your voice is never uploaded.
          </p>
          <ol className={ol}>
            <li>Open the coach and pick a passage — any surah or range of ayahs from the whole Quran.</li>
            <li>Allow microphone access when your browser asks.</li>
            <li>Recite aloud at a natural pace. As you speak, the words you say correctly are marked, so you can follow along.</li>
            <li>When you finish, you see your result: how many words were correct, and which words were skipped or wrong, with a mistake count.</li>
            <li>Recite the passage again until the checker shows no mistakes.</li>
          </ol>
        </div>

        <div className={card}>
          <h2 className={h2}>What it checks: word accuracy</h2>
          <p className={p}>
            The checker checks word accuracy — nothing more, nothing less. It compares what
            you said with the text of the passage and answers three questions: did you say the
            right words, did you say them in the right order, and did you skip any? That is
            exactly what a person memorizing the Quran needs to know most: a skipped word or a
            wrong word is a mistake that has to be fixed before the verse is memorized.
          </p>
          <div className={tableWrap}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Checked</th>
                  <th className={th}>Not checked</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>Did you say the right words?</td>
                  <td className={td}>Tajweed — lengthening, stopping and pronunciation rules</td>
                </tr>
                <tr>
                  <td className={td}>Did you say them in the right order?</td>
                  <td className={td}>The beauty of your voice or recitation style</td>
                </tr>
                <tr>
                  <td className={td}>Did you skip any words?</td>
                  <td className={td}>Whether you understand the meaning</td>
                </tr>
                <tr>
                  <td className={td}>Did you add any extra words?</td>
                  <td className={td}>Whether your recitation sounds like a particular reciter</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={p}>
            Other recitation apps do check tajweed — see the{' '}
            <Link href="/guides/tajweed" className={link}>tajweed guide</Link> for what those
            rules are, and the{' '}
            <Link href="/guides/best-hifz-app" className={link}>best hifz app guide</Link> for
            how the checkers compare. This checker is deliberately narrow: it does one thing —
            word accuracy — and it says so plainly.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>A worked example: checking Al-Fatihah</h2>
          <p className={p}>
            Take{' '}
            <Link href="/hifz/al-fatihah" className={link}>Al-Fatihah</Link> — seven short ayahs,
            the passage most people learn first. Open the coach, pick Al-Fatihah, and recite it
            aloud. Suppose you skip a word in the middle of an ayah: the checker marks the words
            around it, flags the skipped word, and adds one to your mistake count. You look at
            the flagged word, recite the ayah again slowly, and this time the checker shows no
            mistakes. That is the whole loop: recite, see the mistake, fix it, recite again.
            Try the same loop on a short surah from{' '}
            <Link href="/hifz/juz-amma" className={link}>Juz Amma</Link>, then on a longer passage
            such as <Link href="/hifz/al-baqarah/2-255" className={link}>Ayat al-Kursi (2:255)</Link> —
            the loop is the same, only the passage is longer.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What it does not do — stated plainly</h2>
          <ul className={ul}>
            <li>Pronunciation notes are educational feedback only, not tajweed certification. For tajweed, a qualified teacher is still needed.</li>
            <li>It does not judge the beauty of your voice or your recitation style.</li>
            <li>It does not check your understanding of the meaning.</li>
            <li>It is not a teacher, and its feedback is never a substitute for one.</li>
          </ul>
          <p className={p}>
            Knowing this limit matters: the checker is a practice tool for word accuracy, and
            it is honest about what it can and cannot do.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>What should you do with the mistakes it finds?</h2>
          <p className={p}>
            A mistake the checker finds is useful only if you act on it. The app keeps a
            mistake log, so you can see which words you keep getting wrong and go back to
            them. The best way to use it is simple: recite the passage, look at the words you
            missed, recite it again, and repeat until it comes out clean. Then test yourself in
            Test Mode, which hides the verses and quizzes you from memory. If the same word
            keeps being flagged across several days, slow down on that ayah: listen to it
            recited, repeat it three times while looking, then three times from memory — the
            3-3-3 method from the{' '}
            <Link href="/guides/how-to-memorize-the-quran" className={link}>step-by-step memorization guide</Link>.
          </p>
        </div>

        <div className={card}>
          <h2 className={h2}>Tips for a good check</h2>
          <ul className={ul}>
            <li>Recite in a quiet room — background noise and other voices make the check less reliable.</li>
            <li>Speak clearly, at a natural pace. Do not rush, and do not whisper.</li>
            <li>Hold the device at a normal distance, as if you were talking to someone beside you.</li>
            <li>If the checker flags a word you are sure you said correctly, recite it again slowly. If it keeps happening, report it through the Contact page.</li>
          </ul>
        </div>

        <GuideTakeaways
          items={[
            'The checker listens while you recite and marks every word right, skipped, or wrong.',
            'It checks word accuracy only — not tajweed, not your voice, not your understanding.',
            'Use the loop: recite, look at the flagged words, recite again until it comes out clean.',
            'Check the mistake log to find the words you keep getting wrong, and practise those ayahs slowly.',
            'For tajweed and for a real listener, a qualified teacher is still needed.',
          ]}
        />

        <GuideCta />
        <GuideFaq faqs={FAQS} />
        <GuideMore except="quran-recitation-checker" />
      </div>
    </TrustShell>
  );
}
