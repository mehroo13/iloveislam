// app/blog/articles.ts — restored blog articles (2026-12-25, preview).
//
// Search Console still sends real impressions to five retired blog URLs
// (Islamic New Year 2026 ~593, dua before sleeping ~479, halal food
// ingredients ~191, Islamic inheritance ~163, night recitation a stated
// priority), but every one of them was permanently redirected to /hifz —
// a topic mismatch that wastes the demand. Those five, and only those
// five, are restored at their original /blog/<slug> URLs with their
// original text, recovered from git history at commit 0224ba3
// (app/blog/content/*.ts there). No religious content was invented or
// rewritten; the only edits are listed in each content file's header
// (retired-tool promotion removed/retargeted, past 2026 dates put in
// the past tense, markdown leftovers converted to HTML, hero image
// added to the New Year article from the existing public/blog asset).
//
// Every other old /blog/* URL keeps redirecting — to /guides, the
// closest live equivalent, instead of /hifz (see next.config.ts).
// /qibla (520 impressions, position ~50.8) is deliberately NOT restored
// and NOT retargeted: there is no live equivalent, a qibla tool needs
// accuracy/maintenance the owner has not approved, so it keeps its
// /hifz redirect until he decides. That mismatch is documented, not
// hidden.
import { islamicNewYear2026 } from './content/islamic-new-year-2026';
import { duaBeforeSleeping } from './content/dua-before-sleeping';
import { halalFoodIngredientsGuide } from './content/halal-food-ingredients-guide';
import { inheritanceArticle } from './content/islamic-inheritance';
import { nightRecitationArticle } from './content/night-recitation-tool';

/** Date the five articles were restored (and their dead-tool/date
 *  edits made). This is the honest dateModified / sitemap lastmod. */
export const BLOG_RESTORED_DATE = '2026-12-25';

export interface BlogArticle {
  slug: string;
  title: string;
  /** Short visible title for the shell heading and breadcrumb. */
  shortTitle: string;
  excerpt: string;
  category: string;
  readTime: string;
  /** Original publication date from the old article. */
  date: string;
  /** Existing public/blog illustration, also the OG image. */
  image: string;
  imageAlt: string;
  content: string;
  /** Rulings articles carry a visible not-a-fatwa disclaimer. */
  disclaimer?: string;
  /** Crawlable links to relevant live guides/tools/surahs. */
  related: { href: string; label: string; blurb: string }[];
}

export const BLOG_ARTICLES: BlogArticle[] = [
  {
    ...islamicNewYear2026,
    shortTitle: 'Islamic New Year 2026',
    image: '/blog/islamic-new-year-2026.jpg',
    imageAlt: 'Islamic New Year 2026 and Muharram',
    related: [
      {
        href: '/hifz/at-tawbah',
        label: 'Surah At-Tawbah',
        blurb: 'Read the verse on the twelve months and the four sacred months (9:36).',
      },
      {
        href: '/guides/revision-murajahah',
        label: 'Revision (Murajahah)',
        blurb: 'Start the new Hijri year with a revision routine that sticks.',
      },
      {
        href: '/guides',
        label: 'Quran Guides',
        blurb: 'Guides to learning and memorizing the Quran on this site.',
      },
    ],
  },
  {
    ...duaBeforeSleeping,
    shortTitle: 'Dua Before Sleeping',
    image: '/blog/dua-before-sleeping.jpg',
    imageAlt: 'Dua before sleeping — night adhkar and bedtime prayers',
    related: [
      {
        href: '/blog/night-recitation-quran-before-sleep',
        label: 'Night Recitation Before Sleep',
        blurb: 'The surahs to recite or listen to before bed.',
      },
      {
        href: '/hifz/al-mulk',
        label: 'Surah Al-Mulk',
        blurb: 'Read and listen to Surah Al-Mulk (67), recited before sleep.',
      },
      {
        href: '/hifz/ayat-al-kursi',
        label: 'Ayat al-Kursi',
        blurb: 'Ayat al-Kursi (2:255) with translation, recited before sleeping.',
      },
      {
        href: '/guides/quran-for-kids',
        label: 'Quran for Kids',
        blurb: 'How children can start learning and memorizing the Quran.',
      },
    ],
  },
  {
    ...halalFoodIngredientsGuide,
    shortTitle: 'Halal Food Ingredients',
    image: '/blog/halal-food-ingredients-guide.jpg',
    imageAlt: 'Halal food ingredients guide — reading labels and E-numbers',
    disclaimer:
      'This article is general information about common ingredients, not a fatwa. ' +
      'Scholars differ on some of the doubtful (mashbooh) items listed here, and ' +
      'manufacturers change recipes — check the label, look for trusted halal ' +
      'certification, and ask a qualified scholar about anything you are unsure of.',
    related: [
      {
        href: '/hifz/al-baqarah',
        label: 'Surah Al-Baqarah',
        blurb: 'Read “eat from whatever is on earth that is lawful and good” (2:168) in context.',
      },
      {
        href: '/guides',
        label: 'Quran Guides',
        blurb: 'Guides to learning and memorizing the Quran on this site.',
      },
    ],
  },
  {
    ...inheritanceArticle,
    shortTitle: 'Islamic Inheritance (Mirath)',
    image: '/blog/islamic-inheritance.jpg',
    imageAlt: 'Islamic inheritance (mirath) — Quranic rules and fixed shares',
    disclaimer:
      'This article is general information about the Quranic shares, not a fatwa ' +
      'and not legal advice. Real estates involve debts, a will, and the law of ' +
      'the country you live in — take your own case to a qualified scholar and ' +
      'to a local legal adviser before distributing anything.',
    related: [
      {
        href: '/hifz/an-nisa',
        label: 'Surah An-Nisa',
        blurb: 'Read the inheritance verses (4:11-12 and 4:176) in full.',
      },
      {
        href: '/guides/learn-quran-online',
        label: 'Learn Quran Online',
        blurb: 'Read the Mushaf, listen to recitation, and understand with translation and tafsir.',
      },
    ],
  },
  {
    ...nightRecitationArticle,
    shortTitle: 'Night Recitation Before Sleep',
    image: '/blog/night-recitation-tool.jpg',
    imageAlt: 'Night recitation — Quranic surahs to listen to before sleep',
    related: [
      {
        href: '/blog/dua-before-sleeping-night-adhkar',
        label: 'Dua Before Sleeping',
        blurb: 'The complete night adhkar and bedtime prayers.',
      },
      {
        href: '/hifz/al-mulk',
        label: 'Surah Al-Mulk',
        blurb: 'Read and listen to Surah Al-Mulk (67) before sleep.',
      },
      {
        href: '/hifz/al-ikhlas',
        label: 'Surah Al-Ikhlas',
        blurb: 'One of the three Quls recited before sleeping.',
      },
      {
        href: '/guides/how-to-memorize-the-quran',
        label: 'How to Memorize the Quran',
        blurb: 'A step-by-step method: start small, listen first, revise every day.',
      },
    ],
  },
];

export function getBlogArticle(slug: string): BlogArticle | undefined {
  return BLOG_ARTICLES.find((a) => a.slug === slug);
}
