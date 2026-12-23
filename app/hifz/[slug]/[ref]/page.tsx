// app/hifz/[slug]/[ref]/page.tsx — per-ayah page (spec §4.3).
// [ref] is SURAH-AYAH, e.g. 67-1; the page shows the canonical key 67:1.
// All 114 surahs have ayah pages (Phase 2, full Quran — 6,236 ayahs).
import { T } from '../../components/LocalizedText';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALL_SURAHS, getSurahBySlug } from '../../surahs';
import { ayahJsonLd, SITE_URL } from '../../lib/fetch';
import { cleanTranslationText, cleanIndopak, type Verse } from '../../../quran/lib';
import AyahClient from '../../components/AyahClient';
import { Breadcrumb, BackToReader } from '../../components/HifzShared';

export async function generateStaticParams() {
  const params: { slug: string; ref: string }[] = [];
  for (const s of ALL_SURAHS) {
    for (let ayah = 1; ayah <= s.ayahCount; ayah++) {
      params.push({ slug: s.slug, ref: `${s.id}-${ayah}` });
    }
  }
  return params;
}

function parseRef(ref: string): { surahId: number; ayah: number } | null {
  const m = /^(\d+)-(\d+)$/.exec(ref);
  if (!m) return null;
  return { surahId: Number(m[1]), ayah: Number(m[2]) };
}


export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; ref: string }>;
}): Promise<Metadata> {
  const { slug, ref } = await params;
  const parsed = parseRef(ref);
  const surah = getSurahBySlug(slug);
  if (!parsed || !surah || parsed.surahId !== surah.id) {
    return { title: 'Ayah not found | I Love Islam' };
  }
  const key = `${surah.id}:${parsed.ayah}`;
  const title = `Surah ${surah.name} Ayah ${parsed.ayah} (${key}) | I Love Islam`;
  const description = `Read Surah ${surah.name} verse ${parsed.ayah} with Indo-Pak Arabic, Dr. Mustafa Khattab, The Clear Quran translation, word-by-word, audio and tafsir.`;
  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}/hifz/${surah.slug}/${surah.id}-${parsed.ayah}` },
    openGraph: {
      title,
      description,
      url: `${SITE_URL}/hifz/${surah.slug}/${surah.id}-${parsed.ayah}`,
      siteName: 'I Love Islam',
      type: 'article',
      images: [
        {
          url: `${SITE_URL}/optimized/og-image.webp`,
          width: 1200,
          height: 630,
          alt: `Surah ${surah.name} Ayah ${parsed.ayah} — I Love Islam`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [`${SITE_URL}/optimized/og-image.webp`],
    },
  };
}

export default async function AyahPage({
  params,
}: {
  params: Promise<{ slug: string; ref: string }>;
}) {
  const { slug, ref } = await params;
  const parsed = parseRef(ref);
  const isKursi = slug === 'al-baqarah' && parsed?.surahId === 2 && parsed.ayah === 255;
  const surah = getSurahBySlug(slug);
  if (!parsed || !surah || parsed.surahId !== surah.id) notFound();
  if (parsed.ayah < 1 || parsed.ayah > surah.ayahCount) notFound();

  const key = `${surah.id}:${parsed.ayah}`;
  // CAPACITOR (packaged app, static export): this page is prerendered as
  // a SHELL — no verse/words/tafsir fetched at build time. That data is
  // ~160KB per ayah page x 6,236 pages and would not fit in the 150MB
  // Play AAB. AyahClient fetches the verse + words on mount (shell
  // effect there); the tafsir loads on demand via TafsirBlock; similar
  // verses fall back to their client fetch (initialPartners null).
  // The placeholder keeps the render null-safe (AyahClient guards every
  // verse field with ?. / ?? '').
  const verse: Verse = { verse_key: key, verse_number: parsed.ayah, text_indopak: '', text_uthmani: '' };

  const description = `Read Surah ${surah.name} verse ${parsed.ayah} with Indo-Pak Arabic, Dr. Mustafa Khattab, The Clear Quran translation, word-by-word, audio and tafsir.`;
  const prevKey = parsed.ayah > 1 ? `${surah.id}:${parsed.ayah - 1}` : null;
  const nextKey = parsed.ayah < surah.ayahCount ? `${surah.id}:${parsed.ayah + 1}` : null;
  const prevLink = prevKey;
  const nextLink = nextKey;

  return (
    <main className="mx-auto max-w-3xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            ayahJsonLd({
              surah,
              ayah: parsed.ayah,
              key,
              description,
              arabicText: cleanIndopak(verse.text_indopak),
            }),
          ),
        }}
      />
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: `Surah ${surah.name}`, href: `/hifz/${surah.slug}` },
          { label: `Ayah ${parsed.ayah} (${key})` },
        ]}
      />

      {/* Back goes to the parent surah page (2026-11-30): the ayah
          page is a sub-screen of its surah page, not a top-level
          feature screen — Back returns to /hifz/<slug>, not the
          Features menu. */}
      <BackToReader href={`/hifz/${surah.slug}`} />
      <header className="mt-4 rounded-2xl bg-[#102E26] px-5 py-8 text-center text-white shadow-sm sm:px-8">
        <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#FFB800]">
          <T k="common.surah"/> <bdi>{surah.name}</bdi> · <bdi dir="ltr">{key}</bdi>
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
          <T k="common.surah"/> <bdi>{surah.name}</bdi> <T k="common.ayahCap"/> {parsed.ayah}
        </h1>
        <p className="mt-1 text-sm text-white/70">
          <bdi lang="en">{surah.meaning}</bdi> · <T k={surah.revelation==='Makki'?'surah.makki':'surah.madani'}/> · <T k="shared.juz"/> {surah.juz}
          {surah.juzEnd && surah.juzEnd !== surah.juz ? `–${surah.juzEnd}` : ''}
        </p>
      </header>

      <div className="mt-6">
        <AyahClient
          surah={surah}
          ayah={parsed.ayah}
          initialVerse={verse}
          initialWords={[]}
          initialTafsir={''}
          initialPartners={null}
          prevKey={prevLink}
          nextKey={nextLink}
        />
      </div>

      <section aria-labelledby="more-heading" className="mt-10 rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm">
        <h2 id="more-heading" className="text-lg font-bold text-[#102E26]"><T k="deep.more"/> · <bdi>{surah.name}</bdi></h2>
        <ul className="mt-3 space-y-2 text-sm">
          <li>
            <Link href={`/hifz/${surah.slug}`} className="font-semibold text-[#15803D] hover:underline">
              <T k="deep.study"/>
            </Link>
          </li>
          {isKursi && (
            <li>
              <Link href="/hifz/ayat-al-kursi" className="font-semibold text-[#15803D] hover:underline">
                <T k="kursi.title"/>
              </Link>
            </li>
          )}
          <li>
            <Link href="/hifz/test" className="font-semibold text-[#15803D] hover:underline">
              <T k="common.testMode"/>
            </Link>
          </li>
          <li>
            <Link href="/hifz/my-progress" className="font-semibold text-[#15803D] hover:underline">
              <T k="common.myProgress"/>
            </Link>
          </li>
        </ul>
        {verse.translations?.[0] && (
          <p lang="en" translate="no" className="mt-4 text-sm leading-relaxed text-[#5b6b62]">
            “{cleanTranslationText(verse.translations[0].text)}” — Dr. Mustafa Khattab, The Clear Quran, {key}.
          </p>
        )}
      </section>

    </main>
  );
}
