// v1.35 — mushaf scrolling wobble fix.
// Root cause: html[data-ili-perf="smooth"] * { transition-duration:.15s }
// with the default transition-property:all animated every layout
// change (page containers/placeholders/lines/spacers tweened
// width/height/margin/zoom), and scroll compensators chased the
// intermediate heights. Measured pre-fix: 76 reverse / 174 shift /
// 128 movement frames at unchanged scrollTop, heights 301–1222px;
// scoped off: 0/0/0, stable ~593px.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const css = read('app/globals.css');
const mushafReader = read('app/hifz/components/MushafReader.tsx');
const readerScreen = read('app/hifz/components/ReaderScreen.tsx');
const fixedPage = read('app/hifz/components/MushafFixedPage.tsx');

const LAYOUT_PROPS = [
  'width', 'height', 'top', 'left', 'right', 'bottom',
  'margin', 'padding', 'font-size', 'zoom', 'inset',
];

test('smooth perf never creates a universal transition duration', () => {
  // The exact bug shape must be gone: duration on * / *::before / *::after.
  assert.doesNotMatch(
    css,
    /\[data-ili-perf="smooth"\]\s*\*[^,{]*\{[^}]*transition-duration/,
  );
  // No rule anywhere sets transition-duration on a bare universal selector
  // in smooth mode (battery/light/reduce kill-switch sets 0s — allowed).
  for (const m of css.matchAll(/html\[data-ili-perf="smooth"\][^{]+\{([^}]+)\}/g)) {
    if (/transition-duration/.test(m[1])) {
      assert.ok(
        !/^\s*\*/.test(m[0].slice(m[0].indexOf(']') + 1)),
        `smooth duration must be control-scoped: ${m[0].slice(0, 120)}`,
      );
    }
  }
});

test('smooth perf restricts transition-property to paint/compositor props', () => {
  const m = css.match(
    /html\[data-ili-perf="smooth"\] \*,html\[data-ili-perf="smooth"\] \*::before,html\[data-ili-perf="smooth"\] \*::after\{\s*transition-property:([^}]+)\}/,
  );
  assert.ok(m, 'smooth transition-property whitelist exists');
  const props = m[1].split(',').map((s) => s.trim());
  for (const p of props) {
    assert.ok(!LAYOUT_PROPS.some((l) => p === l || p.startsWith(`${l}-`)),
      `layout property ${p} must not transition in perf mode`);
  }
  // UI animation is preserved, not killed.
  for (const p of ['transform', 'opacity', 'background-color', 'color']) {
    assert.ok(props.includes(p), `${p} still animates`);
  }
});

test('smooth 150ms cap is scoped to UI controls only', () => {
  const m = css.match(/html\[data-ili-perf="smooth"\] :is\(button,a,input[^{]+\{([^}]+)\}/);
  assert.ok(m, 'control-scoped duration cap exists');
  assert.match(m[1], /transition-duration:min\(150ms,150ms\)/);
  // No mushaf/content selector in the capped list.
  assert.doesNotMatch(m[0], /mushaf|reader-word|data-fixed|data-page/);
});

test('toggle-knob slide preserved (out-of-flow exception only)', () => {
  assert.match(css, /\[data-ili-perf="smooth"\] \.toggle-knob\{\s*transition-property:[^}]*inset-inline-start/);
});

test('mushaf layout-critical elements have transition:none in all modes', () => {
  for (const sel of [
    '[data-mushaf-page]', '[data-mushaf-continuous]', '[data-mushaf-inner]',
    '[data-frame-page]', '[data-page-placeholder]', '[data-page-separator]',
    '[data-page-spacer]', '[data-mushaf-zoomcol]', '[data-fixed-page]',
    '[data-fixed-slot]', '[data-scaled-fixed-page]', '[data-text-ayah]',
    '.ili-mushaf-slot', '.ili-mushaf-placeholder', '.mushaf-line',
  ]) {
    assert.ok(css.includes(sel), `${sel} protected`);
  }
  assert.match(css, /\.mushaf-line\{\s*transition:none!important\}/);
  // Printed-line descendants too, except the paint-only word wash.
  assert.match(css, /\[data-fixed-page\] :not\(\.reader-word\)\{transition:none!important\}/);
  assert.match(css, /\.reader-word\[data-ili-state\]\{transition:background-color \.1s\}/);
});

test('reduced-motion / battery / light kill-switch preserved', () => {
  assert.match(css, /html\[data-ili-reduce\][\s\S]{0,400}transition-duration:0s!important/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{transition-duration:\.01ms!important/);
});

test('MushafReader slot/placeholder/failed are exact frame height from spec', () => {
  assert.match(mushafReader, /const frameH = mushafFrameHeight\(spec\)/);
  assert.match(mushafReader, /className="ili-mushaf-slot flex"[\s\S]{0,160}height: frameH/);
  assert.match(mushafReader, /width: spec\.designWidth, height: frameH, flexShrink: 0/);
  // Placeholder sized by spec, not by measured height, with aspect ratio.
  assert.match(mushafReader, /data-page-placeholder=\{page\}[\s\S]{0,300}height: frameH,[\s\S]{0,120}aspectRatio: `\$\{spec\.designWidth\} \/ \$\{frameH\}`/);
  assert.doesNotMatch(mushafReader, /height: height \?\? mushafFrameHeight/);
  // Failed state no longer collapses.
  assert.match(mushafReader, /ili-mushaf-placeholder flex flex-col[\s\S]{0,200}height: frameH/);
  // No hardcoded page height.
  assert.doesNotMatch(mushafReader, /height: (593|1176|1222)\b/);
});

test('ResizeObserver compensation is batched and exact-height aware', () => {
  const ro = mushafReader.slice(mushafReader.indexOf('const observer = new ResizeObserver'));
  const body = ro.slice(0, ro.indexOf('slotObserverRef.current = observer'));
  assert.match(body, /let compensate = 0/);
  assert.match(body, /compensate \+= \(h - old\) \* scaleRef\.current/);
  // Exactly one scroll write per callback.
  assert.equal((body.match(/window\.scrollBy/g) || []).length, 1);
  assert.match(body, /Math\.abs\(measured - exactH\) < 2 \? exactH : measured/);
});

test('current-page derivation has adjacent-boundary hysteresis', () => {
  assert.match(mushafReader, /best === cur \+ 1[\s\S]{0,160}top > probeY - 12\) return cur/);
  assert.match(mushafReader, /best === cur - 1[\s\S]{0,160}top < probeY \+ 12\) return cur/);
});

test('manual scroll during Listen respected + return-to-ayah affordance', () => {
  assert.match(mushafReader, /listenFollowRef/);
  assert.match(mushafReader, /if \(listenFollowRef\.current\) jumpToPage\(nextPage, 0, false\)/);
  assert.match(mushafReader, /if \(listenFollowRef\.current\) jumpToPage\(wp, 0, false\)/);
  assert.match(mushafReader, /window\.addEventListener\('touchmove', off, \{ passive: true \}\)/);
  assert.match(mushafReader, /window\.addEventListener\('wheel', off, \{ passive: true \}\)/);
  assert.match(mushafReader, /data-testid="listen-return-to-ayah"/);
  // No auto-follow without an active session: gesture listener is
  // gated on listenActive, jumps only inside the listen engine.
  assert.match(mushafReader, /if \(!listenActive\) return;[\s\S]{0,200}touchmove/);
});

test('ReaderScreen mounted/placeholder share the edition aspect box', () => {
  assert.match(readerScreen, /data-frame-page=\{pg\.page\}[\s\S]{0,400}aspectRatio: `\$\{mushafSpec\.designWidth\} \/ \$\{mushafFrameHeight\(mushafSpec\)\}`/);
  assert.match(readerScreen, /data-page-placeholder=\{pg\.page\}[\s\S]{0,400}aspectRatio: `\$\{mushafSpec\.designWidth\} \/ \$\{mushafFrameHeight\(mushafSpec\)\}`/);
  // Stable keys + direction-aware overscan window retained.
  assert.match(readerScreen, /key=\{pg\.page\}/);
  assert.match(readerScreen, /pg\.page >= visiblePage - 1 && pg\.page <= visiblePage \+ 2/);
  assert.match(readerScreen, /pg\.page >= visiblePage - 2 && pg\.page <= visiblePage \+ 1/);
  // Native momentum: no JS scroll hijack added; overflow-anchor off
  // (single manual prepend compensation, no double adjustment).
  assert.match(readerScreen, /\[overflow-anchor:none\]/);
});

test('ScaledFixedPage reserves height by aspect ratio before measure', () => {
  assert.match(fixedPage, /data-scaled-fixed-page[\s\S]{0,500}aspectRatio: `\$\{spec\.designWidth\} \/ \$\{mushafFrameHeight\(spec\)\}`/);
});

test('edition specs drive placeholder geometry (no hardcoded height)', () => {
  const layout = read('app/hifz/lib/mushaf-fixed-layout.ts');
  assert.match(layout, /export function mushafFrameHeight\(spec: MushafDesignSpec\): number \{\s*return spec\.linesPerPage \* spec\.slotHeight \+ spec\.paddingY \* 2;/);
  for (const ed of ['madani-1405', 'madani-1421', 'madani-1441', 'indopak', 'indopak-13', 'indopak-16']) {
    assert.ok(layout.includes(`'${ed}'`) || layout.includes(`${ed}:`), `${ed} spec present`);
  }
});
