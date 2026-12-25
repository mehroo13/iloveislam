// app/hifz/lib/features-registry.ts — central feature registry (website).
//
// Single source of truth for the Features directory (/features and the
// Dashboard overlay's Features tab). Register a new feature ONCE here
// and it appears in its category and in search. Only genuine, working
// website features are listed — no fake cards, no Android-only items,
// no removed tools (prayer times/qibla/zakat etc. were removed in the
// rebuild and redirect away; they are deliberately absent).
//
// Website-only: this registry and the Features tab live in the website
// codebase; the shipped Android build 2.0 (59) is not modified by it.

export type FeatureCategory =
  | 'reading'
  | 'recitation'
  | 'memorisation'
  | 'revision'
  | 'study'
  | 'progress'
  | 'community'
  | 'personalisation';

export interface FeatureEntry {
  id: string;
  /** i18n key for the title (existing keys reused where wording matches). */
  titleKey: string;
  /** i18n key for the one-line description. */
  descKey: string;
  category: FeatureCategory;
  /** OutlineIcon name (HifzShared). */
  icon: string;
  /** FeatureChip jewel tone. */
  tone: string;
  /** Real working destination. */
  href: string;
  /** Extra search terms: synonyms, alternate spellings, Arabic/Urdu. */
  keywords: string;
  /** 'guest' = works without an account (everything here is guest-first). */
  access: 'guest';
  platforms: 'web';
}

export const FEATURE_CATEGORIES: { id: FeatureCategory; key: string }[] = [
  { id: 'reading', key: 'feat.cat.reading' },
  { id: 'recitation', key: 'feat.cat.recitation' },
  { id: 'memorisation', key: 'feat.cat.memorisation' },
  { id: 'revision', key: 'feat.cat.revision' },
  { id: 'study', key: 'feat.cat.study' },
  { id: 'progress', key: 'feat.cat.progress' },
  { id: 'community', key: 'feat.cat.community' },
  { id: 'personalisation', key: 'feat.cat.personalisation' },
];

const f = (
  id: string,
  titleKey: string,
  category: FeatureCategory,
  icon: string,
  tone: string,
  href: string,
  keywords: string,
): FeatureEntry => ({
  id,
  titleKey,
  descKey: `feat.desc.${id}`,
  category,
  icon,
  tone,
  href,
  keywords,
  access: 'guest',
  platforms: 'web',
});

export const FEATURES_REGISTRY: FeatureEntry[] = [
  // A — Quran reading
  f('mushaf', 'dash.feat.mushaf', 'reading', 'mosque', 'emerald', '/hifz/mushaf', 'mushaf printed page edition madani indopak مصحف قرآن صفحہ'),
  f('surahs', 'feat.title.surahs', 'reading', 'book', 'teal', '/hifz', 'read quran surah index juz translation transliteration reciter audio سورہ قرآن'),
  f('search', 'nav.search', 'reading', 'search', 'sapphire', '/hifz/search', 'search find ayah verse word تلاش بحث'),
  f('bookmarks', 'dash.feat.bookmarks', 'reading', 'bookmark', 'violet', '/hifz/bookmarks', 'bookmark saved favourite نشان'),
  f('juzAmma', 'dash.feat.juzAmma', 'reading', 'book', 'turquoise', '/hifz/juz-amma', 'juz amma 30 short surahs جزء عم'),
  f('ayatKursi', 'feat.title.ayatKursi', 'reading', 'book', 'gold', '/hifz/ayat-al-kursi', 'ayat al kursi 2:255 throne آیت الکرسی'),
  f('setup', 'feat.title.setup', 'reading', 'book', 'violet', '/hifz/setup', 'mushaf layout edition font script lines flow ترتیب'),
  f('audio', 'dash.feat.audio', 'reading', 'headphones', 'turquoise', '/hifz/practice?tool=audio', 'offline audio packs reciter download listen آڈیو'),
  // B — Recitation and AI
  f('recite', 'dash.feat.recite', 'recitation', 'mic', 'emerald', '/hifz/recite', 'mic microphone recitation coach ai word by word tracking mistake detection تلاوت مائیک'),
  f('voice', 'dash.feat.voice', 'recitation', 'mic', 'sapphire', '/hifz/practice?tool=voice', 'voice search speak find ayah آواز تلاش'),
  f('talqin', 'dash.feat.talqin', 'recitation', 'headphones', 'emerald', '/hifz/practice?tool=talqin', 'listen repeat talqin echo تلقین'),
  // C — Memorisation and Hifz
  f('memorize', 'nav.memorize', 'memorisation', 'book', 'teal', '/hifz/memorize', 'memorise memorize memorisation memorization hifz hifdh hide reveal hidden حفظ یاد'),
  f('test', 'dash.feat.test', 'memorisation', 'pencil', 'violet', '/hifz/test', 'test testing mode exam check امتحان'),
  f('daily', 'dash.feat.daily', 'memorisation', 'calendar', 'emerald', '/hifz/practice?tool=daily', 'daily hifz sabaq sabqi manzil سبق سبقی منزل روزانہ'),
  // D — Revision and retention
  f('reminders', 'dash.feat.reminders', 'revision', 'calendar', 'gold', '/hifz/practice?tool=reminders', 'revision murajaah murajah spaced repetition schedule دہرائی مراجعہ'),
  f('weak', 'dash.feat.weak', 'revision', 'alert', 'rose', '/hifz/practice?tool=weak', 'weak words ayahs forgotten drills کمزور'),
  f('mistakes', 'mistakes.title', 'revision', 'alert', 'rose', '/hifz/mistakes', 'mistakes errors history correction غلطیاں'),
  f('map', 'dash.feat.map', 'revision', 'chart', 'teal', '/hifz/practice?tool=map', 'mistake map memory map heatmap نقشہ'),
  f('mutashabihat', 'dash.feat.mutashabihat', 'revision', 'book', 'violet', '/hifz/practice?tool=mutashabihat', 'similar verses mutashabihat متشابہات'),
  // E — Quran study
  f('meanings', 'dash.feat.meanings', 'study', 'search', 'sapphire', '/hifz/practice?tool=meanings', 'word meanings word by word translation معنی ترجمہ'),
  f('guides', 'feat.title.guides', 'study', 'book', 'gold', '/guides', 'guides learn tajweed tafsir tafseer study resources رہنمائی تجوید تفسیر'),
  f('tajweed', 'feat.title.tajweed', 'study', 'book', 'violet', '/guides/tajweed', 'tajweed rules colours colors pronunciation تجوید'),
  // F — Progress and planning
  f('progress', 'dash.feat.progress', 'progress', 'chart', 'teal', '/hifz/my-progress', 'progress statistics streak calendar report پیش رفت'),
  f('goals', 'rb.dash.tabGoals', 'progress', 'target', 'gold', '/hifz/goals', 'goals daily weekly target اہداف'),
  f('plans', 'dash.feat.plans', 'progress', 'calendar', 'sapphire', '/hifz/plans', 'plans memorisation plan 7 day 30 day planner منصوبہ'),
  f('challenges', 'dash.feat.challenges', 'progress', 'trophy', 'rose', '/hifz/challenges', 'challenges achievements badges چیلنج'),
  f('milestones', 'dash.feat.milestones', 'progress', 'trophy', 'gold', '/hifz/practice?tool=milestones', 'milestones cards achievements سنگ میل'),
  f('ramadan', 'dash.feat.ramadan', 'progress', 'calendar', 'emerald', '/hifz/practice?tool=ramadan', 'ramadan fasting khatm رمضان'),
  // G — Teachers and community
  f('family', 'dash.feat.family', 'community', 'trophy', 'teal', '/hifz/practice?tool=family', 'family share code خاندان'),
  f('leagues', 'dash.feat.leagues', 'community', 'trophy', 'rose', '/hifz/practice?tool=leagues', 'leagues friends leaderboard groups لیگ'),
  // I — Personalisation and data
  f('settings', 'dash.feat.settings', 'personalisation', 'gear', 'emerald', '/hifz/settings', 'settings language theme appearance reading preferences ترتیبات زبان'),
  f('account', 'feat.title.account', 'personalisation', 'gear', 'sapphire', '/hifz/settings/account', 'account backup restore sign in اکاؤنٹ بیک اپ'),
  f('data', 'feat.title.data', 'personalisation', 'gear', 'violet', '/hifz/settings/data', 'data backup restore export download management ڈیٹا'),
  f('microphone', 'feat.title.microphone', 'personalisation', 'mic', 'rose', '/hifz/settings/microphone', 'microphone mic settings permission مائیکروفون'),
];

/** Normalise for search: lowercase, strip diacritics, unify spellings. */
export function normaliseSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/memorization/g, 'memorisation')
    .replace(/hifdh/g, 'hifz')
    .replace(/murajah/g, 'murajaah')
    .replace(/tafseer/g, 'tafsir')
    .trim();
}

export function searchFeatures(
  query: string,
  resolve: (key: string) => string,
): FeatureEntry[] {
  const q = normaliseSearch(query);
  if (!q) return FEATURES_REGISTRY;
  const terms = q.split(/\s+/);
  return FEATURES_REGISTRY.filter((entry) => {
    const hay = normaliseSearch(
      `${resolve(entry.titleKey)} ${resolve(entry.descKey)} ${entry.keywords} ${entry.id}`,
    );
    return terms.every((term) => hay.includes(term));
  });
}
