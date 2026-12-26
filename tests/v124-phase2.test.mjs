// v1.24 Phase 2 — dashboard/statistics/navigation/community audit.
// Pure-function tests compile the real TS; source guards pin the
// dashboard priority order, community load states and banner rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('localDayOfIso: local day, noon-UTC manual stamp, bare date, junk', () => {
  const c = compileTs('app/hifz/progress.ts');
  try {
    const { localDayOfIso, localDateString } = c.load('app/hifz/progress.ts');
    // A timestamp just after local midnight belongs to that local day
    // in every timezone (the UTC slice put Sydney on yesterday).
    const local = new Date(2026, 11, 16, 0, 30);
    assert.equal(localDayOfIso(local.toISOString()), '2026-12-16');
    const late = new Date(2026, 11, 16, 23, 30);
    assert.equal(localDayOfIso(late.toISOString()), '2026-12-16');
    assert.equal(localDayOfIso('2026-12-16T12:00:00.000Z'), '2026-12-16');
    assert.equal(localDayOfIso('2026-12-16'), '2026-12-16');
    assert.equal(localDayOfIso('junk'), '');
    assert.equal(localDateString(local), '2026-12-16');
  } finally { c.cleanup(); }
});

test('activity/accuracy: local days, both sources count, no double count', () => {
  const c = compileTs('app/hifz/progress.ts');
  try {
    const m = c.load('app/hifz/progress.ts');
    const now = new Date(2026, 11, 16, 0, 30); // just after local midnight
    const progress = m.createDefaultProgress(now);
    progress.ayahs['67:1'] = { status: 'learning', correctStreak: 1, lastPractised: now.toISOString(), attempts: 1 };
    assert.equal(m.ayahsPractisedOn(progress, '2026-12-16'), 1);
    assert.equal(m.activityByDate(progress)['2026-12-16'], 1);
    // Test (50%) + coach (100%) same day: neither dropped -> 75.
    const trend = m.accuracyTrend([
      { at: now.toISOString(), correct: 5, total: 10 },
      { at: now.toISOString(), pct: 100 },
    ], 1, now);
    assert.equal(trend[0].pct, 75);
    // Reading/manual never memorises; corrupt keys never inflate.
    const manual = m.markManualPractice(progress, 67, 1, 3, 'reading', '2026-12-16');
    assert.notEqual(manual.ayahs['67:2'].status, 'memorised');
    progress.ayahs['67:999'] = { status: 'memorised', correctStreak: 3, lastPractised: now.toISOString(), attempts: 3 };
    const strength = m.surahStrength(progress, [{ id: 67, slug: 'al-mulk', name: 'Al-Mulk', ayahCount: 30 }]);
    assert.equal(strength[0].memorised, 0);
  } finally { c.cleanup(); }
});

test('reader session: surah:ayah range, edition kept, duplicate stop no double minutes', () => {
  const c = compileTs('app/hifz/lib/reader-sessions.ts');
  try {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    globalThis.window = globalThis;
    const { saveReaderSession, listReaderSessions } = c.load('app/hifz/lib/reader-sessions.ts');
    const input = {
      id: 'take-1', surah: 67, fromAyah: 1, toAyah: 5, durationMs: 60000,
      correct: 10, reached: 10, missed: 0, totalWords: 10,
      mistakeWords: [], micHeardAudio: true, page: 562, edition: 'indopak-13',
    };
    const saved = saveReaderSession(input);
    assert.equal(saved.range, 'Al-Mulk 67:1–5');
    assert.equal(saved.edition, 'indopak-13');
    saveReaderSession(input); // duplicate stop
    assert.equal(listReaderSessions().length, 1);
    const progress = JSON.parse(store.get('ili_hifz_v1'));
    assert.ok(progress.minutesToday.minutes <= 1.01, `minutes ${progress.minutesToday.minutes}`);
  } finally {
    delete globalThis.localStorage;
    delete globalThis.window;
    c.cleanup();
  }
});

test('backup round-trip: language/theme/edition/position/goals/sessions/page-flow', () => {
  const c = compileTs('app/hifz/progress.ts');
  try {
    const m = c.load('app/hifz/progress.ts');
    assert.ok(m.BACKUP_LOCAL_KEYS.includes('ili_reader_page_flow_v1'));
    const settings = { ...m.createDefaultSettings(), language: 'ur', theme: 'sepia', mushafEdition: 'indopak-13' };
    const local = {
      ili_coach_sessions_v1: '[{"id":"s1"}]',
      ili_reader_page_flow_v1: 'continuous',
      ili_ads_consent: 'must-not-export',
      'ili-supabase-auth': 'must-not-export',
    };
    const json = m.exportProgress(m.createDefaultProgress(), [], settings, {
      goals: [{ id: 'g1', name: 'Goal' }],
      readerPosition: { page: 42, edition: 'indopak-13', ayah: '2:255' },
      bookmarks: [{ kind: 'ayah', surahNumber: 2, verseNumber: 255, addedAt: 1 }],
      localData: m.collectBackupLocalData({ getItem: (k) => local[k] ?? null }),
    });
    assert.ok(!json.includes('must-not-export'));
    const back = m.importProgress(json);
    assert.equal(back.ok, true);
    assert.equal(back.settings.language, 'ur');
    assert.equal(back.settings.theme, 'sepia');
    assert.equal(back.settings.mushafEdition, 'indopak-13');
    assert.equal(back.readerPosition.ayah, '2:255');
    assert.equal(back.goals.length, 1);
    assert.equal(back.bookmarks.length, 1);
    const written = {};
    m.applyBackupLocalData(back.localData, { setItem: (k, v) => { written[k] = v; } });
    assert.equal(written.ili_reader_page_flow_v1, 'continuous');
    assert.ok(written.ili_coach_sessions_v1.includes('s1'));
  } finally { c.cleanup(); }
});

test('dashboard: 5 tabs, resume first, grouped tools, no feature lost', () => {
  const s = read('app/hifz/components/ReaderDashboard.tsx');
  for (const tab of ['Dashboard', 'Goals', 'Memorization', 'Activity', 'Community']) {
    assert.ok(s.includes(`id: '${tab}'`), tab);
  }
  const tab = s.slice(s.indexOf('function DashboardTab'), s.indexOf('/* Goals tab'));
  // 25 Dec redesign: the grouped feature list moved out of the
  // dashboard into the Features tab / one registry
  // (features-registry.test.mjs guards count/search/destinations).
  // The dashboard priority order itself is unchanged.
  const order = ['dash.resumeReading', 'SsmDashboardCard', 'StreakCard', 'dash.memorizationCompletion', 'dash.todaysGoals'];
  const idx = order.map((k) => tab.indexOf(k));
  assert.ok(idx.every((v, i) => v >= 0 && (i === 0 || v > idx[i - 1])), `priority order ${idx}`);
  const registry = read('app/hifz/lib/features-registry.ts');
  for (const c of ['reading', 'recitation', 'memorisation', 'revision', 'study', 'progress']) {
    assert.ok(registry.includes(`'${c}'`), `registry category ${c}`);
  }
  assert.ok(registry.includes("'mushaf'"), 'mushaf feature in registry');
  // Real data only: no invented streak/progress literals in the tab.
  assert.ok(!/memorisedTotal = \d|streak\.count = \d/.test(tab));
});

test('activity/community honesty guards', () => {
  const s = read('app/hifz/components/ReaderDashboard.tsx');
  assert.ok(s.includes('heatSessionDays'), 'heatmap counts only its 12-week window');
  assert.ok(s.includes("`${s.edition ?? 'legacy'}:${s.page}`"), 'pages keyed by edition');
  assert.ok(s.includes('dash.partialTake'), 'partial take coverage shown');
  assert.ok(s.includes("boardState === 'unavailable'"), 'server-unavailable explained');
  assert.ok(s.includes('dash.communityKindsNote'), 'local/share/server distinguished');
  assert.ok(!s.includes("{/* Today's goals. */}"), 'goals not duplicated');
});

test('banner/back guards still hold', () => {
  const banner = read('app/hifz/components/AdBanner.tsx');
  assert.ok(!/Interstitial|AppOpen|showInterstitial/.test(banner), 'banner only, no interstitials');
  assert.ok(banner.includes('requestConsentInfo'), 'consent intact');
  assert.ok(banner.includes('MIC_LIVE_EVENT'), 'hidden while reciting');
  const back = read('app/hifz/components/CapacitorBackHandler.tsx');
  assert.ok(back.indexOf('getMicBackHandler()') < back.indexOf('runModalBackHandlers()'));
  assert.ok(back.indexOf('runModalBackHandlers()') < back.indexOf('getPageBackHandler()'));
  const css = read('app/globals.css');
  assert.ok(css.includes('--ili-ad-banner-h'));
  assert.ok(css.includes('.safe-pb-8'));
});
