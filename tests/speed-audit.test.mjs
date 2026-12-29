// Speed audit 2026-12-29 guards: font preloads only on reader
// routes, long cache headers for static assets, browser+CDN cache
// on Quran page APIs, ORT module warm deferred to idle in reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('font preloads are reader-only, not in root layout', () => {
  const layout = read('app/layout.tsx');
  assert.ok(!layout.includes('rel="preload" href="/fonts/'), 'root layout must not preload fonts (Features/guides paid ~480KB)');
  assert.ok(read('app/page.tsx').includes('ReaderFontPreloads'), 'home reader preloads');
  assert.ok(read('app/hifz/layout.tsx').includes('ReaderFontPreloads'), 'hifz routes preload');
  const comp = read('app/components/ReaderFontPreloads.tsx');
  for (const f of ['uthmanic-hafs', 'sura-names', 'scheherazade-new-arabic-400', 'amiri-arabic-400', 'indopak-nastaleeq']) {
    assert.ok(comp.includes(f), f + ' still preloaded on reader');
  }
  // Non-first-paint fonts are low priority; first-paint pair is not.
  assert.equal((comp.match(/fetchPriority="low"/g) || []).length, 3);
});

test('static asset cache headers (website only)', () => {
  const cfg = read('next.config.ts');
  assert.ok(cfg.includes("source: '/fonts/:all*'"));
  assert.ok(cfg.includes("source: '/vad/:all*'"));
  assert.ok(cfg.includes("source: '/mutashabihat.json'"));
  assert.ok(cfg.includes('max-age=2592000, stale-while-revalidate=31536000'));
  // Service worker must stay no-cache.
  assert.ok(cfg.includes("source: '/sw.js'"));
});

test('Quran page APIs send browser + CDN cache', () => {
  const readerPage = read('app/api/quran/reader-page/[n]/route.ts');
  assert.ok(readerPage.includes('max-age=3600, s-maxage=86400'));
  const proxy = read('app/api/quran/[...path]/route.ts');
  assert.ok(proxy.includes('max-age=3600, s-maxage='));
});

test('reader ORT module warm is idle-deferred, tap path intact', () => {
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(!reader.includes('void warmWebModule();\n    let lastInteractionAt'), 'no mount-time warm');
  assert.ok(reader.includes('cancelModuleWarm'), 'idle module warm scheduled + cancelled');
  assert.ok(reader.includes('await warmWebModule();'), 'cold tap still awaits module then prepares');
});
