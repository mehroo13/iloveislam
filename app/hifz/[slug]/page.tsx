// app/hifz/[slug]/page.tsx — per-surah study page (spec §4.1 template).
// Server component: fetches verses from Quran.com upstream, renders the hero
// + client island. All 114 surahs have pages (Phase 2, full Quran).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALL_SURAHS, getSurahBySlug } from '../surahs';
import { getPlan } from '../plans';
import { surahJsonLd, prevNextSurah, fetchSurahVerses, WEB_SSR, SITE_URL } from '../lib/fetch';
import { KHATTAB_TRANSLATION_ID } from '../../quran/lib';
import SurahClient from '../components/SurahClient';
import VirtuesBlock from '../components/VirtuesBlock';
import PlanCard from '../components/PlanCard';
import { Breadcrumb, SurahHero, BackToReader } from '../components/HifzShared';
import MushafDeepLink from '../components/MushafDeepLink';
import { T, TLink, TNamed, TNav } from '../components/LocalizedText';

export async function generateStaticParams() {
  return ALL_SURAHS.map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const surah = getSurahBySlug(slug);
  if (!surah) return { title: 'Surah not found | I Love Islam', robots: { index: false, follow: false } };
  const title = `Surah ${surah.name} (${surah.meaning}) — Read, Listen & Memorise | I Love Islam`;
  const description = `Memorise Surah ${surah.name} — ${surah.meaning} (${surah.id}): Arabic, translation, audio and a 30-day hifz plan. Recite aloud and get word-by-word feedback.`;
  // ?page=N is in-page pagination of this one study page (the ayah
  // pages are the canonical per-ayah URLs), so every ?page= variant
  // canonicalises to the base surah URL. The server never reads
  // searchParams here: the route stays static/ISR and SurahClient
  // reads ?page= on mount, so deep links still land on their page.
  const pageUrl = `${SITE_URL}/hifz/${surah.slug}`;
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

  // Website (WEB_SSR, SEO 2026-12-25): fetch the verses server-side
  // so the served HTML carries the real Arabic + Khattab translation
  // + per-ayah links (all 114 surahs prerender; the fetch is cached
  // for the deployment lifetime). Packaged app / static export:
  // prerendered as a SHELL — no verses at build time (the full surah
  // text is ~665KB for Al-Baqarah alone, and 114 such pages would
  // bloat the AAB); SurahClient fetches on mount when initialVerses
  // is empty. An upstream failure degrades to the same shell.
  const verses: import('../../quran/lib').Verse[] = WEB_SSR
    ? await fetchSurahVerses(surah.id, KHATTAB_TRANSLATION_ID)
    : [];
  const initialPage = 1;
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

      {/* SEO (2026-12-25, GSC referring-page fix): SurahClient paginates
          25 ayahs per page and the server always renders page 1 (it
          never reads ?page=), so the served HTML only linked ayahs
          1–25. Ayahs 26+ had no crawlable referring page — GSC
          reported e.g. 33:33 indexed with "no referring page
          detected", and most of the 2,375 discovered-not-indexed URLs
          are ayahs past page 1. This server-rendered nav links every
          ayah of the surah, following the hub's sr-only surah nav
          precedent (app/hifz/page.tsx): plain <a> links, no client
          JS, no prefetch storm, no visible change. */}
      <nav aria-label={`All ${surah.ayahCount} ayahs of Surah ${surah.name}`} className="sr-only">
        <ul>
          {Array.from({ length: surah.ayahCount }, (_, i) => i + 1).map((ayah) => (
            <li key={ayah}>
              <a href={`/hifz/${surah.slug}/${surah.id}-${ayah}`}>
                Surah {surah.name} Ayah {ayah} ({surah.id}:{ayah})
              </a>
            </li>
          ))}
        </ul>
      </nav>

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
