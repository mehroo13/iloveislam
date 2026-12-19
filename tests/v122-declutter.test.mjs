// tests/v122-declutter.test.mjs — v1.22: attribution moved off
// reading pages to Settings -> Credits (reserve reclaimed, page
// bigger), fullscreen swipe both directions, one-page Fit parity
// incl. immersive height change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/mushaf-zoom.ts',
  'app/hifz/lib/mushaf-fixed-layout.ts',
  'app/hifz/lib/mushaf-edition.ts',
);
const zoom = load('app/hifz/lib/mushaf-zoom.ts');
const layout = load('app/hifz/lib/mushaf-fixed-layout.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

function tsxFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

test('one-page reserve reclaimed: page scale grows, whole page still fits', () => {
  assert.equal(zoom.ONE_PAGE_RESERVE_H, 8);
  for (const ed of ['madani-1405', 'madani-1421', 'madani-1441', 'indopak', 'indopak-13', 'indopak-16']) {
    const spec = layout.mushafDesignSpec(ed);
    const frameH = layout.mushafFrameHeight(spec);
    for (const [w, h] of [[390, 496], [390, 600], [360, 560]]) {
      const before = zoom.fitOnePageScale(w, h, spec.designWidth, frameH, undefined, 80);
      const after = zoom.fitOnePageScale(w, h, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
      assert.ok(after >= before, `${ed} ${w}x${h}: scale not smaller`);
      assert.ok(
        frameH * after + zoom.PAGE_NUMBER_ROW_H + zoom.ONE_PAGE_RESERVE_H <= h + 0.01,
        `${ed} ${w}x${h}: page + number row inside viewport`,
      );
    }
  }
});

test('no attribution footer on any page; credits live in Settings', () => {
  for (const f of tsxFiles(join(repoRoot, 'app'))) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!s.includes('<Attribution'), `${f}: no Attribution footer`);
  }
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  assert.ok(settings.includes('export function CreditsScreen'), 'Credits screen exists');
  assert.ok(settings.includes('{ATTRIBUTION}'), 'full credit text kept in Credits');
  const shell = read('app/hifz/components/ReaderSettings.tsx');
  assert.ok(shell.includes("'credits'"), 'Credits row wired');
  assert.ok(shell.includes('APP_SECTION'), 'Credits in app section');
  assert.ok(!shell.includes('installApp'), 'no install-app row/screen in app (v1.24)');
  // Legal surfaces untouched.
  assert.ok(read('app/privacy/page.tsx').length > 1000, 'privacy kept');
});

test('fullscreen swipe turns both ways; Fit swipe not disabled', () => {
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(home.includes('swipePageFitsWidth'), 'fit-width swipe eligibility');
  assert.ok(!home.includes("pageFlowRef.current === 'page' && mushafZoomRef.current > 1.01"),
    'old zoom>1.01 swipe disable gone');
  assert.ok(home.includes('if (isContinuous && !immersive) return;'),
    'continuous turns only in fullscreen');
  assert.ok(home.includes("data-testid=\"immersive-next-page\""), 'left edge = next');
  assert.ok(home.includes("data-testid=\"immersive-prev-page\""), 'right edge = previous');
  assert.ok(home.includes('onPointerCancel={() => {'), 'cancel never turns');
  const pv = read('app/hifz/components/MushafPageView.tsx');
  assert.ok(pv.includes('fullscreen swipe: left-to-right = next page'), 'page view swipe');
});

test('immersive height change preserves Fit render width', () => {
  // Geometry: Fit zoom over old base, counter-adjusted for new
  // base, renders exactly availW again.
  const spec = layout.mushafDesignSpec('madani-1405');
  const frameH = layout.mushafFrameHeight(spec);
  const w = 390;
  const baseOld = zoom.fitOnePageScale(w, 496, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
  const fitZoom = zoom.fillWidthUserZoom(w, spec.designWidth, baseOld);
  const baseNew = zoom.fitOnePageScale(w, 844, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
  const adjusted = zoom.clampUserZoom(fitZoom * (baseOld / baseNew));
  const box = zoom.scaledBox(w, spec.designWidth, frameH, adjusted, undefined, baseNew);
  assert.ok(Math.abs(box.scaledW - w) <= 0.5, `scaledW ${box.scaledW} == ${w}`);
  assert.equal(box.offsetX, 0);
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(home.includes('prevMainSizeRef'), 'home reader counter-adjusts');
});
