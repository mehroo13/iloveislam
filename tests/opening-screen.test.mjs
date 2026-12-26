// tests/opening-screen.test.mjs — v1.12 Bismillah opening guard.
//
// v1.11 bug (Mehran's phone): Back from any feature landed on the
// Bismillah opening screen and it stuck. The old screen was a
// server-rendered div hidden by an external /opening.js script;
// React 19 hoists/dedupes <script src>, so on soft navigation back
// home the div re-rendered visible but the script never re-ran.
// These assertions keep the replacement's guarantees in place:
// component-owned dismissal on every mount, once-per-launch gates,
// a CSS auto-hide fallback, cream (not green), and no opening.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, skipUnlessPresent } from './helpers.mjs';

const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');
const component = read('app/components/OpeningScreen.tsx');
const page = read('app/page.tsx');
const css = read('app/globals.css');
const openingCss = css.slice(css.indexOf('.ili-opening {'),
  css.indexOf('.ili-opening.ili-opening-hide') + 200);

test('home route renders the component, not a script-hidden div', () => {
  assert.match(page, /<OpeningScreen \/>/);
  assert.doesNotMatch(page, /<script src="\/opening\.js" \/>/);
  assert.doesNotMatch(page, /id="ili-opening"/);
});

test('public/opening.js is gone (nothing may depend on it re-running)', () => {
  assert.equal(existsSync(join(repoRoot, 'public/opening.js')), false);
});

test('dismissal is decided in a layout effect on every mount', () => {
  // Runs before paint on soft-nav remounts too — this is what stops
  // the screen re-showing (and sticking) on Back.
  assert.match(component, /useLayoutEffect/);
  assert.match(component, /shouldShowOnColdLaunch\(\)/);
  assert.match(component, /setPhase\('gone'\)/);
});

test('once per launch: module flag + sessionStorage seen gates', () => {
  assert.match(component, /let seenThisLaunch = false/);
  assert.match(component, /if \(seenThisLaunch\) return false/);
  assert.match(component, /sessionStorage\.getItem\(SEEN_KEY\) === '1'/);
  assert.match(component, /sessionStorage\.setItem\(SEEN_KEY, '1'\)/);
});

test('never on the website, never when arriving by navigation', () => {
  assert.match(component, /Capacitor[^\n]*=== 'undefined'/);
  assert.doesNotMatch(component, /history\.length > 1\) return false/);
});

test('CSS fallback auto-hides even if JS timers/hydration fail', () => {
  assert.match(openingCss, /animation: ili-opening-auto-hide/);
  assert.match(css, /@keyframes ili-opening-auto-hide \{\s*to \{ opacity: 0; visibility: hidden; pointer-events: none; \}/);
  assert.match(openingCss, /\.ili-opening\.ili-opening-hide \{\s*opacity: 0; visibility: hidden; pointer-events: none;/);
});

test('cream design, no emerald background left in the opening CSS', () => {
  assert.match(openingCss, /#fffbf2/i);
  assert.doesNotMatch(openingCss, /#14532d|#0a2019/);
  assert.doesNotMatch(openingCss, /background:[^;]*#102e26/);
});

test('native splash background is cream to match', { skip: skipUnlessPresent('android') }, () => {
  const colors = read('android/app/src/main/res/values/colors.xml');
  assert.match(colors, /<color name="splash_background">#FFFBF2<\/color>/);
});
