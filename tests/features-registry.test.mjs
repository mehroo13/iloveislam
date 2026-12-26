// Features registry guard (website, 2026-12-25 v2): one registry for
// rendering/search/count; Studio/Teacher/Tafsir discoverable; every
// destination real; i18n keys present; tab order; no dashboard list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { readI18nSource } from './helpers.mjs';

const reg = readFileSync('app/hifz/lib/features-registry.ts', 'utf8');
const dir = readFileSync('app/hifz/components/FeaturesDirectory.tsx', 'utf8');
const i18n = readI18nSource();
const dash = readFileSync('app/hifz/components/ReaderDashboard.tsx', 'utf8');

const entries = [...reg.matchAll(/\b([fa])\('([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*(?:'([^']+)'|(?:studio|settings|dashTab)\('([^']+)'(?:,\s*'([^']+)')?\))/g)]
  .map((m) => ({ vis: m[1], id: m[2], titleKey: m[3], category: m[4], icon: m[5], href: m[7] ?? m[8] }));
const cards = entries.filter((e) => e.vis === 'f');

test('registry unique ids; cards include Studio, Teacher, Tafsir trio', () => {
  assert.equal(new Set(entries.map((e) => e.id)).size, entries.length, 'duplicate ids');
  for (const id of ['studio', 'lessons', 'readTafsir', 'compareTafsir', 'savedTafsir',
    'translation', 'tafsirLibrary', 'planner', 'recall', 'smartRevision', 'leaderboard']) {
    assert.ok(cards.some((e) => e.id === id), `${id} not a card`);
  }
  assert.ok(cards.length >= 46, `only ${cards.length} cards`);
});

test('directory renders only from registry (no hard-coded action cards)', () => {
  assert.ok(!dir.includes('StudioButton'), 'hard-coded StudioButton card remains');
  assert.ok(dir.includes('searchFeatures'), 'directory not registry-driven');
  assert.ok(dir.includes("tPlural('feat.resultsCount'"), 'pluralised count missing');
});

test('search mappings present for previously-zero queries', () => {
  for (const term of ['studio', 'teacher', 'lesson code', 'recall map', 'practice planner',
    'fsrs', 'session history', 'tafsir tafseer', 'ibn kathir', 'mic microphone',
    'hifdh', 'murajaah', 'dark mode', 'encrypted backup', 'leaderboard']) {
    assert.ok(reg.toLowerCase().includes(term), `missing search term ${term}`);
  }
});

test('every route destination is a real page', () => {
  for (const e of entries) {
    if (!e.href.startsWith('/')) continue; // studio/settings/dashTab helpers
    const path = e.href.split(/[?#]/)[0];
    if (path === '/') continue;
    assert.ok(existsSync(`app${path}/page.tsx`), `${e.id} -> ${e.href} no page`);
  }
});

test('every title key exists in English; card descriptions exist', () => {
  for (const e of entries) {
    assert.ok(i18n.includes(`'${e.titleKey}'`), `missing title ${e.titleKey}`);
  }
  for (const e of cards) {
    assert.ok(i18n.includes(`'feat.desc.${e.id}'`), `missing desc feat.desc.${e.id}`);
  }
});

test('no removed Islamic tools, destructive or diagnostics cards', () => {
  for (const dead of ['prayer-times', '/qibla', '/zakat', '/dhikr', '/hadith', '/hijri',
    'deleteAudio', 'diagnostics']) {
    assert.ok(!entries.some((e) => e.href.includes(dead) || e.id === dead), `${dead} in registry`);
  }
});

test('tab order Dashboard, Features, Goals; dashboard decluttered', () => {
  const order = [...dash.matchAll(/\{ id: '(Dashboard|Features|Goals|Memorization|Activity|Community)'/g)].map((m) => m[1]);
  assert.deepEqual(order, ['Dashboard', 'Features', 'Goals', 'Memorization', 'Activity', 'Community']);
  assert.ok(!dash.includes('PlannerLaunch'), 'planner/recall launch still on dashboard');
  assert.ok(dash.includes("onGoToTab('Features')"), 'Explore All Features missing');
});
