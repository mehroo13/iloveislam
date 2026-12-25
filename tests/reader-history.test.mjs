// Reader unification + Back/Forward history (website, 2026-12-25):
// one Mushaf reader (ReaderScreen) on /, /hifz/mushaf and
// /hifz/mushaf/[page]; deep links preserve page/surah/ayah/edition/
// mode/memorize; overlay layers encode in the URL so Back closes
// one layer and Forward restores it, with no dummy entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileTs } from './helpers.mjs';

const { load, cleanup } = compileTs('app/hifz/lib/reader-history.ts');
const H = load('app/hifz/lib/reader-history.ts');
process.on('exit', cleanup);

const q = (s) => new URLSearchParams(s);

test('deep link: page/mode/memorize from secondary reader preserved', () => {
  const link = H.parseDeepLink(q('page=582&mode=page&memorize=1'));
  assert.equal(link.page, 582);
  assert.equal(link.flow, 'page');
  assert.equal(link.memorize, true);
  assert.equal(link.practiceMode, null);
  assert.ok(H.deepLinkHasLocation(link));
});

test('deep link: route page wins, surah/ayah/edition parsed', () => {
  assert.equal(H.parseDeepLink(q('page=10'), 300).page, 300);
  const link = H.parseDeepLink(q('surah=2&ayah=2:255&edition=indopak-13'));
  assert.equal(link.surah, 2);
  assert.equal(link.ayah, '2:255');
  assert.equal(link.edition, 'indopak-13');
  assert.equal(H.parseDeepLink(q('surah=36')).surah, 36);
  assert.equal(H.parseDeepLink(q('edition=indopak-9')).edition, 'indopak');
});

test('deep link: invalid values dropped, practice mode distinguished', () => {
  const bad = H.parseDeepLink(q('page=9999&surah=200&ayah=999:1&edition=nope'));
  assert.equal(bad.page, null);
  assert.equal(bad.surah, null);
  assert.equal(bad.ayah, null);
  assert.equal(bad.edition, null);
  assert.equal(H.parseDeepLink(q('mode=recite')).practiceMode, 'recite');
  assert.equal(H.parseDeepLink(q('mode=continuous')).flow, 'continuous');
  assert.equal(H.deepLinkHasLocation(H.parseDeepLink(q('mode=recite'))), false);
});

test('overlay state round-trips and preserves unrelated params', () => {
  const state = {
    panel: 'settings', dashboardTab: null, sheetTab: null,
    settingsStack: ['mushafLayout', 'mushafType'],
    tafsir: null, tafsirMode: 'read', immersive: false, modes: false,
  };
  const params = H.withOverlayState(q('page=582&edition=madani-1441'), state);
  assert.equal(params.get('page'), '582');
  assert.equal(params.get('edition'), 'madani-1441');
  assert.deepEqual(H.parseOverlayState(params), state);
  const tafsir = { ...H.EMPTY_OVERLAY, tafsir: '2:255', tafsirMode: 'compare' };
  assert.deepEqual(H.parseOverlayState(H.withOverlayState(q(''), tafsir)), tafsir);
});

test('legacy dashboard=1&tab= parses as dashboard panel', () => {
  const state = H.parseOverlayState(q('dashboard=1&tab=Features'));
  assert.equal(state.panel, 'dashboard');
  assert.equal(state.dashboardTab, 'Features');
  const params = H.withOverlayState(q('dashboard=1&tab=Features'), state);
  assert.equal(params.get('dashboard'), null);
  assert.equal(params.get('panel'), 'dashboard');
  assert.equal(params.get('tab'), 'Features');
});

test('history action: open/deepen pushes, close pops, tab replaces', () => {
  const E = H.EMPTY_OVERLAY;
  const dash = { ...E, panel: 'dashboard', dashboardTab: 'Features' };
  const settings = { ...E, panel: 'settings', settingsStack: [] };
  const layout = { ...settings, settingsStack: ['mushafLayout'] };
  const tafsir = { ...E, tafsir: '2:255' };
  const compare = { ...tafsir, tafsirMode: 'compare' };
  assert.equal(H.overlayHistoryAction(E, settings), 'push');
  assert.equal(H.overlayHistoryAction(settings, layout), 'push');
  assert.equal(H.overlayHistoryAction(layout, settings), 'back');
  assert.equal(H.overlayHistoryAction(settings, E), 'back');
  assert.equal(H.overlayHistoryAction(dash, settings), 'push'); // Back -> dashboard
  assert.equal(H.overlayHistoryAction(tafsir, compare), 'push');
  assert.equal(H.overlayHistoryAction(compare, tafsir), 'back'); // Compare -> Read
  assert.equal(H.overlayHistoryAction(E, { ...E, immersive: true }), 'push');
  assert.equal(H.overlayHistoryAction({ ...E, immersive: true }, E), 'back');
  assert.equal(
    H.overlayHistoryAction(dash, { ...dash, dashboardTab: 'Goals' }),
    'replace',
  );
  assert.equal(H.overlayHistoryAction(E, E), 'none');
});

test('one reader on all mushaf routes; no secondary engine mounted', () => {
  const home = readFileSync('app/page.tsx', 'utf8');
  const mushaf = readFileSync('app/hifz/mushaf/page.tsx', 'utf8');
  const page = readFileSync('app/hifz/mushaf/[page]/page.tsx', 'utf8');
  for (const src of [home, mushaf, page]) {
    assert.ok(src.includes('ReaderScreen'), 'route must render ReaderScreen');
    assert.ok(!src.includes('<MushafReader'), 'secondary MushafReader mounted');
    assert.ok(!src.includes('<MushafPageView'), 'secondary MushafPageView mounted');
  }
  assert.ok(page.includes('routePage={n}'), 'route page must seed the reader');
});

test('features mushaf reveals reader in place from dashboard overlay', () => {
  const dir = readFileSync('app/hifz/components/FeaturesDirectory.tsx', 'utf8');
  const dash = readFileSync('app/hifz/components/ReaderDashboard.tsx', 'utf8');
  assert.ok(dir.includes('onOpenMushaf'));
  assert.ok(dash.includes('onOpenMushaf={onOpenReader'));
  assert.ok(!dash.includes("href: '/hifz/mushaf'"), 'quick Read must not leave reader');
});

test('reader history sync guards: capacitor untouched, no dummy push on load', () => {
  const reader = readFileSync('app/hifz/components/ReaderScreen.tsx', 'utf8');
  assert.ok(reader.includes('iliReaderOverlay'));
  assert.ok(reader.includes('Capacitor'), 'android back must stay untouched');
  assert.ok(reader.includes('parseDeepLink'));
  assert.ok(reader.includes('window.history.back()'));
});
