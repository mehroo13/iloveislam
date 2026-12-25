import { T, GuideLabel } from '../hifz/components/LocalizedText';
// app/guides/page.tsx — Guides index (2026-11-28). Small hub listing
// the four SEO guide pages; also the target of the guides' breadcrumb
// "Guides" link. Original blurbs only — no copied text.
import type { Metadata } from 'next';
import Link from 'next/link';
import TrustShell from '../components/TrustShell';
import { SITE_URL, ogTwitter } from '../hifz/lib/fetch';
import { GUIDES, jsonLdHtml } from './guide-shared';
import { BLOG_ARTICLES } from '../blog/articles';

const TITLE = 'Quran Guides — Learn & Memorise the Quran';
const DESCRIPTION =
  'Guides to learning and memorizing the Quran online: how to memorize step by step, how the AI recitation checker works, and how to learn in your browser.';

export const metadata: Metadata = {
  title: `${TITLE} | I Love Islam`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/guides` },
  ...ogTwitter(`${TITLE} | I Love Islam`, DESCRIPTION, `${SITE_URL}/guides`),
};

export default function GuidesIndex() {
  // 2026-12-03 (SEO audit, finding 19 residual): the guides index had
  // only a BreadcrumbList — no WebPage node. Head-only, no visible change.
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE_URL}/guides` },
    ],
  };
  const webPageLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${SITE_URL}/guides`,
    url: `${SITE_URL}/guides`,
    name: `${TITLE} | I Love Islam`,
    description: DESCRIPTION,
    inLanguage: 'en',
  };
  return (
    <TrustShell title="Quran Guides">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml([breadcrumbLd, webPageLd]) }}
      />
      <div className="space-y-4">
        <nav aria-label="Breadcrumb" className="mb-4">
          <ol className="flex flex-wrap items-center gap-1.5 text-sm text-[#6B7280]">
            <li>
              <Link href="/" className="hover:text-[#111827] hover:underline">
                <T k="nav.home"/>
              </Link>
            </li>
            <li aria-hidden="true">›</li>
            <li aria-current="page" className="font-medium text-[#111827]">
              <T k="deep.guides"/>
            </li>
          </ol>
        </nav>
        <div lang="en" dir="ltr" className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <p className="text-sm leading-relaxed text-[#6B7280]">
            Short, practical guides to learning and memorizing the Quran with the AI
            coach on this site — the whole Quran included, free with no sign-up.
          </p>
        </div>
        {GUIDES.map((g,i) => (
          <div
            key={g.slug}
            className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
          >
            <h2 className="text-lg font-bold">
              <Link href={`/guides/${g.slug}`} className="hover:underline">
                <GuideLabel title={g.title} index={i}/>
              </Link>
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#6B7280]"><GuideLabel title={g.title} description={g.blurb} index={i}/></p>
          </div>
        ))}
        {/* Restored articles (2026-12-25): crawlable links to the five
            blog articles brought back at their original URLs — see
            app/blog/articles.ts. Kept here, not on the homepage. */}
        <div
          lang="en"
          dir="ltr"
          className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
        >
          <h2 className="text-lg font-bold">More articles</h2>
          <ul className="mt-3 space-y-3">
            {BLOG_ARTICLES.map((a) => (
              <li key={a.slug} className="text-sm leading-relaxed">
                <Link href={`/blog/${a.slug}`} className="font-bold text-[#111827] hover:underline">
                  {a.title}
                </Link>
                <span className="text-[#6B7280]"> — {a.excerpt}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 text-center shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <Link
            href="/hifz/recite"
            className="inline-block rounded-full bg-[#102E26] px-5 py-3 text-sm font-bold text-white hover:opacity-90"
          >
            <T k="common.startReciting"/>
          </Link>
          <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">
            <Link href="/hifz" className="font-bold text-[#111827] hover:underline">
              <T k="trust.hifzHub"/>
            </Link>
          </p>
        </div>
      </div>
    </TrustShell>
  );
}
