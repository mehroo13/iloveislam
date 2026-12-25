// app/blog/[slug]/page.tsx — the five restored blog articles
// (2026-12-25, preview; see app/blog/articles.ts for why these five and
// where the text came from). Rendered in the current site design:
// TrustShell + white cards, exactly like app/guides. Only the five
// restored slugs exist; every other /blog/* URL is permanently
// redirected to /guides in next.config.ts before routing, and an
// unknown slug that still reaches this page (e.g. the static export,
// where redirects do not run) is sent to /guides the same way.
import type { Metadata } from 'next';
import Link from 'next/link';
import { permanentRedirect } from 'next/navigation';
import TrustShell from '../../components/TrustShell';
import { SITE_URL } from '../../hifz/lib/fetch';
import { GuideBreadcrumb, GuideByline, jsonLdHtml } from '../../guides/guide-shared';
import { BLOG_ARTICLES, BLOG_RESTORED_DATE, getBlogArticle } from '../articles';
import '../blog-article.css';

export function generateStaticParams() {
  return BLOG_ARTICLES.map((a) => ({ slug: a.slug }));
}

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const article = getBlogArticle(slug);
  if (!article) {
    return { title: 'Guides | I Love Islam', robots: { index: false, follow: false } };
  }
  const url = `${SITE_URL}/blog/${article.slug}`;
  const title = `${article.title} | I Love Islam`;
  return {
    title,
    description: article.excerpt,
    alternates: { canonical: url },
    openGraph: {
      title,
      description: article.excerpt,
      url,
      siteName: 'I Love Islam',
      type: 'article',
      publishedTime: article.date,
      modifiedTime: BLOG_RESTORED_DATE,
      images: [{ url: article.image, width: 1200, height: 630, alt: article.imageAlt }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: article.excerpt,
      images: [article.image],
    },
  };
}

const card =
  'rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]';

export default async function BlogArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const article = getBlogArticle(slug);
  // Non-restored old blog URLs go to the guides index, the closest live
  // equivalent — never a 404 and never the old blanket /hifz redirect.
  if (!article) permanentRedirect('/guides');

  const url = `${SITE_URL}/blog/${article.slug}`;
  const org = { '@id': '#organization' };
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: article.title,
      description: article.excerpt,
      image: `${SITE_URL}${article.image}`,
      inLanguage: 'en',
      author: org,
      publisher: org,
      datePublished: article.date,
      dateModified: BLOG_RESTORED_DATE,
      mainEntityOfPage: url,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE_URL}/guides` },
        { '@type': 'ListItem', position: 3, name: article.shortTitle, item: url },
      ],
    },
  ];
  const others = BLOG_ARTICLES.filter((a) => a.slug !== article.slug);

  return (
    <TrustShell title={article.shortTitle}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(jsonLd) }}
      />
      <div lang="en" dir="ltr">
        <GuideBreadcrumb current={article.shortTitle} />
        <GuideByline
          published={formatDate(article.date)}
          updated={formatDate(BLOG_RESTORED_DATE)}
        />
        <div className="space-y-4">
          <div className={card}>
            <p className="text-sm leading-relaxed text-[#6B7280]">{article.excerpt}</p>
            <p className="mt-2 text-xs text-[#6B7280]">
              {article.category} · {article.readTime}
            </p>
          </div>

          <div className={card}>
            {/* The restored article HTML (see app/blog/articles.ts).
                Scoped typography: app/blog/blog-article.css. */}
            <div
              className="blog-article"
              dangerouslySetInnerHTML={{ __html: article.content }}
            />
          </div>

          {article.disclaimer ? (
            <div className={card}>
              <h2 className="text-lg font-bold">Please note</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
                {article.disclaimer}
              </p>
            </div>
          ) : null}

          <div className={card}>
            <h2 className="text-lg font-bold">Related on this site</h2>
            <ul className="mt-3 space-y-2">
              {article.related.map((r) => (
                <li key={r.href} className="text-sm leading-relaxed">
                  <Link href={r.href} className="font-bold text-[#111827] hover:underline">
                    {r.label}
                  </Link>
                  <span className="text-[#6B7280]"> — {r.blurb}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className={card}>
            <h2 className="text-lg font-bold">More articles</h2>
            <ul className="mt-3 space-y-2">
              {others.map((a) => (
                <li key={a.slug} className="text-sm leading-relaxed">
                  <Link
                    href={`/blog/${a.slug}`}
                    className="font-bold text-[#111827] hover:underline"
                  >
                    {a.title}
                  </Link>
                </li>
              ))}
              <li className="text-sm leading-relaxed">
                <Link href="/guides" className="font-bold text-[#111827] hover:underline">
                  Quran Guides
                </Link>
                <span className="text-[#6B7280]">
                  {' '}— guides to learning and memorizing the Quran.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </TrustShell>
  );
}
