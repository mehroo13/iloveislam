// tests/v113-repairs.test.mjs — Mehran's v1.13 repair orders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');
function walk(dir) {
  return readdirSync(join(repoRoot, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = join(dir, e.name);
    return e.isDirectory() ? walk(rel) : [rel];
  });
}

test('Support this app is removed from Settings completely', () => {
  assert.ok(!existsSync(join(repoRoot, 'app/hifz/settings/support/page.tsx')));
  const settings = read('app/hifz/components/ReaderSettings.tsx');
  assert.ok(!settings.includes('/hifz/settings/support'));
  assert.ok(!settings.includes("t('set.support')"));
  const detail = read('app/hifz/settings/DetailContent.tsx');
  assert.ok(!detail.includes('SupportDetail'));
  assert.ok(!detail.includes('/about#support'));
  const about = read('app/about/page.tsx');
  assert.ok(!about.includes('Support this app'));
  assert.ok(!about.includes('id="support"'));
});

test('exact scroll restore covers Dashboard, Settings and route pages', () => {
  const hook = read('app/hifz/lib/use-exact-scroll-restore.ts');
  assert.ok(hook.includes('restoringRef'));
  assert.ok(hook.includes('ResizeObserver'));
  assert.ok(hook.includes('userTakeover'));
  const dash = read('app/hifz/components/ReaderDashboard.tsx');
  assert.ok(dash.includes('useExactScrollRestore(DASHBOARD_SCROLL_KEY'));
  assert.ok(dash.includes('onFeatureTap={saveDashboardScrollNow}'));
  const settings = read('app/hifz/components/ReaderSettings.tsx');
  assert.ok(settings.includes('ili_settings_main_scroll_v1'));
  assert.ok(settings.includes('saveMainScrollNow'));
  const sub = read('app/hifz/components/SettingsScreens.tsx');
  assert.ok(sub.includes('ili_settings_sub_scroll_v1:'));
  assert.ok(sub.includes('saveScrollNow'));
  const route = read('app/ScrollRestorer.tsx');
  assert.ok(route.includes('restoringRef'));
  assert.ok(route.includes('ResizeObserver'));
});

test('reset button beside mic clears markers without touching saved data', () => {
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(reader.includes('data-testid="reset-markers-button"'));
  assert.ok(reader.includes("aria-label={t('reader.resetMarkers')}"));
  assert.ok(reader.includes('setHighlightedWords(new Set())'));
  assert.ok(reader.includes('setMistakeMap(new Map())'));
  assert.ok(reader.includes('setMistakeTooltip(null)'));
  assert.ok(reader.includes('disabled={isLiveMicState(micState)}'));
  const resetAt = reader.indexOf('reset-markers-button');
  const micAt = reader.indexOf('data-mic-state={micState}');
  assert.ok(resetAt > 0 && micAt > resetAt, 'reset sits beside/before mic in toolbar row');
});

test('free/no-ads/no-payment marketing copy is absent from app copy', () => {
  const banned = /100% free|free forever|completely free|everything is free|all free|free tools|free features|no ads|no payment|no paywall|paid tier|nothing to pay|free of charge|free AI|Free AI|for free|is free(?! of)|are free|stay free(?! of)|stays free(?! of)/i;
  const files = walk('app').filter((rel) => /\.(tsx|ts)$/.test(rel));
  const offenders = [];
  for (const rel of files) {
    const src = read(rel);
    for (const [i, line] of src.split('\n').entries()) {
      if (banned.test(line)) offenders.push(`${rel}:${i + 1}:${line.trim().slice(0, 140)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('full-model option remains explicit, downloadable and reversible', () => {
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  assert.ok(settings.includes('settings-model-lite'));
  assert.ok(settings.includes('settings-model-full'));
  assert.ok(settings.includes("writeEngineTierChoice('full')"));
  assert.ok(settings.includes("writeEngineTierChoice('lite')"));
  assert.ok(settings.includes('isFullModelCached()'));
  assert.ok(settings.includes('engine.downgraded'));
});
