// app/hifz/juz-amma/page.tsx — Juz 30 overview (spec §1.1).
// Rebuilt 2026-12-10 (v1.5 FIX 1) in the new design: the old
// dark-green (#102E26) full-width header block is gone — the screen
// now matches the rebuilt screens (Mistakes overview / My Progress /
// Recite): light-grey page, BackToReader + 22px ink heading, white
// cards, dark primary buttons with green hover, green only as accent.
// All functionality kept: all 37 surahs (78–114) in mushaf order
// with progress bars, Recite and Study links per surah, the 90-day
// plan card, "Read as Mushaf", "Start with Al-Ikhlas", "See the
// 90-day plan", ResumeWriter (juz 30 / 78:1), Breadcrumb,
// BackToReader, and the page metadata/SEO unchanged.
import type { Metadata } from 'next';
import Link from 'next/link';
import { JUZ_AMMA_SURAHS } from '../surahs';
import { JUZ_AMMA_90_DAY } from '../plans';
import PlanCard from '../components/PlanCard';
import { SurahProgressBar } from '../components/ProgressWidget';
import { Breadcrumb, BackToReader} from '../components/HifzShared';
import ResumeWriter from '../components/ResumeWriter';
import MushafDeepLink from '../components/MushafDeepLink';
import { SITE_URL } from '../lib/fetch';
import { T, TLink, SurahMeta } from '../components/LocalizedText';

export const metadata: Metadata = {
  title: 'Juz Amma (Juz 30) — Memorise the Short Surahs | I Love Islam',
  description:
    'Memorise Juz Amma — all 37 short surahs (78–114) with the recitation coach, word-by-word and a 90-day plan..',
  alternates: { canonical: `${SITE_URL}/hifz/juz-amma` },
  openGraph: {
    title: 'Juz Amma (Juz 30) — Memorise the Short Surahs | I Love Islam',
    description:
      'Memorise Juz Amma — all 37 short surahs with the recitation coach and a 90-day plan..',
    url: `${SITE_URL}/hifz/juz-amma`,
    siteName: 'I Love Islam',
    type: 'website',
  },
};

export default function JuzAmmaPage() {
  const totalAyahs = JUZ_AMMA_SURAHS.reduce((sum, s) => sum + s.ayahCount, 0);
  return (
    <main className="mx-auto max-w-3xl bg-[#F4F5F7] safe-page-pt-4 safe-pb-16 safe-px-5 px-5">
      {/* Reader resume (2026-11-28): opening Juz 30 is where the user
          left off — record its first page (An-Naba 78:1), or reopening
          returns to the old reader spot, not Juz 30. */}
      <ResumeWriter juz={30} ayah="78:1" />
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: 'Juz Amma' },
        ]}
      />
      <BackToReader />
      <header className="mt-2">
        <div className="flex items-baseline justify-between gap-4">
          <h1 className="page-title text-[26px] font-semibold tracking-tight text-ink"><T k="juzAmma.title" /></h1>
          <p dir="rtl" lang="ar" className="font-quran shrink-0 text-3xl text-[#15803D]">جزء عمّ</p>
        </div>
        <p className="mt-1 text-sm leading-relaxed text-[#6B7280]">
          <T k="juzAmma.introA" n={totalAyahs} />{' '}
          <TLink k="juzAmma.juz30" href="/hifz/juz/30" className="font-semibold text-[#15803D] underline" />.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/hifz/recite?surah=al-ikhlas&ayah=1&from=juz-amma"
            className="btn-p"
          >
            <T k="juzAmma.startIkhlas" />
          </Link>
          <Link
            href="/hifz/plans"
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-5 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#15803D]"
          >
            <T k="juzAmma.seePlan" />
          </Link>
          <MushafDeepLink
            juz={30}
            labelKey="deep.readAsMushafShort"
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-5 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#15803D]"
          />
        </div>
        <p className="mt-3 text-sm text-[#6B7280]"><T k="juzAmma.freeNote" /></p>
      </header>

      <div className="mt-6 space-y-8">
        <section aria-labelledby="plan-heading">
          <h2 id="plan-heading" className="text-xl font-bold text-[#111827]"><T k="juzAmma.planHeading" /></h2>
          <div className="mt-3">
            <PlanCard plan={JUZ_AMMA_90_DAY} surahName="Juz Amma" from="juz-amma" />
          </div>
        </section>

        <section aria-labelledby="surahs-heading">
          <h2 id="surahs-heading" className="text-xl font-bold text-[#111827]"><T k="juzAmma.allSurahs" /></h2>
          <ul className="mt-3 divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-card shadow-card">
            {JUZ_AMMA_SURAHS.map((s) => (
              <li key={s.slug} className="px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-2.5 text-base font-semibold text-ink">
                      <span className="feat-chip feat-turquoise !h-8 !w-8 !rounded-full text-[12px] font-bold" aria-hidden="true">{s.id}</span>
                      <Link href={`/hifz/${s.slug}`} className="hover:underline">
                        {s.name}
                      </Link>
                    </h3>
                    <SurahMeta meaning={s.meaning} ayahCount={s.ayahCount} revelation={s.revelation} className="mt-0.5 text-sm text-muted" />
                  </div>
                  <p dir="rtl" lang="ar" className="font-quran shrink-0 text-2xl text-[#15803D]">{s.arabic}</p>
                </div>
                <div className="mt-3">
                  <SurahProgressBar surahId={s.id} ayahCount={s.ayahCount} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <Link href={`/hifz/recite?surah=${s.slug}&ayah=1&from=juz-amma`} className="btn-t">
                    <T k="common.reciteLink" />
                  </Link>
                  <Link href={`/hifz/${s.slug}`} className="btn-t">
                    <T k="common.study" />
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

    </main>
  );
}
