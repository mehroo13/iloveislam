import { T, GuideLabel } from '../hifz/components/LocalizedText';
// app/guides/guide-shared.tsx — shared bits for the SEO guide pages
// (2026-11-28; deepened 2026-11-30). These are plain informational
// pages, not app screens: they reuse the trust-page look (TrustShell +
// white cards) and carry their own visible breadcrumb + FAQPage /
// BreadcrumbList / Article / WebPage JSON-LD. Nothing here touches
// the app UI, reader, coach or test.
import Link from 'next/link';
import { SITE_URL } from '../hifz/lib/fetch';

export type Faq = { q: string; a: string };

export const GUIDES: { slug: string; title: string; blurb: string }[] = [
  {
    slug: 'how-to-memorize-the-quran',
    title: 'How to Memorize the Quran',
    blurb:
      'A step-by-step method: start small, listen first, recite aloud to the coach, and revise every day.',
  },
  {
    slug: 'memorize-quran-online-free',
    title: 'Memorize Quran Online Free',
    blurb:
      'Memorize in your browser with instant word-by-word feedback.',
  },
  {
    slug: 'quran-recitation-checker',
    title: 'Quran Recitation Checker',
    blurb:
      'How the AI coach checks your recitation word by word — what it checks, and what it does not do.',
  },
  {
    slug: 'learn-quran-online',
    title: 'Learn Quran Online',
    blurb:
      'Read the Mushaf, listen to recitation, understand with translation and tafsir, and practise aloud.',
  },
  {
    slug: 'best-hifz-app',
    title: 'Best Hifz App',
    blurb:
      'How to choose a Quran memorization app — what to compare and what this site does differently.',
  },
  {
    slug: 'tajweed',
    title: 'Tajweed',
    blurb:
      'What tajweed is, the main rules in plain English, and how to start learning it — with a teacher.',
  },
  {
    slug: 'quran-for-kids',
    title: 'Quran for Kids',
    blurb:
      'How children can start learning and memorizing the Quran: short surahs, small daily steps, and a routine that sticks.',
  },
  {
    slug: 'revision-murajahah',
    title: 'Revision (Murajahah)',
    blurb:
      'How to keep what you memorized: the Sabaq, Sabqi and Manzil revision system, and a daily routine that stops forgetting.',
  },
];

/** Visible breadcrumb: Home → Guides → this page. (The app's own
 *  Breadcrumb component is a deliberate no-op — Tarteel has none —
 *  so the guides carry their own.) */
export function GuideBreadcrumb({ current }: { current: string }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-[#6B7280]">
        <li>
          <Link href="/" className="hover:text-[#111827] hover:underline">
            <T k="nav.home"/>
          </Link>
        </li>
        <li aria-hidden="true">›</li>
        <li>
          <Link href="/guides" className="hover:text-[#111827] hover:underline">
            <T k="deep.guides"/>
          </Link>
        </li>
        <li aria-hidden="true">›</li>
        <li aria-current="page" className="font-medium text-[#111827]">
          {current}
        </li>
      </ol>
    </nav>
  );
}

/** Visible byline: the author is the I Love Islam project (no personal
 *  name appears in shipped copy), with published and updated dates. */
export function GuideByline({
  published,
  updated,
}: {
  published: string;
  updated: string;
}) {
  return (
    <p className="mb-4 text-xs text-[#6B7280]">
      By <Link href="/about" className="font-bold text-[#111827] hover:underline">I Love Islam</Link>
      {' · '}Published {published}
      {' · '}Updated {updated}
    </p>
  );
}

/** Key-takeaways box, in the same white-card style as the other sections. */
export function GuideTakeaways({ items }: { items: string[] }) {
  return (
    <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <h2 className="text-lg font-bold">Key takeaways</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[#6B7280]">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** Article image. The source must be an existing public asset — the
 *  site banner or one of the retired-blog illustrations in /blog. */
export function GuideImage({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className="w-full rounded-[8px]" loading="lazy" />
      <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">{alt}</p>
    </div>
  );
}

/** FAQ section, rendered from the same data as the FAQPage JSON-LD. */
export function GuideFaq({ faqs }: { faqs: Faq[] }) {
  return (
    <section className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <h2 className="text-lg font-bold">Frequently asked questions</h2>
      <dl className="mt-4 space-y-4">
        {faqs.map((faq) => (
          <div key={faq.q}>
            <dt className="text-sm font-bold leading-relaxed">{faq.q}</dt>
            <dd className="mt-1 text-sm leading-relaxed text-[#6B7280]">{faq.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Call to action into the app: the coach, the hub, and the plans. */
export function GuideCta() {
  return (
    <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 text-center shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <h2 className="text-lg font-bold">Try it now</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#6B7280]">
        Open the coach, pick a surah, and recite aloud. The coach listens and shows you,
        word by word, how you did.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/hifz/recite"
          className="rounded-full bg-[#102E26] px-5 py-3 text-sm font-bold text-white hover:opacity-90"
        >
          <T k="common.startReciting"/>
        </Link>
        <Link
          href="/hifz"
          className="rounded-full border border-[#111827]/25 px-5 py-3 text-sm font-bold text-[#111827] hover:bg-white"
        >
          <T k="trust.hifzHub"/>
        </Link>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">
        <Link href="/hifz/plans" className="font-bold text-[#111827] hover:underline">
          <T k="page.plans.title"/>
        </Link>
        {' · '}
        <Link href="/hifz/mushaf" className="font-bold text-[#111827] hover:underline">
          Mushaf Reader
        </Link>
        {' · '}
        <Link href="/features" className="font-bold text-[#111827] hover:underline">
          <T k="feat.tab"/>
        </Link>
      </p>
    </div>
  );
}

/** Links to the other guides, for readers and for search engines. */
export function GuideMore({ except }: { except: string }) {
  const others = GUIDES.filter((g) => g.slug !== except);
  return (
    <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <h2 className="text-lg font-bold"><T k="deep.guides"/></h2>
      <ul className="mt-3 space-y-2">
        {others.map((g) => (
          <li key={g.slug} className="text-sm leading-relaxed">
            <Link
              href={`/guides/${g.slug}`}
              className="font-bold text-[#111827] hover:underline"
            >
              <GuideLabel title={g.title} index={GUIDES.indexOf(g)}/>
            </Link>
            <span className="text-[#6B7280]"> — {g.blurb}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** FAQPage + BreadcrumbList + Article + WebPage JSON-LD for a guide
 *  page. The BreadcrumbList uses the visible short title (the title
 *  shown in the page header and breadcrumb), not the full SEO title.
 *  Author and publisher reference the Organization defined in the root
 *  layout — the I Love Islam project, never a personal name. Rendered
 *  with the docs' `<`-sanitised JSON.stringify (see
 *  node_modules/next/dist/docs/01-app/02-guides/json-ld.md). */
export function guideJsonLd(opts: {
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  faqs: Faq[];
  datePublished: string;
  dateModified: string;
}) {
  const url = `${SITE_URL}/guides/${opts.slug}`;
  const org = { '@id': '#organization' };
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: opts.faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.q,
        acceptedAnswer: { '@type': 'Answer', text: faq.a },
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE_URL}/guides` },
        { '@type': 'ListItem', position: 3, name: opts.shortTitle, item: url },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: opts.title,
      description: opts.description,
      image: `${SITE_URL}/optimized/og-image.webp`,
      inLanguage: 'en',
      author: org,
      publisher: org,
      datePublished: opts.datePublished,
      dateModified: opts.dateModified,
      mainEntityOfPage: url,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': url,
      url,
      name: `${opts.title} | I Love Islam`,
      description: opts.description,
      inLanguage: 'en',
      datePublished: opts.datePublished,
      dateModified: opts.dateModified,
    },
  ];
}

/** Serialise JSON-LD the way the Next.js docs recommend. */
export function jsonLdHtml(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
