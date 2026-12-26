// tests/v114-floating-back.test.mjs — Mehran's v1.14 order: in
// feature screens, when scrolled down, only the back button
// remains visible (floating); header back stays at rest; no other
// chrome, nothing complex. Guards the shared implementation so a
// later cleanup cannot silently drop it from a screen family.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, skipUnlessPresent } from './helpers.mjs';

const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

test('floating back: shared chip, threshold, safe-area CSS, 44px', () => {
  const shared = read('app/hifz/components/HifzShared.tsx');
  assert.ok(shared.includes('FLOATING_BACK_THRESHOLD_PX = 72'));
  assert.ok(shared.includes('export function useScrolledPast'));
  assert.ok(shared.includes('export function FloatingBackButton'));
  assert.ok(shared.includes('data-testid="floating-back"'));
  assert.ok(shared.includes('floating-back !h-11 !w-11'));
  const css = read('app/globals.css');
  const rule = css.slice(css.indexOf('.floating-back {'));
  assert.ok(rule.includes('position: fixed'));
  assert.ok(rule.includes('top: calc(var(--sat) + 12px)'));
  assert.ok(rule.includes('inset-inline-start: max(1rem, var(--sal), var(--sar))'));
  assert.ok(rule.includes('width: 44px; height: 44px'));
});

test('floating back: BackToReader keeps destination/unwind, one accessible back', () => {
  const shared = read('app/hifz/components/HifzShared.tsx');
  const body = shared.slice(shared.indexOf('export function BackToReader'));
  assert.ok(body.includes('useScrolledPast()'));
  assert.ok(body.includes('registeredHandler()'));
  assert.ok(body.includes('router.push(dest)'));
  assert.ok(body.includes("{scrolled && ("));
  // Header copy leaves label/tab order while floating shows.
  assert.ok(body.includes("'aria-label': scrolled ? undefined : label"));
  assert.ok(body.includes('tabIndex: scrolled ? -1 : undefined'));
});

test('floating back: Practice, Settings sub/main, My Progress wired', () => {
  const practice = read('app/hifz/components/PracticeClient.tsx');
  assert.ok(practice.includes("FloatingBackButton label={t('practice.backFeatures')}") && practice.includes('href="/?dashboard=1"'));
  assert.ok(practice.includes('useScrolledPast()'));

  const sub = read('app/hifz/components/SettingsScreens.tsx');
  assert.ok(sub.includes("<FloatingBackButton label={t('set.backToSettings')} onClick={goBack} />"));
  assert.ok(sub.includes('FLOATING_BACK_THRESHOLD_PX'));
  // Exact scroll restore still saves on scroll and before back.
  assert.ok(sub.includes('saveScroll()'));
  assert.ok(sub.includes('saveScrollNow()'));

  const main = read('app/hifz/components/ReaderSettings.tsx');
  assert.ok(main.includes('mainScrolled && ('));
  assert.ok(main.includes('saveMainScroll()'));

  const progress = read('app/hifz/components/MyProgressClient.tsx');
  assert.ok(progress.includes('FloatingBackButton'));
  assert.ok(progress.includes('useScrolledPast()'));
});

test('version is 58 / 2.0', { skip: skipUnlessPresent('android') }, () => {
  const gradle = read('android/app/build.gradle');
  assert.ok(gradle.includes('versionCode 58'));
  assert.ok(gradle.includes('versionName "2.0"'));
});

test('opening shortened: 350+250ms, cream, once-only, tap-dismiss, CSS fallback', () => {
  const opening = read('app/components/OpeningScreen.tsx');
  assert.ok(opening.includes('const HOLD_MS = 350'));
  assert.ok(opening.includes('const FADE_MS = 250'));
  assert.ok(opening.includes('onClick={() => setPhase'));
  assert.ok(opening.includes('seenThisLaunch'));
  const css = read('app/globals.css');
  assert.ok(css.includes('animation: ili-opening-auto-hide 0.3s ease 0.85s forwards'));
});

test('gift back preserves mushaf: onClose never jumps to page 1', () => {
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(!reader.includes('jumpToPage(1)'));
  assert.ok(reader.includes("onClose={() => setOpenModal(null)}"));
});

test('gift icon green kept; mic button uses v1.31 candidate gradient', () => {
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(reader.includes("const MIC_GREEN = '#34D399'"));
  assert.ok(reader.includes('style={{ stroke: MIC_GREEN }}'));
  assert.ok(reader.includes('linear-gradient(145deg,#10815f,#074d3c)'));
  assert.ok(reader.includes('linear-gradient(145deg,#d03b47,#9b1d2e)'));
  assert.ok(!reader.includes('stroke="#B45309"'));
});

test('gift premium pass: emerald/teal/gold, no orange/red clash, reserve kept', () => {
  const gift = read('app/hifz/components/ReaderGift.tsx');
  assert.ok(!/#F97316|#EA580C|#FB923C|#0EA5E9/.test(gift));
  assert.ok(gift.includes('var(--gold-grad)'));
  assert.ok(gift.includes('#34D399'));
  assert.ok(gift.includes('var(--ili-ad-banner-h, 0px)'));
});
