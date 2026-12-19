// tests/v120-fit.test.mjs — v1.20 single change: Fit fills the
// full available width edge to edge (no side space), every
// edition, continuous + one-page. Base scales, A+/A- zoom,
// layout and flow preference are unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
const EDITIONS = ['madani-1405', 'madani-1421', 'madani-1441', 'indopak', 'indopak-13', 'indopak-16'];

test('Fit scale = availW/pageW exactly, every edition, phone widths', () => {
  for (const ed of EDITIONS) {
    const spec = layout.mushafDesignSpec(ed);
    for (const w of [320, 360, 390, 412, 430, 520]) {
      const s = zoom.fillWidthScale(w, spec.designWidth);
      assert.ok(Math.abs(spec.designWidth * s - w) < 1e-9, `${ed} ${w}: page spans full width`);
    }
  }
});

test('Fit user zoom over each flow base lands edge to edge, no offset/scroll', () => {
  for (const ed of EDITIONS) {
    const spec = layout.mushafDesignSpec(ed);
    const frameH = layout.mushafFrameHeight(spec);
    for (const [w, h] of [[360, 560], [390, 600], [412, 640], [390, 700]]) {
      // Continuous base: fit-width with gutters.
      const contBase = zoom.fitWidthScale(w, spec.designWidth);
      const contZoom = zoom.fillWidthUserZoom(w, spec.designWidth, contBase);
      const cont = zoom.scaledBox(w, spec.designWidth, frameH, contZoom);
      assert.ok(Math.abs(cont.scaledW - w) <= 0.5, `${ed} continuous ${w}: scaledW ${cont.scaledW}`);
      assert.equal(cont.offsetX, 0, `${ed} continuous ${w}: no left gap`);
      assert.equal(cont.innerW, w, `${ed} continuous ${w}: no horizontal scroll`);
      // One-page base: fit-page (width AND height) + reserve.
      const pageBase = zoom.fitOnePageScale(w, h, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
      const pageZoom = zoom.fillWidthUserZoom(w, spec.designWidth, pageBase);
      const page = zoom.scaledBox(w, spec.designWidth, frameH, pageZoom, undefined, pageBase);
      assert.ok(Math.abs(page.scaledW - w) <= 0.5, `${ed} one-page ${w}x${h}: scaledW ${page.scaledW}`);
      assert.equal(page.offsetX, 0, `${ed} one-page ${w}x${h}: no left gap`);
      assert.equal(page.innerW, w, `${ed} one-page ${w}x${h}: no horizontal scroll`);
      // Height may exceed the viewport (intended); still fully
      // sized for scroll/pan, aspect preserved.
      assert.ok(Math.abs(page.scaledH / page.scaledW - frameH / spec.designWidth) < 1e-9,
        `${ed}: aspect preserved`);
    }
  }
});

test('non-Fit zooms keep v1.16 gutter/centring exactly', () => {
  const z1 = zoom.scaledBox(390, 780, 1176, 1);
  assert.ok(Math.abs(z1.scaledW - 378) < 0.001, 'zoom 1 continuous = width minus gutters');
  assert.equal(z1.offsetX, zoom.ZOOM_GUTTER);
  const z2 = zoom.scaledBox(390, 780, 1176, 2);
  assert.equal(z2.offsetX, zoom.ZOOM_GUTTER, 'zoomed page starts at gutter');
  assert.equal(z2.innerW, z2.scaledW + zoom.ZOOM_GUTTER * 2, 'both edges reachable by pan');
  const zHalf = zoom.scaledBox(390, 780, 1176, 0.5);
  assert.ok(Math.abs(zHalf.offsetX - (390 - zHalf.scaledW) / 2) < 0.001, 'narrow page centred');
});

test('all three Fit controls fill width; no whole-page Fit remains', () => {
  for (const f of [
    'app/hifz/components/ReaderScreen.tsx',
    'app/hifz/components/MushafReader.tsx',
    'app/hifz/components/MushafPageView.tsx',
  ]) {
    const s = read(f);
    assert.ok(s.includes('fitFillWidth'), `${f}: Fit fills width`);
    assert.ok(s.includes('fillWidthUserZoom'), `${f}: Fit uses fill-width zoom`);
    assert.ok(!s.includes('fitWholePage'), `${f}: whole-page Fit gone`);
    assert.equal((s.match(/data-testid="mushaf-fit"/g) || []).length, 1, `${f}: exactly one Fit`);
  }
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(!home.includes('fitPageUserZoom'), 'home Fit no longer fits height');
  // A+/A- whole-page zoom steps unchanged.
  assert.ok(home.includes('applyMushafZoom(mushafZoom / 1.25)'), 'A- step unchanged');
  assert.ok(home.includes('applyMushafZoom(mushafZoom * 1.25)'), 'A+ step unchanged');
});

test('pre-render ahead: bounded mount window, range + data ahead', () => {
  const home = read('app/hifz/components/ReaderScreen.tsx');
  // Mount window visible-1..visible+2 (max 4 pages in DOM).
  assert.ok(home.includes('pg.page >= visiblePage - 1 && pg.page <= visiblePage + 2'),
    'home mount window -1..+2');
  assert.ok(!home.includes('Math.abs(pg.page - visiblePage) <= 1'), 'old ±1 window gone');
  // Loaded range extends ~2 viewport heights below.
  assert.ok(home.includes('Math.max(1000, mainEl.clientHeight * 2)'), 'range extends ahead');
  // No separate data-prefetch effect: measured to break the mic
  // take at 2:255 (qa5); the range extension fetches ahead.
  assert.ok(!home.includes('prefetchCacheRef'), 'no prefetch cache competing with mic');
  // Memo not defeated by a fresh revealed-lines Set per render.
  assert.ok(home.includes('revealedLinesCacheRef'), 'revealed lines cached per page');
  const reader = read('app/hifz/components/MushafReader.tsx');
  assert.ok(reader.includes('const RENDER_AHEAD = 2'), 'secondary reader renders 2 ahead');
  assert.ok(reader.includes('const RENDER_BEHIND = 2'), 'secondary reader keeps 2 behind');
});
