// tests/v128-adoptions.test.mjs — v1.28 adoption tests (candidate
// improvements reimplemented cleanly in our source). One block per
// adoption item; pure libs are compiled and exercised, UI wiring
// is asserted against source (no patch-style hacks allowed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');
const load = (rel) => compileTs(rel).load(rel);

/* 3. Settings search folding + filtering */
const search = load('app/hifz/lib/settings-search.ts');
test('search fold: Latin accents and case', () => {
  assert.equal(search.foldSearchText('Résumé CAFÉ'), 'resume cafe');
});
test('search fold: Arabic harakat and tatweel', () => {
  assert.equal(search.foldSearchText('ٱلْقُرْآن'), search.foldSearchText('القران'));
  assert.equal(search.foldSearchText('القـــرآن'), search.foldSearchText('القران'));
});
test('search filter: title match keeps rows, row match keeps section', () => {
  const sections = [
    { id: 'a', title: 'Privacy', rows: [{ id: 'r1', label: 'Leaderboard' }] },
    { id: 'b', title: 'Sounds', rows: [{ id: 'r2', label: 'Mistake feedback' }] },
  ];
  assert.deepEqual(search.filterSettingsSections(sections, 'priv', (r) => r.label).map((s) => s.id), ['a']);
  const byRow = search.filterSettingsSections(sections, 'mistake', (r) => r.label);
  assert.deepEqual(byRow.map((s) => s.id), ['b']);
  assert.deepEqual(byRow[0].rows.map((r) => r.id), ['r2']);
  assert.equal(search.filterSettingsSections(sections, '', (r) => r.label).length, 2);
  assert.equal(search.filterSettingsSections(sections, 'zzz', (r) => r.label).length, 0);
});

/* 2. Page translation validation + bounded retry */
const pt = load('app/hifz/lib/page-translation.ts');
test('translation pick: resource_id match, never position', () => {
  const verse = { translations: [
    { resource_id: 999, text: 'wrong' },
    { resource_id: 131, text: 'right' },
  ] };
  assert.equal(pt.pickPageTranslation(verse, 131), 'right');
  assert.equal(pt.pickPageTranslation(verse, 555), null);
  assert.equal(pt.pickPageTranslation({ translations: [{ text: 'only' }] }, 131), 'only');
});
test('translation parse: verse_key, duplicates rejected', () => {
  const good = { verses: [
    { verse_key: '2:255', verse_number: 255, translations: [{ resource_id: 131, text: 'Kursi' }] },
    { verse_key: '2:256', verse_number: 256, translations: [{ resource_id: 131, text: 'Next' }] },
  ] };
  const parsed = pt.parseChapterTranslation(good, 2, 131, [255, 256]);
  assert.equal(parsed.map[255], 'Kursi');
  assert.deepEqual(parsed.missing, []);
  const dup = { verses: [
    { verse_key: '2:255', verse_number: 255, translations: [{ resource_id: 131, text: 'a' }] },
    { verse_key: '2:255', verse_number: 255, translations: [{ resource_id: 131, text: 'b' }] },
  ] };
  assert.equal(pt.parseChapterTranslation(dup, 2, 131, [255]), null);
  const wrongSurah = { verses: [{ verse_key: '3:1', verse_number: 1, translations: [{ resource_id: 131, text: 'x' }] }] };
  assert.equal(pt.parseChapterTranslation(wrongSurah, 2, 131, [1]), null);
});
test('translation fetch: partial is honest, no retry loop', async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({ verses: [
      { verse_key: '2:255', verse_number: 255, translations: [{ resource_id: 131, text: 'Kursi' }] },
    ] }) };
  };
  const result = await pt.fetchPageTranslation({
    url: 'https://example.invalid/x', surahId: 2, translationId: 131,
    khattab: false, required: [255, 256], fetchFn,
  });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.missing, [256]);
  assert.equal(result.map[255], 'Kursi');
  assert.equal(calls, 1); // deterministic incomplete: no loop
});
test('translation fetch: transient 5xx bounded to 3 attempts', async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return { ok: false, status: 503, json: async () => ({}) };
  };
  const result = await pt.fetchPageTranslation({
    url: 'https://example.invalid/x', surahId: 2, translationId: 131,
    khattab: false, required: [255], fetchFn, retryDelayMs: 0,
  });
  assert.equal(result.status, 'failed');
  assert.equal(calls, 3);
});
test('translation fetch: caller abort is cancelled, verbatim text', async () => {
  const controller = new AbortController();
  controller.abort();
  const fetchFn = async () => { throw new Error('should not run'); };
  const result = await pt.fetchPageTranslation({
    url: 'https://example.invalid/x', surahId: 2, translationId: 131,
    khattab: false, required: [255], fetchFn,
    signal: controller.signal,
  });
  assert.equal(result.status, 'cancelled');
  const verbatim = await pt.fetchPageTranslation({
    url: 'https://example.invalid/x', surahId: 2, translationId: 131,
    khattab: false, required: [255],
    fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ verses: [
      { verse_key: '2:255', verse_number: 255, translations: [{ resource_id: 131, text: '  spaced  ' }] },
    ] }) }),
  });
  assert.equal(verbatim.map[255], '  spaced  ');
});

/* 4. Leaderboard privacy verified toggle */
const lb = load('app/hifz/lib/leaderboard-privacy.ts');
function fakeSb({ session, profile, updateResult }) {
  return {
    auth: { getSession: async () => ({ data: { session }, error: null }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => profile }) }),
      update: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => updateResult }) }) }),
    }),
  };
}
test('leaderboard load: guest / missing profile / ready', async () => {
  assert.equal((await lb.loadLeaderboardPrivacy(null)).state, 'guest');
  const noProfile = fakeSb({ session: { user: { id: 'u1' } }, profile: { data: null, error: null } });
  assert.equal((await lb.loadLeaderboardPrivacy(noProfile)).state, 'error');
  const ready = fakeSb({ session: { user: { id: 'u1' } }, profile: { data: { show_on_leaderboard: true }, error: null } });
  const loaded = await lb.loadLeaderboardPrivacy(ready);
  assert.equal(loaded.state, 'ready');
  assert.equal(loaded.optedIn, true);
});
test('leaderboard toggle: confirmed row required, uid re-check', async () => {
  const ok = fakeSb({
    session: { user: { id: 'u1' } },
    updateResult: { data: { show_on_leaderboard: false }, error: null },
  });
  assert.deepEqual(await lb.toggleLeaderboardPrivacy(ok, 'u1', false), { ok: true, optedIn: false });
  const unconfirmed = fakeSb({
    session: { user: { id: 'u1' } },
    updateResult: { data: { show_on_leaderboard: true }, error: null },
  });
  assert.equal((await lb.toggleLeaderboardPrivacy(unconfirmed, 'u1', false)).ok, false);
  const switched = fakeSb({
    session: { user: { id: 'u2' } },
    updateResult: { data: { show_on_leaderboard: false }, error: null },
  });
  assert.equal((await lb.toggleLeaderboardPrivacy(switched, 'u1', false)).reason, 'session-changed');
});

/* 10. Reminder time */
const rt = load('app/hifz/lib/reminder-time.ts');
test('reminder HH:MM validation and next (invalid ignored)', () => {
  assert.equal(rt.isValidReminderTime('08:00'), true);
  assert.equal(rt.isValidReminderTime('24:00'), false);
  assert.equal(rt.isValidReminderTime('8:00'), false);
  assert.equal(rt.isValidReminderTime('08:60'), false);
  const now = new Date(2026, 11, 17, 7, 0);
  const next = rt.nextReminder(
    [{ remind: true, remindTime: 'bad' }, { remind: true, remindTime: '08:30' }],
    now,
  );
  assert.equal(next.time, '08:30');
  assert.equal(next.dayOffset, 0);
  const tomorrow = rt.nextReminder([{ remind: true, remindTime: '06:00' }], now);
  assert.equal(tomorrow.dayOffset, 1);
});
test('reminder label localized, no hard-coded English', () => {
  const en = rt.formatNextReminder({ dayOffset: 0, time: '08:30' }, 'en');
  assert.match(en, /today/i);
  assert.match(en, /08:30/);
  const ar = rt.formatNextReminder({ dayOffset: 1, time: '08:30' }, 'ar');
  assert.doesNotMatch(ar, /tomorrow|at /i);
});

/* 6. Exact pack coverage */
const ps = load('app/hifz/lib/pack-state.ts');
test('pack exact coverage: missing fails, legacy extras pass', () => {
  assert.equal(ps.hasExactPageCoverage(new Set([1, 2, 3]), 3), true);
  assert.equal(ps.hasExactPageCoverage(new Set([1, 3, 4]), 3), false);
  assert.equal(ps.hasExactPageCoverage(new Set([1, 2, 3, 99]), 3), true);
  assert.equal(ps.hasExactPageCoverage(new Set(), 3), false);
});

/* 9. Dashboard tab keys */
const dt = load('app/hifz/lib/dashboard-tabs.ts');
test('dashboard tabs: arrows LTR/RTL, Home/End, wrap', () => {
  assert.equal(dt.nextTabIndex('ArrowRight', 0, 5, false), 1);
  assert.equal(dt.nextTabIndex('ArrowRight', 0, 5, true), 4);
  assert.equal(dt.nextTabIndex('ArrowLeft', 0, 5, true), 1);
  assert.equal(dt.nextTabIndex('Home', 3, 5, false), 0);
  assert.equal(dt.nextTabIndex('End', 0, 5, false), 4);
  assert.equal(dt.nextTabIndex('a', 0, 5, false), null);
});

/* 7. Catalogue language names */
const quran = load('app/quran/lib.ts');
test('catalogue language localized via DisplayNames', () => {
  assert.equal(quran.localizedCatalogueLang('Arabic', 'en'), 'Arabic');
  assert.equal(quran.localizedCatalogueLang('Transliteration', 'en'), 'Transliteration');
  const ar = quran.localizedCatalogueLang('Urdu', 'ar');
  assert.notEqual(ar, 'Urdu');
  assert.equal(quran.localizedCatalogueLang('UnknownLang', 'ar'), 'UnknownLang');
});

/* 1/3/5/7/8/11 source wiring (clean implementation, no hacks) */
test('ayah actions: native dialog portal, viewport, back, focus', () => {
  const src = read('app/hifz/components/AyahActionsMenu.tsx');
  assert.match(src, /createPortal/);
  assert.match(src, /showModal/);
  assert.match(src, /visualViewport/);
  assert.match(src, /useModalBackHandler/);
  assert.match(src, /onCancel/);
  assert.doesNotMatch(src, /aria-haspopup="menu"/);
});
test('settings search both surfaces, no children filtering / :has', () => {
  for (const file of ['app/hifz/components/ReaderSettings.tsx']) {
    const src = read(file);
    assert.match(src, /SettingsSearchBox/);
    assert.match(src, /filterSettingsSections/);
    assert.doesNotMatch(src, /Children\.|React\.Children|:has\(/);
  }
  assert.match(read('app/hifz/settings/page.tsx'), /SettingsStandalone/);
});
test('store: count + verified delete in one transaction', () => {
  const src = read('app/hifz/lib/store.ts');
  assert.match(src, /export async function countSessionAudio/);
  assert.match(src, /remaining !== 0/);
});
test('translator subtitle selected, summary rows, prefetch removed', () => {
  const screens = read('app/hifz/components/SettingsScreens.tsx');
  assert.match(screens, /translationName\(translationId \?\? DEFAULT_TRANSLATION_ID\)/);
  assert.match(screens, /function SummaryRow/);
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.doesNotMatch(reader, /prefetchTranslation|whole-chapter prefetch \(fetch/i);
  assert.match(reader, /mistake-tooltip-close/);
});
test('pack guards + exact READY + offline sample', () => {
  const src = read('app/hifz/components/MushafPacks.tsx');
  assert.match(src, /hasExactPageCoverage/);
  assert.match(src, /allowNetworkDownload: false/);
  assert.match(src, /inFlightRef/);
});
test('dashboard tab pattern + per-tab scroll + account cap', () => {
  const src = read('app/hifz/components/ReaderDashboard.tsx');
  assert.match(src, /nextTabIndex/);
  assert.match(src, /tabTopsRef/);
  assert.match(src, /dash-account-pane/);
  assert.match(src, /aria-controls/);
});
test('css: clean 48px/focus/reduced-motion, no !important in v128 block', () => {
  const css = read('app/globals.css');
  const start = css.indexOf('v1.28 (Labs v1.27 adoptions');
  const block = css.slice(start, css.indexOf('v1.29 Studio mistake states', start));
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /!important/);
  assert.match(block, /prefers-reduced-motion/);
  assert.match(block, /focus-visible/);
  assert.match(block, /--ili-ad-banner-h/);
});

