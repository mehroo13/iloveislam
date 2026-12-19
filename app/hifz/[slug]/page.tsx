// app/hifz/[slug]/page.tsx — per-surah study page (spec §4.1 template).
// Server component: fetches verses from Quran.com upstream, renders the hero
// + client island. All 114 surahs have pages (Phase 2, full Quran).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALL_SURAHS, getSurahBySlug } from '../surahs';
import { getPlan } from '../plans';
import { surahJsonLd, prevNextSurah, SITE_URL } from '../lib/fetch';
import SurahClient from '../components/SurahClient';
import VirtuesBlock from '../components/VirtuesBlock';
import PlanCard from '../components/PlanCard';
import { Breadcrumb, SurahHero, BackToReader } from '../components/HifzShared';
import MushafDeepLink from '../components/MushafDeepLink';
import { T, TLink, TNamed, TNav } from '../components/LocalizedText';

export async function generateStaticParams() {
  return ALL_SURAHS.map((s) => ({ slug: s.slug }));
}

// Ayahs per page — must match PAGE_SIZE in SurahClient.tsx (25).
const PAGE_SIZE = 25;

/** ?page=N from search params, clamped to [1, totalPages]. A missing,
 *  non-numeric or out-of-range value means page 1 (or the last page
 *  for a too-large N). Used by generateMetadata (clamped against the
 *  catalogue ayah count) and by the page itself (clamped against the
 *  verses actually fetched). */
function clampPage(
  sp: { [key: string]: string | string[] | undefined },
  ayahCount: number,
): number {
  const totalPages = Math.max(1, Math.ceil(ayahCount / PAGE_SIZE));
  const raw = sp.page;
  const n = Number(Array.isArray(raw) ? raw[0] : raw ?? '');
  if (!Number.isFinite(n)) return 1;
  return Math.min(Math.max(1, Math.floor(n)), totalPages);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const surah = getSurahBySlug(slug);
  if (!surah) return { title: 'Surah not found | I Love Islam' };
  const title = `Surah ${surah.name} (${surah.meaning}) — Read, Listen & Memorise | I Love Islam`;
  const description = `Memorise Surah ${surah.name} — ${surah.meaning} (${surah.id}): Arabic, translation, audio and a 30-day hifz plan. Recite aloud and get word-by-word feedback.`;
  // 2026-12-03 (SEO audit NEW-1): ?page=N gets a self-referencing
  // canonical. Before this, every ?page=N canonicalised to the base
  // surah URL, telling Google every paginated URL *is* page 1. Page 1
  // (or an invalid ?page=) keeps the base canonical.
  // CAPACITOR (static export): no searchParams at build — page 1 is
  // prerendered; SurahClient reads ?page= on mount, so deep links still land.
  const page = clampPage({}, surah.ayahCount);
  const pageUrl = page > 1 ? `${SITE_URL}/hifz/${surah.slug}?page=${page}` : `${SITE_URL}/hifz/${surah.slug}`;
  return {
    title,
    description,
    alternates: { canonical: pageUrl },
    openGraph: {
      title,
      description,
      url: pageUrl,
      siteName: 'I Love Islam',
      type: 'article',
      images: [
        {
          url: '/optimized/og-image.webp',
          width: 1200,
          height: 630,
          alt: `Surah ${surah.name} — I Love Islam`,
        },
      ],
    },
    // Page-specific Twitter card (the layout only carries the generic site
    // title/description). Hidden, head-only — no visible change.
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: ['/optimized/og-image.webp'],
    },
  };
}

export default async function SurahPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const surah = getSurahBySlug(slug);
  if (!surah) notFound();

  // CAPACITOR (packaged app, static export): prerendered as a SHELL —
  // no verses fetched at build time (the full surah text is ~665KB for
  // Al-Baqarah alone). SurahClient fetches the verses on mount when
  // initialVerses is empty, and shows its loading state meanwhile.
  const verses: import('../../quran/lib').Verse[] = [];
  // 2026-12-03 (SEO audit NEW-1): ?page=N is read server-side now, so
  // the requested page of ayahs is in the served HTML instead of
  // byte-identical page-1 HTML. Reading searchParams makes this page
  // dynamic (rendered on demand) — that is the point: the old fully
  // static page could not serve ?page=N. SurahClient still owns the
  // in-place pagination after hydration; initialPage only sets the
  // first paint, and its mount effect reads the same ?page= value.
  const initialPage = clampPage({}, verses.length || surah.ayahCount);
  const plan7 = getPlan(surah.slug, 7);
  const plan30 = getPlan(surah.slug, 30);
  const { prev, next } = prevNextSurah(ALL_SURAHS, surah.id);
  const description = `Memorise Surah ${surah.name} — ${surah.meaning} (${surah.id}): Arabic, translation, audio and a 30-day hifz plan. Recite aloud and get word-by-word feedback.`;

  return (
    <main className="mx-auto max-w-3xl safe-page-pt-6 safe-pb-16 safe-px-5 px-5">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(surahJsonLd(surah, description)) }}
      />
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Hifz', href: '/hifz' },
          { label: `Surah ${surah.name}` },
        ]}
      />
      {/* Back to the Features menu (the reader with the Dashboard open),
          not the bare reader home. */}
      <BackToReader />
      <div className="mt-4">
        <SurahHero surah={surah} planDays={plan30 ? 30 : 7} />
      </div>

      {/* Mushaf reading mode — the surah as it appears in the printed Quran */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <MushafDeepLink
          surah={surah.id}
          labelKey="deep.readAsMushaf"
          showPageMeta
          className="inline-block rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#15803D]"
        />
      </div>

      <SurahClient
        surah={surah}
        initialVerses={verses}
        initialPage={initialPage}
      />

      <VirtuesBlock slug={surah.slug} />

      {/* Memorization plans */}
      <section aria-labelledby="plans-heading" className="mt-8">
        <h2 id="plans-heading" className="text-2xl font-bold text-[#102E26]"><T k="surah.planHeading" /></h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {plan7 && <PlanCard plan={plan7} surahSlug={surah.slug} surahName={surah.name} from={`surah:${surah.slug}`} />}
          {plan30 && <PlanCard plan={plan30} surahSlug={surah.slug} surahName={surah.name} from={`surah:${surah.slug}`} />}
        </div>
        <p className="mt-3 text-sm text-[#5b6b62]">
          <TLink k="surah.seeAllPlans" href="/hifz/plans" className="font-semibold text-[#15803D] underline" />
          {' '}<T k="surah.seeAllPlansNote" />
        </p>
      </section>

      {/* Related */}
      <TNav k="surah.relatedAria" className="mt-10 rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]"><T k="surah.keepGoing" /></h2>
        <ul className="mt-3 space-y-2 text-sm">
          {prev && (
            <li>
              <Link href={`/hifz/${prev.slug}`} className="font-semibold text-[#15803D] hover:underline">
                <TNamed k="surah.prevLink" name={prev.name} n={prev.ayahCount} />
              </Link>
            </li>
          )}
          {next && (
            <li>
              <Link href={`/hifz/${next.slug}`} className="font-semibold text-[#15803D] hover:underline">
                <TNamed k="surah.nextLink" name={next.name} n={next.ayahCount} />
              </Link>
            </li>
          )}
          {surah.juz === 30 ? (
            <li>
              <Link href="/hifz/juz-amma" className="font-semibold text-[#15803D] hover:underline">
                <T k="surah.juzAmmaOverview" />
              </Link>
            </li>
          ) : (
            <li>
              <Link href={`/hifz/juz/${surah.juz}`} className="font-semibold text-[#15803D] hover:underline">
                <T k="surah.juzOverview" n={surah.juz} />
              </Link>
            </li>
          )}
          <li>
            <Link href="/hifz/test" className="font-semibold text-[#15803D] hover:underline">
              <T k="surah.testYourself" />
            </Link>
          </li>
          <li>
            <Link href="/hifz/my-progress" className="font-semibold text-[#15803D] hover:underline">
              <T k="surah.myProgressLink" />
            </Link>
          </li>
        </ul>
      </TNav>

    </main>
  );
}
