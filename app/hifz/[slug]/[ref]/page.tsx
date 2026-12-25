// app/hifz/[slug]/[ref]/page.tsx — per-ayah page (spec §4.3).
// [ref] is SURAH-AYAH, e.g. 67-1; the page shows the canonical key 67:1.
// All 114 surahs have ayah pages (Phase 2, full Quran — 6,236 ayahs).
import { T } from '../../components/LocalizedText';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALL_SURAHS, getSurahBySlug } from '../../surahs';
import { JUZ_PAGES } from '../../juz';
import { ayahJsonLd, fetchVerseByKey, fetchVerseWords, WEB_SSR, SITE_URL, type WordInfo } from '../../lib/fetch';
import { cleanTranslationText, cleanIndopak, KHATTAB_TRANSLATION_ID, type Verse } from '../../../quran/lib';
import AyahClient from '../../components/AyahClient';
import { Breadcrumb, BackToReader } from '../../components/HifzShared';

export async function generateStaticParams() {
  // Website (WEB_SSR): generate NOTHING at build time — each ayah
  // page renders on first request with the real verse + word-by-word
  // and is ISR-cached from then on (dynamicParams defaults to true).
  // Prerendering 6,236 shells gave crawlers empty pages and a 1.1 GB
  // build; prerendering 6,236 full pages would hammer the upstream
  // API at every deploy. Packaged app / static export: every ayah
  // shell is prerendered as before, so the bundle is unchanged.
  if (WEB_SSR) return [];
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
  if (!parsed || !surah || parsed.surahId !== surah.id || parsed.ayah < 1 || parsed.ayah > surah.ayahCount) {
    return { title: 'Ayah not found | I Love Islam', robots: { index: false, follow: false } };
  }
  const key = `${surah.id}:${parsed.ayah}`;
  const title = `Surah ${surah.name} Ayah ${parsed.ayah} (${key}) | I Love Islam`;
  // Unique description (2026-12-25): lead with the ayah's own Khattab
  // translation so each of the 6,236 ayah pages describes itself,
  // instead of one template sentence with only the numbers swapped
  // (33:33: 208 impressions, position 13.7, no clicks). Website only:
  // the fetch is the same indefinitely-cached one the page itself
  // makes, so it adds no upstream or ISR cost; the packaged app's
  // static export must not fetch 6,236 verses at build time, so it
  // keeps the template description. Any failure falls back to it too.
  let description = `Read Surah ${surah.name} verse ${parsed.ayah} with Indo-Pak Arabic, Dr. Mustafa Khattab, The Clear Quran translation, word-by-word, audio and tafsir.`;
  if (WEB_SSR) {
    const verse = await fetchVerseByKey(key, KHATTAB_TRANSLATION_ID);
    const text = cleanTranslationText(verse?.translations?.[0]?.text ?? '').trim();
    if (text) {
      const snippet = text.length > 110 ? `${text.slice(0, 107).trimEnd()}…` : text;
      description = `Surah ${surah.name} ${key}: “${snippet}” — Arabic, Khattab translation, word-by-word, audio and tafsir.`;
    }
  }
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
  // Website (WEB_SSR, SEO 2026-12-25): fetch the verse (Khattab, the
  // default translation the metadata names) + word-by-word server-side
  // so the served HTML carries the real Arabic, translation and word
  // meanings; the fetch is cached for the deployment lifetime and the
  // rendered page is ISR-cached. Tafsir stays lazy (TafsirBlock loads
  // it only when the reader opens Tafsir mode) and similar verses stay
  // client-fetched on open — neither is bulk-loaded into 6,236 pages.
  // Packaged app / static export: prerendered as a SHELL (that data is
  // ~160KB per ayah page x 6,236 and would not fit the Play AAB);
  // AyahClient fetches on mount. An upstream failure degrades to the
  // same shell + client fetch, never to wrong text.
  let verse: Verse = { verse_key: key, verse_number: parsed.ayah, text_indopak: '', text_uthmani: '' };
  let words: WordInfo[] = [];
  if (WEB_SSR) {
    const [fetchedVerse, fetchedWords] = await Promise.all([
      fetchVerseByKey(key, KHATTAB_TRANSLATION_ID),
      fetchVerseWords(key),
    ]);
    if (fetchedVerse?.text_indopak) verse = fetchedVerse;
    words = fetchedWords;
  }

  const description = `Read Surah ${surah.name} verse ${parsed.ayah} with Indo-Pak Arabic, Dr. Mustafa Khattab, The Clear Quran translation, word-by-word, audio and tafsir.`;
  const prevKey = parsed.ayah > 1 ? `${surah.id}:${parsed.ayah - 1}` : null;
  const nextKey = parsed.ayah < surah.ayahCount ? `${surah.id}:${parsed.ayah + 1}` : null;
  const prevLink = prevKey;
  const nextLink = nextKey;
  // The juz this ayah actually sits in (surah.juz is only the juz the
  // surah starts in — spanning surahs cross into later juz), from the
  // same segment table the juz pages render.
  const ayahJuz = JUZ_PAGES.find((j) =>
    j.segments.some(
      (seg) => seg.surahId === surah.id && parsed.ayah >= seg.fromAyah && parsed.ayah <= seg.toAyah,
    ),
  )?.n;
  // Prev/next chain across surah boundaries (2026-12-25): AyahClient's
  // prev/next stop at ayah 1 / the last ayah, breaking the crawl chain
  // between surahs. These server-rendered links close the loop.
  const prevSurah = surah.id > 1 ? ALL_SURAHS[surah.id - 2] : null;
  const nextSurah = surah.id < 114 ? ALL_SURAHS[surah.id] : null;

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
          initialWords={words}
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
          {ayahJuz !== undefined && (
            <li>
              <Link
                href={ayahJuz === 30 ? '/hifz/juz-amma' : `/hifz/juz/${ayahJuz}`}
                className="font-semibold text-[#15803D] hover:underline"
              >
                {ayahJuz === 30 ? <T k="surah.juzAmmaOverview" /> : <T k="surah.juzOverview" n={ayahJuz} />}
              </Link>
            </li>
          )}
          {parsed.ayah === 1 && prevSurah && (
            <li>
              <Link
                href={`/hifz/${prevSurah.slug}/${prevSurah.id}-${prevSurah.ayahCount}`}
                className="font-semibold text-[#15803D] hover:underline"
              >
                ← <bdi>{prevSurah.name}</bdi> {prevSurah.id}:{prevSurah.ayahCount}
              </Link>
            </li>
          )}
          {parsed.ayah === surah.ayahCount && nextSurah && (
            <li>
              <Link
                href={`/hifz/${nextSurah.slug}/${nextSurah.id}-1`}
                className="font-semibold text-[#15803D] hover:underline"
              >
                <bdi>{nextSurah.name}</bdi> {nextSurah.id}:1 →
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
