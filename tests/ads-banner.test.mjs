// tests/ads-banner.test.mjs — v1.9 AdMob banner + Install-app gate.
//
// Locks in:
//  - app/hifz/lib/ads-config.ts: the website switch selects test vs
//    real banner unit; ANY failure (offline, timeout, non-200, bad
//    JSON, unexpected value) falls back to the last good cached
//    value, else "test" — a fresh install can never serve real ads
//    before the switch says so.
//  - The Install-app row can never reappear inside the packaged app:
//    PWAProvider treats Capacitor as installed (a website re-sync
//    that drops the gate fails here instead of shipping the row).
//  - Banner-only: no interstitial / rewarded / app-open API use, and
//    the manifest carries the real AdMob App ID meta-data next to
//    RECORD_AUDIO + MODIFY_AUDIO_SETTINGS (mic fix must not regress).
// Run: npm test (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, skipUnlessPresent } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/ads-config.ts');
const {
  ADMOB_APP_ID,
  ADMOB_BANNER_UNIT_TEST,
  ADMOB_BANNER_UNIT_REAL,
  ADS_CONFIG_URL,
  bannerUnitForMode,
  parseAdsSwitch,
  resolveAdsMode,
} = load('app/hifz/lib/ads-config.ts');

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    map,
  };
}
const okJson = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test('ad IDs: real App ID + both banner units in one module', () => {
  assert.equal(ADMOB_APP_ID, 'ca-app-pub-2264561932019289~3798780090');
  assert.equal(ADMOB_BANNER_UNIT_TEST, 'ca-app-pub-3940256099942544/6300978111');
  assert.equal(ADMOB_BANNER_UNIT_REAL, 'ca-app-pub-2264561932019289/7681863985');
  assert.equal(bannerUnitForMode('test'), ADMOB_BANNER_UNIT_TEST);
  assert.equal(bannerUnitForMode('real'), ADMOB_BANNER_UNIT_REAL);
  assert.equal(ADS_CONFIG_URL, 'https://www.iloveislam.life/ads-config.json');
});

test('switch parsing: only exact test/real payloads are good', () => {
  assert.equal(parseAdsSwitch({ ads: 'test' }), 'test');
  assert.equal(parseAdsSwitch({ ads: 'real' }), 'real');
  for (const bad of [null, undefined, 'real', 42, {}, { ads: 'REAL' }, { ads: true }, { ads: null }, []]) {
    assert.equal(parseAdsSwitch(bad), null, JSON.stringify(bad));
  }
});

test('switch fetch: test and real both honoured and cached', async () => {
  const s1 = fakeStorage();
  assert.equal(await resolveAdsMode({ fetchFn: okJson({ ads: 'test' }), storage: s1 }), 'test');
  assert.equal(s1.map.get('ili_ads_mode_v1'), 'test');
  const s2 = fakeStorage();
  assert.equal(await resolveAdsMode({ fetchFn: okJson({ ads: 'real' }), storage: s2 }), 'real');
  assert.equal(s2.map.get('ili_ads_mode_v1'), 'real');
});

test('switch failure: fresh install defaults to test (never real)', async () => {
  const failures = [
    async () => { throw new Error('offline'); },
    async () => ({ ok: false, status: 404, json: async () => ({ ads: 'real' }) }),
    async () => ({ ok: false, status: 500, json: async () => ({}) }),
    async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }),
    okJson({ ads: 'banana' }),
    okJson({}),
    okJson(null),
  ];
  for (const fetchFn of failures) {
    assert.equal(
      await resolveAdsMode({ fetchFn, storage: fakeStorage() }),
      'test',
    );
  }
});

test('switch failure: last good cached value wins over the default', async () => {
  const offline = async () => { throw new Error('offline'); };
  assert.equal(
    await resolveAdsMode({ fetchFn: offline, storage: fakeStorage({ ili_ads_mode_v1: 'real' }) }),
    'real',
  );
  assert.equal(
    await resolveAdsMode({ fetchFn: offline, storage: fakeStorage({ ili_ads_mode_v1: 'garbage' }) }),
    'test',
  );
});

test('switch fetch: timeout aborts and falls back', async () => {
  const hang = (url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  assert.equal(
    await resolveAdsMode({ fetchFn: hang, storage: fakeStorage(), timeoutMs: 20 }),
    'test',
  );
});

test('guard: PWAProvider treats the packaged app as installed', () => {
  const src = readFileSync(join(repoRoot, 'app/components/PWAProvider.tsx'), 'utf8');
  assert.match(src, /isCapacitorApp\(\)/, 'PWAProvider must consult isCapacitorApp');
  assert.match(
    src,
    /setIsInstalled\(isStandalone \|\| isCapacitorApp\(\)\)/,
    'Install-app row gate: Capacitor counts as installed (v1.9)',
  );
});

test('guard: banner-only — no interstitial/rewarded/app-open APIs', () => {
  const src = readFileSync(join(repoRoot, 'app/hifz/components/AdBanner.tsx'), 'utf8');
  assert.match(src, /isCapacitorApp\(\)/, 'banner must be native-gated');
  assert.match(src, /showBanner\(/, 'banner shows via showBanner');
  assert.match(src, /hideBanner\(/, 'banner hides while reciting');
  for (const banned of ['Interstitial', 'Reward', 'AppOpen', 'prepareBanner']) {
    assert.ok(!src.includes(banned), `AdBanner must not use ${banned}`);
  }
});

test('guard: manifest App ID meta-data + mic permissions intact', { skip: skipUnlessPresent('android') }, () => {
  const manifest = readFileSync(
    join(repoRoot, 'android/app/src/main/AndroidManifest.xml'), 'utf8',
  );
  assert.match(manifest, /com\.google\.android\.gms\.ads\.APPLICATION_ID/);
  assert.match(manifest, /android\.permission\.RECORD_AUDIO/);
  assert.match(manifest, /android\.permission\.MODIFY_AUDIO_SETTINGS/);
  const strings = readFileSync(
    join(repoRoot, 'android/app/src/main/res/values/strings.xml'), 'utf8',
  );
  assert.match(strings, /ca-app-pub-2264561932019289~3798780090/);
});

test('guard: CSS reserve variable consumed by bottom utilities', () => {
  const css = readFileSync(join(repoRoot, 'app/globals.css'), 'utf8');
  assert.match(css, /--ili-ad-banner-h: 0px/);
  for (const cls of ['safe-pb-16', 'safe-bottom-76', 'sheet-panel', 'reader-root-safe']) {
    const re = new RegExp(`\\.${cls}[^}]*--ili-ad-banner-h`, 's');
    assert.match(css, re, `.${cls} must reserve banner height`);
  }
  // v1.11 toolbar: the mic dock is anchored directly above the
  // footer (which already reserves banner + safe-area via
  // .reader-root-safe). Reserving again in the dock was the bug
  // that floated the mic over the Quran text with dead space below.
  assert.match(css, /\.mic-dock-safe \{[^}]*bottom: calc\(100% \+ 0\.5rem\)/s);
});
