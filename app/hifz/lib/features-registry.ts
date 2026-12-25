// app/hifz/lib/features-registry.ts — central feature registry (website).
//
// Single source of truth for the Features directory (/features and the
// Dashboard overlay's Features tab): rendering, category filters,
// search and the displayed count all derive from this list, so the
// count can never disagree with the cards on screen again (the old
// directory hard-coded Recitation Studio + Teacher & lessons outside
// the registry: 36 visible cards, "34 features", both unsearchable).
//
// Two entry kinds:
//  - visibility 'card'   — shown in the directory by default.
//  - visibility 'search' — nested controls / settings sections that
//    would bloat the directory as cards; they appear when searched.
// Only genuine, working website features. No fake cards, no
// Android-only items, no removed tools (prayer times/qibla/zakat etc.
// redirect away), no destructive actions (delete/clear stay inside
// their protected settings pages), no internal diagnostics.
//
// Website-only: the shipped Android build 2.0 (59) is not modified.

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
  titleKey: string;
  descKey: string;
  category: FeatureCategory;
  icon: string;
  tone: string;
  /** Real working destination (route, studio/tafsir deep link,
   *  settings section, or dashboard tab). */
  href: string;
  kind: 'route' | 'studio' | 'tafsir' | 'settings' | 'dashboard';
  visibility: 'card' | 'search';
  keywords: string;
  priority: number;
  access: 'guest';
  platforms: 'web';
}

export const FEATURE_CATEGORIES: { id: FeatureCategory; key: string; filterKey: string }[] = [
  { id: 'reading', key: 'feat.cat.reading', filterKey: 'feat.filter.reading' },
  { id: 'recitation', key: 'feat.cat.recitation', filterKey: 'feat.filter.recitation' },
  { id: 'memorisation', key: 'feat.cat.memorisation', filterKey: 'feat.filter.memorisation' },
  { id: 'revision', key: 'feat.cat.revision', filterKey: 'feat.filter.revision' },
  { id: 'study', key: 'feat.cat.study', filterKey: 'feat.filter.study' },
  { id: 'progress', key: 'feat.cat.progress', filterKey: 'feat.filter.progress' },
  { id: 'community', key: 'feat.cat.community', filterKey: 'feat.filter.community' },
  { id: 'personalisation', key: 'feat.cat.personalisation', filterKey: 'feat.filter.settings' },
];

type Opts = { kind?: FeatureEntry['kind']; descKey?: string; priority?: number };
const make = (visibility: 'card' | 'search') => (
  id: string, titleKey: string, category: FeatureCategory, icon: string,
  tone: string, href: string, keywords: string, opts: Opts = {},
): FeatureEntry => ({
  id, titleKey, descKey: opts.descKey ?? `feat.desc.${id}`, category, icon, tone,
  href, kind: opts.kind ?? 'route', visibility, keywords, priority: opts.priority ?? 0,
  access: 'guest', platforms: 'web',
});
const f = make('card');
const a = make('search');

const studio = (tab: string, extra = '') => `/hifz/practice?tool=studio&tab=${tab}${extra}`;
const settings = (screen: string) => `/hifz/settings?screen=${screen}`;
const dashTab = (tab: string) => `/?dashboard=1&tab=${tab}`;

export const FEATURES_REGISTRY: FeatureEntry[] = [
  // A — Quran reading
  f('mushaf', 'dash.feat.mushaf', 'reading', 'mosque', 'emerald', '/hifz/mushaf', 'mushaf printed page edition madani indopak read quran مصحف قرآن صفحہ'),
  f('surahs', 'feat.title.surahs', 'reading', 'book', 'teal', '/hifz', 'read quran surah index juz translation transliteration reciter audio سورہ قرآن'),
  f('search', 'nav.search', 'reading', 'search', 'sapphire', '/hifz/search', 'search find ayah verse word تلاش بحث'),
  f('bookmarks', 'dash.feat.bookmarks', 'reading', 'bookmark', 'violet', '/hifz/bookmarks', 'bookmark saved favourite نشان'),
  f('juzAmma', 'dash.feat.juzAmma', 'reading', 'book', 'turquoise', '/hifz/juz-amma', 'juz amma 30 short surahs جزء عم'),
  f('ayatKursi', 'feat.title.ayatKursi', 'reading', 'book', 'gold', '/hifz/ayat-al-kursi', 'ayat al kursi 2:255 throne آیت الکرسی'),
  f('setup', 'feat.title.setup', 'reading', 'book', 'violet', '/hifz/setup', 'mushaf layout edition font script lines flow ترتیب'),
  f('audio', 'dash.feat.audio', 'reading', 'headphones', 'turquoise', '/hifz/practice?tool=audio', 'offline audio packs reciter download listen آڈیو'),
  // B — Recitation and AI
  f('recite', 'dash.feat.recite', 'recitation', 'mic', 'emerald', '/hifz/recite', 'mic microphone recitation coach ai word by word tracking mistake detection تلاوت مائیک', { priority: 120 }),
  f('studio', 'studio.coach', 'recitation', 'mic', 'violet', studio('settings'), 'studio recitation studio coach hints planner recall pronunciation اسٹوڈیو', { kind: 'studio', priority: 25 }),
  f('voice', 'dash.feat.voice', 'recitation', 'mic', 'sapphire', '/hifz/practice?tool=voice', 'voice search speak find ayah آواز تلاش'),
  f('talqin', 'dash.feat.talqin', 'recitation', 'headphones', 'emerald', '/hifz/practice?tool=talqin', 'listen repeat talqin echo تلقین'),
  f('pronunciation', 'feat.title.pronunciation', 'recitation', 'mic', 'rose', studio('settings', '&mode=pronunciation'), 'pronunciation beta tajweed sounds makhraj تلفظ', { kind: 'studio' }),
  // C — Memorisation and Hifz
  f('memorize', 'nav.memorize', 'memorisation', 'book', 'teal', '/hifz/memorize', 'memorise memorize memorisation memorization hifz hifdh hide reveal hidden حفظ یاد'),
  f('test', 'dash.feat.test', 'memorisation', 'pencil', 'violet', '/hifz/test', 'test testing mode exam check امتحان'),
  f('daily', 'dash.feat.daily', 'memorisation', 'calendar', 'emerald', '/hifz/practice?tool=daily', 'daily hifz sabaq sabqi manzil سبق سبقی منزل روزانہ'),
  // D — Revision and retention
  f('smartRevision', 'feat.title.smartRevision', 'revision', 'target', 'emerald', studio('revision'), 'fsrs smart revision personalised personalized spaced repetition due ayahs murajaah murajahah دہرائی', { kind: 'studio', priority: 25 }),
  f('recall', 'studio.recallMap', 'revision', 'chart', 'sapphire', studio('recall'), 'recall map memory map forgotten weak ayahs یاد نقشہ', { kind: 'studio', priority: 25 }),
  f('reminders', 'dash.feat.reminders', 'revision', 'calendar', 'gold', '/hifz/practice?tool=reminders', 'revision murajaah murajah spaced repetition schedule دہرائی مراجعہ'),
  f('weak', 'dash.feat.weak', 'revision', 'alert', 'rose', '/hifz/practice?tool=weak', 'weak words ayahs forgotten drills کمزور'),
  f('mistakes', 'mistakes.title', 'revision', 'alert', 'rose', '/hifz/mistakes', 'mistakes errors history correction غلطیاں'),
  f('map', 'dash.feat.map', 'revision', 'chart', 'teal', '/hifz/practice?tool=map', 'mistake map memory map heatmap نقشہ'),
  f('mutashabihat', 'dash.feat.mutashabihat', 'revision', 'book', 'violet', '/hifz/practice?tool=mutashabihat', 'similar verses mutashabihat متشابہات'),
  // E — Quran study (Tafsir prominent, reusing the existing engine)
  f('readTafsir', 'feat.title.readTafsir', 'study', 'book', 'emerald', '/hifz/practice?tool=tafsir&mode=read', 'tafsir tafseer commentary ibn kathir ibn katheer read explanation تفسیر', { kind: 'tafsir', priority: 35 }),
  f('compareTafsir', 'studio.compare', 'study', 'book', 'sapphire', '/hifz/practice?tool=tafsir&mode=compare', 'compare tafsir tafseer commentary source a source b ibn kathir موازنہ تفسیر', { kind: 'tafsir', priority: 20 }),
  f('savedTafsir', 'feat.title.savedTafsir', 'study', 'bookmark', 'gold', '/hifz/practice?tool=tafsir&mode=saved', 'saved tafsir notes bookmarks commentary offline library محفوظ تفسیر', { kind: 'tafsir' }),
  f('translation', 'feat.title.translation', 'study', 'book', 'teal', settings('translations'), 'translation translations download language meaning ترجمہ', { kind: 'settings' }),
  f('meanings', 'dash.feat.meanings', 'study', 'search', 'sapphire', '/hifz/practice?tool=meanings', 'word meanings word by word translation معنی ترجمہ'),
  f('tafsirLibrary', 'feat.title.tafsirLibrary', 'study', 'book', 'violet', settings('tafsir'), 'tafsir sources library download offline ibn kathir maarif tazkirul تفسیر', { kind: 'settings' }),
  f('guides', 'feat.title.guides', 'study', 'book', 'gold', '/guides', 'guides learn study resources رہنمائی'),
  f('tajweed', 'feat.title.tajweed', 'study', 'book', 'violet', '/guides/tajweed', 'tajweed rules colours colors pronunciation تجوید'),
  // F — Progress and planning
  f('progress', 'dash.feat.progress', 'progress', 'chart', 'teal', '/hifz/my-progress', 'progress statistics streak calendar report history پیش رفت'),
  f('planner', 'feat.title.planner', 'progress', 'calendar', 'emerald', studio('planner'), 'practice planner practice plan daily plan schedule منصوبہ', { kind: 'studio', priority: 25 }),
  f('goals', 'rb.dash.tabGoals', 'progress', 'target', 'gold', '/hifz/goals', 'goals daily weekly target اہداف'),
  f('plans', 'dash.feat.plans', 'progress', 'calendar', 'sapphire', '/hifz/plans', 'plans memorisation plan 7 day 30 day منصوبہ'),
  f('challenges', 'dash.feat.challenges', 'progress', 'trophy', 'rose', '/hifz/challenges', 'challenges achievements badges چیلنج'),
  f('milestones', 'dash.feat.milestones', 'progress', 'trophy', 'gold', '/hifz/practice?tool=milestones', 'milestones cards achievements badges سنگ میل'),
  f('ramadan', 'dash.feat.ramadan', 'progress', 'calendar', 'emerald', '/hifz/practice?tool=ramadan', 'ramadan fasting khatm رمضان'),
  // G — Teachers and community
  f('lessons', 'lesson.title', 'community', 'book', 'gold', studio('lessons'), 'teacher lessons lesson code feedback saved lessons استاد سبق', { kind: 'studio', priority: 25 }),
  f('leaderboard', 'dash.globalLeaderboard', 'community', 'trophy', 'sapphire', dashTab('Community'), 'leaderboard global group engagement completions ranking لیڈر بورڈ', { kind: 'dashboard' }),
  f('family', 'dash.feat.family', 'community', 'trophy', 'teal', '/hifz/practice?tool=family', 'family share code خاندان'),
  f('leagues', 'dash.feat.leagues', 'community', 'trophy', 'rose', '/hifz/practice?tool=leagues', 'leagues friends leaderboard groups لیگ'),
  // H — Personalisation and data
  f('settings', 'dash.feat.settings', 'personalisation', 'gear', 'emerald', '/hifz/settings', 'settings language theme appearance reading preferences ترتیبات زبان'),
  f('account', 'feat.title.account', 'personalisation', 'gear', 'sapphire', '/hifz/settings/account', 'account backup restore sign in اکاؤنٹ بیک اپ'),
  f('data', 'feat.title.data', 'personalisation', 'gear', 'violet', '/hifz/settings/data', 'data backup restore export import download management encrypted password ڈیٹا'),
  f('microphone', 'feat.title.microphone', 'personalisation', 'mic', 'rose', '/hifz/settings/microphone', 'microphone mic settings permission browser مائیکروفون'),

  /* ---- Searchable nested actions (not default cards) ---- */
  // Recitation nested
  a('review', 'feat.title.review', 'recitation', 'check', 'teal', studio('review'), 'recitation review session review recording review previous take history جائزہ', { kind: 'studio', descKey: 'feat.desc.studio' }),
  a('followAlong', 'studio.follow', 'recitation', 'headphones', 'teal', studio('settings', '&mode=follow'), 'follow along tracking listen recite', { kind: 'studio', descKey: 'feat.desc.studio' }),
  a('checkMic', 'studio.test', 'recitation', 'mic', 'rose', studio('settings'), 'check microphone mic test calibration volume noise', { kind: 'studio', descKey: 'feat.desc.microphone', priority: 25 }),
  a('recitationSettings', 'set.recitation', 'recitation', 'gear', 'emerald', settings('recitation'), 'recitation settings model lite full automatic mistake detection', { kind: 'settings', descKey: 'feat.desc.settings' }),
  a('listeningSettings', 'set.listening', 'recitation', 'headphones', 'teal', settings('listening'), 'listening settings reciter speed play', { kind: 'settings', descKey: 'feat.desc.settings' }),
  a('reciters', 'set.recitersRow', 'recitation', 'headphones', 'sapphire', settings('reciters'), 'reciters download voices listen', { kind: 'settings', descKey: 'feat.desc.audio' }),
  // Memorisation nested
  a('hiddenMushaf', 'set.hiddenVersesRow', 'memorisation', 'eye', 'violet', settings('hiddenVerses'), 'hidden mushaf hide verses hide all words every other word first word first letter reveal hints', { kind: 'settings', descKey: 'feat.desc.memorize' }),
  a('hints', 'studio.hint', 'memorisation', 'eye', 'gold', studio('settings'), 'intelligent hints first word first letter selected words weak words practice', { kind: 'studio', descKey: 'feat.desc.studio' }),
  a('memorizationGoal', 'dash.memorizationGoal', 'memorisation', 'target', 'gold', dashTab('Memorization'), 'memorisation memorization goal review goal target', { kind: 'dashboard', descKey: 'feat.desc.goals' }),
  // Revision nested
  a('dueAyahs', 'feat.title.dueAyahs', 'revision', 'calendar', 'emerald', studio('revision'), 'due ayahs revision queue personalised revision fsrs', { kind: 'studio', descKey: 'feat.desc.smartRevision' }),
  a('mistakeReview', 'feat.title.mistakeReview', 'revision', 'alert', 'rose', '/hifz/mistakes', 'mistake review history weak ayah revision', { descKey: 'feat.desc.mistakes' }),
  // Progress nested
  a('sessionHistory', 'set.sessionHistory', 'progress', 'clock', 'sapphire', dashTab('Activity'), 'session history recent sessions activity weekly statistics', { kind: 'dashboard', descKey: 'feat.desc.progress', priority: 25 }),
  a('weeklyActivity', 'feat.title.weeklyActivity', 'progress', 'chart', 'teal', dashTab('Activity'), 'weekly activity streak statistics badges achievements', { kind: 'dashboard', descKey: 'feat.desc.progress' }),
  a('achievements', 'feat.title.achievements', 'progress', 'trophy', 'gold', dashTab('Activity'), 'badges achievements streak statistics', { kind: 'dashboard', descKey: 'feat.desc.milestones' }),
  // Community nested
  a('groups', 'feat.title.groups', 'community', 'trophy', 'teal', dashTab('Community'), 'my groups join group create group community', { kind: 'dashboard', descKey: 'feat.desc.leagues' }),
  a('joinGroup', 'dash.joinGroup', 'community', 'trophy', 'teal', dashTab('Community'), 'join a group group code', { kind: 'dashboard', descKey: 'feat.desc.leagues' }),
  a('createGroup', 'dash.createGroup', 'community', 'trophy', 'gold', dashTab('Community'), 'create a group share code', { kind: 'dashboard', descKey: 'feat.desc.leagues' }),
  a('savedLessons', 'lesson.saved', 'community', 'book', 'gold', studio('lessons'), 'saved lessons teacher feedback lesson code', { kind: 'studio', descKey: 'feat.desc.lessons' }),
  // Settings sections (exact section, never destructive actions)
  a('language', 'set.language', 'personalisation', 'gear', 'emerald', settings('language'), 'language interface urdu arabic english زبان', { kind: 'settings', descKey: 'feat.desc.settings' }),
  a('theme', 'set.theme', 'personalisation', 'eye', 'violet', settings('theme'), 'theme appearance dark mode light sepia display', { kind: 'settings', descKey: 'feat.desc.settings' }),
  a('displayPerf', 'studio.displayPerf', 'personalisation', 'gear', 'sapphire', studio('settings'), 'display performance battery reduce motion high contrast accessibility', { kind: 'studio', descKey: 'feat.desc.settings' }),
  a('readingPrefs', 'set.mushafLayoutRow', 'personalisation', 'book', 'teal', settings('mushafLayout'), 'reading preferences mushaf layout font page flow continuous one page', { kind: 'settings', descKey: 'feat.desc.setup' }),
  a('marking', 'set.markingRow', 'personalisation', 'pencil', 'rose', settings('marking'), 'marking tajweed colours colors similar phrases mistake history', { kind: 'settings', descKey: 'feat.desc.settings' }),
  a('aiPersonalisation', 'learn.personalisation', 'personalisation', 'target', 'emerald', settings('aiPersonalisation'), 'ai personalisation personalization fsrs smart revision scheduler', { kind: 'settings', descKey: 'feat.desc.smartRevision' }),
  a('notifications', 'set.reminders', 'personalisation', 'calendar', 'gold', settings('reminders'), 'notifications reminders streak reminder', { kind: 'settings', descKey: 'feat.desc.reminders' }),
  a('soundsHaptics', 'set.secSounds', 'personalisation', 'headphones', 'teal', settings('mistakeFeedback'), 'sounds haptics vibration mistake feedback session start stop', { kind: 'settings', descKey: 'feat.desc.settings' }),
  a('downloads', 'set.manageDownloads', 'personalisation', 'headphones', 'turquoise', settings('reciters'), 'download management offline downloads storage reciters translations tafsir', { kind: 'settings', descKey: 'feat.desc.audio' }),
  a('encryptedBackup', 'studio.vault', 'personalisation', 'gear', 'violet', '/hifz/settings/data#vault', 'encrypted backup password restore export import', { descKey: 'feat.desc.data' }),
  a('dataUsage', 'set.dataUsage', 'personalisation', 'gear', 'sapphire', settings('dataUsage'), 'data usage wifi mobile download over', { kind: 'settings', descKey: 'feat.desc.data' }),
  a('privacy', 'consent.privacyPolicy', 'personalisation', 'gear', 'emerald', '/privacy', 'privacy policy consent data', { descKey: 'feat.desc.data' }),
  a('credits', 'set.creditsRow', 'personalisation', 'book', 'gold', settings('credits'), 'credits licences attribution about', { kind: 'settings', descKey: 'feat.desc.settings' }),
];

export const FEATURE_CARDS = FEATURES_REGISTRY.filter((e) => e.visibility === 'card');

/** Normalise for search: case, diacritics, punctuation, spellings.
 *  Search-only — canonical Quran text is never touched. */
export function normaliseSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[-_/&'’.,:;()]+/g, ' ')
    .replace(/memorization/g, 'memorisation')
    .replace(/personalization/g, 'personalisation')
    .replace(/hifdh/g, 'hifz')
    .replace(/murajahah|murajah/g, 'murajaah')
    .replace(/tafseer/g, 'tafsir')
    .replace(/katheer/g, 'kathir')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ranked local search over cards + nested actions. Exact title
 *  matches first, then title-prefix, keyword, description/category.
 *  Empty query returns the default cards only. */
export function searchFeatures(
  query: string,
  resolve: (key: string) => string,
): FeatureEntry[] {
  const q = normaliseSearch(query);
  if (!q) return FEATURE_CARDS;
  const terms = q.split(' ');
  const catKey = new Map(FEATURE_CATEGORIES.map((c) => [c.id, c.key]));
  const scored: { entry: FeatureEntry; score: number; order: number }[] = [];
  FEATURES_REGISTRY.forEach((entry, order) => {
    const title = normaliseSearch(resolve(entry.titleKey));
    const desc = normaliseSearch(resolve(entry.descKey));
    const cat = normaliseSearch(resolve(catKey.get(entry.category) ?? ''));
    const keys = normaliseSearch(`${entry.keywords} ${entry.id}`);
    const hay = `${title} ${desc} ${cat} ${keys}`;
    if (!terms.every((term) => hay.includes(term))) return;
    let score = 0;
    if (title === q) score += 100;
    else if (title.startsWith(q)) score += 80;
    else if (title.includes(q)) score += 60;
    if (keys.includes(q)) score += 40;
    if (desc.includes(q)) score += 15;
    if (cat.includes(q)) score += 10;
    if (entry.visibility === 'card') score += 5;
    score += entry.priority;
    scored.push({ entry, score, order });
  });
  return scored
    .sort((x, y) => y.score - x.score || x.order - y.order)
    .map((s) => s.entry);
}
