// Website bug-scan fixes (2026-12-25, preview): auth open-redirect
// backslash bypass, literal i18n key on the leaderboard error state,
// untranslated /features nav, heading-level skip in the directory,
// focus-visible rings where outline was removed, contact-form
// autocomplete, and AdSense script exclusions aligned with AdSlot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readI18nSource } from './helpers.mjs';

const read = (p) => readFileSync(p, 'utf8');

test('auth callback rejects backslash open-redirect forms', () => {
  const src = read('app/auth/callback/route.ts');
  assert.ok(src.includes("raw.includes('\\\\')"), 'backslash check missing');
  assert.ok(src.includes("raw.startsWith('//')"), 'protocol-relative check missing');
  // The bypass this guards: /\host resolves off-site.
  assert.equal(new URL('/\\evil.example', 'https://www.iloveislam.life').host, 'evil.example');
});

test('leaderboard retry button uses an existing i18n key', () => {
  const src = read('app/hifz/components/ChallengesClient.tsx');
  const i18n = readI18nSource();
  assert.ok(!src.includes("t('dash.retry')"), 'dash.retry is not a dictionary key');
  assert.ok(src.includes("t('common.retry')"));
  assert.equal((i18n.match(/'common\.retry':/g) || []).length, 13, 'common.retry in all 13 locales');
});

test('/features nav labels are translated, not hard-coded English', () => {
  const page = read('app/features/page.tsx');
  const nav = read('app/features/FeaturesNav.tsx');
  assert.ok(page.includes('<FeaturesNav />'));
  for (const key of ['rb.dash.tabDashboard', 'feat.tab', 'rb.dash.tabGoals']) {
    assert.ok(nav.includes(`t('${key}')`), `nav missing ${key}`);
  }
});

test('features directory category headings do not skip a level', () => {
  const src = read('app/hifz/components/FeaturesDirectory.tsx');
  assert.ok(src.includes("const CategoryHeading = headingLevel === 1 ? 'h2' : 'h3';"));
  assert.ok(!src.includes('<h3 className="dash-eyebrow">'));
});

test('no focus:outline-none without a focus-visible ring', () => {
  for (const f of [
    'app/hifz/components/BookSettings.tsx',
    'app/hifz/components/MushafTypeScreen.tsx',
    'app/hifz/components/ShareAudio.tsx',
  ]) {
    const src = read(f);
    for (const line of src.split('\n')) {
      if (line.includes('focus:outline-none')) {
        assert.ok(line.includes('focus-visible:ring'), `${f}: ${line.trim()}`);
      }
    }
  }
});

test('contact form identifies name/email inputs for autofill', () => {
  const src = read('app/contact/page.tsx');
  assert.ok(src.includes('autoComplete="name"'));
  assert.ok(src.includes('autoComplete="email"'));
});

test('AdSense script exclusions cover every AdSlot-excluded route', () => {
  const cmp = read('app/components/CMPConsent.tsx');
  const slot = read('app/components/AdSlot.tsx');
  for (const route of ['mushaf', 'recite', 'test', 'voice-search', 'practice', 'memorize', 'diagnostics']) {
    assert.ok(slot.includes(route), `AdSlot missing ${route}`);
    assert.ok(cmp.includes(`hifz\\/${route}`), `CMPConsent loadAds missing ${route}`);
  }
});
