// app/hifz/juz/[n]/page.tsx — Juz overview (spec §1.1, Phase 2 full Quran).
// All 30 juz have pages: each lists its surah segments with ayah ranges,
// linking into the surah pages and the recitation coach. Juz 30 redirects
// to /hifz/juz-amma (the same content, the beginner path).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { getJuz, JUZ_PAGES } from '../../juz';
import { getSurahById } from '../../surahs';
import { Breadcrumb, BackToReader } from '../../components/HifzShared';
import ResumeWriter from '../../components/ResumeWriter';
import MushafDeepLink from '../../components/MushafDeepLink';
import { SITE_URL, ogTwitter, breadcrumbJsonLd } from '../../lib/fetch';
import { T, TNamed, JuzMeta, SegmentRange, JuzRunsFrom } from '../../components/LocalizedText';

export async function generateStaticParams() {
  return JUZ_PAGES.map((j) => ({ n: String(j.n) }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ n: string }>;
}): Promise<Metadata> {
  const { n } = await params;
  const juz = getJuz(Number(n));
  if (!juz || n === '30') {
    return { title: 'Juz not found | I Love Islam', robots: { index: false, follow: false } };
  }
  const first = juz.segments[0];
  const last = juz.segments[juz.segments.length - 1];
  const firstSurah = getSurahById(first.surahId);
  const lastSurah = getSurahById(last.surahId);
  const title = `Juz ${juz.n} — ${juz.name} | I Love Islam`;
  const description =
    `Juz ${juz.n} (${juz.name}) — ${juz.totalAyahs} ayahs, from ` +
    `${firstSurah?.name ?? ''} ${firstSurah?.id}:${first.fromAyah} to ` +
    `${lastSurah?.name ?? ''} ${lastSurah?.id}:${last.toAyah}. ` +
    `Read, listen and memorise with the AI recitation coach.`;
  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}/hifz/juz/${juz.n}` },
    ...ogTwitter(title, description, `${SITE_URL}/hifz/juz/${juz.n}`),
  };
}

export default async function JuzPage({ params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  if (n === '30') permanentRedirect('/hifz/juz-amma');
  const juz = getJuz(Number(n));
  if (!juz) notFound();

  const first = juz.segments[0];
  const last = juz.segments[juz.segments.length - 1];
  const firstSurah = getSurahById(first.surahId);
  const prev = getJuz(juz.n - 1);
  const next = getJuz(juz.n + 1);

  return (
    <main className="mx-auto max-w-3xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      {/* Reader resume (2026-11-28): opening this Juz is where the user
          left off — record its first page + first ayah, or reopening
          returns to the old reader spot, not this Juz. */}
      <ResumeWriter juz={juz.n} ayah={`${first.surahId}:${first.fromAyah}`} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            {
              '@context': 'https://schema.org',
              '@type': 'WebPage',
              '@id': `${SITE_URL}/hifz/juz/${juz.n}`,
              url: `${SITE_URL}/hifz/juz/${juz.n}`,
              name: `Juz ${juz.n} — ${juz.name} | I Love Islam`,
              inLanguage: 'en',
            },
            breadcrumbJsonLd([
              { name: 'Home', url: SITE_URL },
              { name: 'Hifz', url: `${SITE_URL}/hifz` },
              { name: `Juz ${juz.n}`, url: `${SITE_URL}/hifz/juz/${juz.n}` },
            ]),
          ]),
        }}
      />
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: `Juz ${juz.n}` },
        ]}
      />
      {/* Back (2026-11-30): the Juz page had no on-screen back button
          at all — it goes to the Features menu, like every other
          top-level feature screen. */}
      <BackToReader />

      <header className="mt-4 rounded-2xl bg-[#102E26] px-5 py-8 text-center text-white shadow-sm sm:px-8">
        <p dir="rtl" lang="ar" className="font-quran text-3xl text-[#FFB800]">
          {juz.arabic}
        </p>
        <h1 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl"><TNamed k="juz.title" name={juz.name} n={juz.n} /></h1>
        <JuzMeta ayahs={juz.totalAyahs} surahs={juz.segments.length} part={juz.n} className="mt-1 text-sm text-white/70" />
        {firstSurah && (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={`/hifz/recite?surah=${firstSurah.slug}&ayah=1&from=juz:${juz.n}`}
              className="inline-block rounded-full bg-[#FFB800] px-6 py-3 text-sm font-bold text-[#102E26] hover:brightness-110"
            >
              <TNamed k="juz.startReciting" name={firstSurah.name} />
            </Link>
            <MushafDeepLink
              juz={juz.n}
              labelKey="deep.readAsMushafShort"
              className="inline-block rounded-full border border-white/40 px-6 py-3 text-sm font-bold text-white hover:bg-white/10"
            />
          </div>
        )}
      </header>

      <section aria-labelledby="surahs-heading" className="mt-8">
        <h2 id="surahs-heading" className="text-xl font-bold text-[#102E26]"><T k="juz.surahsIn" n={juz.n} /></h2>
        <ul className="mt-3 divide-y divide-[#E5E7EB] rounded-2xl border border-[#E5E7EB] bg-white shadow-sm">
          {juz.segments.map((seg) => {
            const surah = getSurahById(seg.surahId);
            if (!surah) return null;
            return (
              <li key={seg.surahId}>
                <Link
                  href={`/hifz/${surah.slug}`}
                  className="flex min-w-0 items-center gap-3 px-4 py-3 hover:bg-[#FFFBF2]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E4FFF2] text-xs font-bold text-[#15803D]">
                    {surah.id}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-[#102E26]">
                      <TNamed k="juz.surahNamed" name={surah.name} />
                    </span>
                    <span className="block truncate text-sm text-[#5b6b62]">
                      {surah.meaning} · <SegmentRange from={seg.fromAyah} to={seg.toAyah} total={surah.ayahCount} />
                    </span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 font-bold text-[#15803D]">→</span>
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-sm text-[#5b6b62]"><JuzRunsFrom n={juz.n} fromName={firstSurah?.name ?? ''} fromRef={`${firstSurah?.id}:${first.fromAyah}`} toName={getSurahById(last.surahId)?.name ?? ''} toRef={`${last.surahId}:${last.toAyah}`} /></p>
      </section>

      <nav aria-label="Juz" className="mt-8 flex items-center justify-between gap-3">
        {prev ? (
          <Link
            href={prev.n === 30 ? '/hifz/juz-amma' : `/hifz/juz/${prev.n}`}
            className="rounded-full border border-[#102E26]/15 bg-white px-4 py-2 text-sm font-semibold text-[#15803D] hover:border-[#FFB800]"
          >
            <TNamed k="juz.prevLink" name={prev.name} n={prev.n} />
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link
            href={next.n === 30 ? '/hifz/juz-amma' : `/hifz/juz/${next.n}`}
            className="rounded-full border border-[#102E26]/15 bg-white px-4 py-2 text-sm font-semibold text-[#15803D] hover:border-[#FFB800]"
          >
            <TNamed k="juz.nextLink" name={next.name} n={next.n} />
          </Link>
        ) : (
          <span />
        )}
      </nav>

    </main>
  );
}
