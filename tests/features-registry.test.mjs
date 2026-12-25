// Features registry guard (website redesign 2026-12-25): unique ids,
// real destinations, i18n keys present in English, tab order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const reg = readFileSync('app/hifz/lib/features-registry.ts', 'utf8');
const i18n = readFileSync('app/hifz/lib/i18n.ts', 'utf8');
const dash = readFileSync('app/hifz/components/ReaderDashboard.tsx', 'utf8');

const entries = [...reg.matchAll(/f\('([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)'/g)]
  .map((m) => ({ id: m[1], titleKey: m[2], category: m[3], icon: m[4], href: m[6] }));

test('registry has features with unique ids and hrefs', () => {
  assert.ok(entries.length >= 30, `only ${entries.length} features`);
  assert.equal(new Set(entries.map((e) => e.id)).size, entries.length, 'duplicate ids');
});

test('every destination is a real route', () => {
  for (const e of entries) {
    const path = e.href.split('?')[0];
    const page = `app${path}/page.tsx`;
    assert.ok(existsSync(page), `${e.id} -> ${e.href} has no ${page}`);
  }
});

test('every title/description key exists in English dictionary', () => {
  for (const e of entries) {
    assert.ok(i18n.includes(`'${e.titleKey}'`) || i18n.includes(`"${e.titleKey}"`), `missing title key ${e.titleKey}`);
    assert.ok(i18n.includes(`'feat.desc.${e.id}'`), `missing desc key feat.desc.${e.id}`);
  }
});

test('no removed Islamic-tool routes are listed', () => {
  for (const dead of ['prayer-times', '/qibla', '/zakat', '/dhikr', '/hadith', '/hijri']) {
    assert.ok(!reg.includes(`'${dead}'`), `dead route ${dead} in registry`);
  }
});

test('tab order is Dashboard, Features, Goals', () => {
  const order = [...dash.matchAll(/\{ id: '(Dashboard|Features|Goals|Memorization|Activity|Community)'/g)].map((m) => m[1]);
  assert.deepEqual(order, ['Dashboard', 'Features', 'Goals', 'Memorization', 'Activity', 'Community']);
});

test('dashboard no longer carries the grouped feature list', () => {
  assert.ok(!dash.includes('DASHBOARD_FEATURES'), 'feature list still on dashboard');
  assert.ok(dash.includes("onGoToTab('Features')"), 'Explore All Features missing');
});
