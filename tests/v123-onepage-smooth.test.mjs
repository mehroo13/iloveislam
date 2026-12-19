// tests/v123-onepage-smooth.test.mjs — v1.23: one-page bottom
// blank space fixed (full-width fit when width-limited, prev/next
// merged into the header strip, page centred when blank remains)
// + smoothness polish (press feedback, page turn, idle modal
// preload, contained overscroll).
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

test('one-page fit: width-limited is edge-to-edge, height-limited unchanged', () => {
  for (const ed of ['madani-1405', 'madani-1421', 'madani-1441', 'indopak', 'indopak-13', 'indopak-16']) {
    const spec = layout.mushafDesignSpec(ed);
    const frameH = layout.mushafFrameHeight(spec);
    // Tall area (fullscreen 390x844): page spans the full width.
    const tall = zoom.fitOnePageScale(390, 844, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
    assert.ok(Math.abs(spec.designWidth * tall - 390) < 0.01, `${ed} tall: full width`);
    assert.ok(frameH * tall + zoom.PAGE_NUMBER_ROW_H + zoom.ONE_PAGE_RESERVE_H <= 844, `${ed} tall: fits height`);
    // Short area: whole page + number row + reserve inside main.
    for (const [w, h] of [[360, 566], [390, 610], [412, 681], [390, 496]]) {
      const s = zoom.fitOnePageScale(w, h, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
      assert.ok(spec.designWidth * s <= w + 0.01, `${ed} ${w}x${h}: width inside`);
      assert.ok(frameH * s + zoom.PAGE_NUMBER_ROW_H + zoom.ONE_PAGE_RESERVE_H <= h + 0.01,
        `${ed} ${w}x${h}: page + number row inside viewport`);
    }
  }
  // scaledBox at the tall fit: L0/R0, no offset, no h-scroll.
  const spec = layout.mushafDesignSpec('madani-1405');
  const frameH = layout.mushafFrameHeight(spec);
  const base = zoom.fitOnePageScale(390, 844, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
  const box = zoom.scaledBox(390, spec.designWidth, frameH, 1, undefined, base);
  assert.equal(box.offsetX, 0);
  assert.equal(box.innerW, 390);
});

test('prev/next merged into header strip; no 53px nav row', () => {
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(home.includes('data-testid="reader-prev-page"'), 'prev kept');
  assert.ok(home.includes('data-testid="reader-next-page"'), 'next kept');
  assert.ok(!home.includes('aria-label="Page navigation"'), 'separate nav row gone');
  assert.ok(home.includes("marginTop: 'auto'"), 'one-page section centred when blank remains');
  assert.ok(home.includes('ili-page-turn'), 'page-turn animation class');
  // Secondary surfaces no longer compensate for a gutter.
  for (const f of ['app/hifz/components/MushafPageView.tsx', 'app/hifz/components/MushafReader.tsx']) {
    assert.ok(!read(f).includes('fitOnePageScale(w + 12'), `${f}: no gutter compensation`);
  }
});

test('smoothness: press feedback, overscroll, idle modal preload', () => {
  const css = read('app/globals.css');
  assert.ok(css.includes('-webkit-tap-highlight-color: transparent'), 'no tap flash');
  assert.ok(css.includes('overscroll-behavior: contain'), 'contained overscroll');
  assert.ok(css.includes('.reader-root-safe button:active'), 'press feedback');
  assert.ok(css.includes('@keyframes ili-page-turn'), 'page turn keyframes');
  assert.ok(css.includes('prefers-reduced-motion: reduce'), 'reduced motion respected');
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(home.includes("import('./ReaderSettings')"), 'settings chunk warmed at idle');
  assert.ok(home.includes('ili-scroll'), 'scroll surface class');
});
