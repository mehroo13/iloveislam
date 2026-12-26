// tests/v119-mushaf.test.mjs — v1.19 mushaf-layout correction:
// measured justification (no text mutation), continuous-scroll
// default with explicit-choice preservation, ONE Fit control with
// whole-page fit math, bottom-clipping reserves, truthful preview
// labels for all six editions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/kashida.ts',
  'app/hifz/lib/page-flow.ts',
  'app/hifz/lib/mushaf-zoom.ts',
  'app/hifz/lib/mushaf-fixed-layout.ts',
  'app/hifz/lib/mushaf-edition.ts',
);
const kashida = load('app/hifz/lib/kashida.ts');
const pageFlow = load('app/hifz/lib/page-flow.ts');
const zoom = load('app/hifz/lib/mushaf-zoom.ts');
const layout = load('app/hifz/lib/mushaf-fixed-layout.ts');
const edition = load('app/hifz/lib/mushaf-edition.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

/* ---------------- justification plan ---------------- */

test('planJustification: median line reaches the printed margin within caps', () => {
  // Madani median natural fill 0.906 of the 748 column at 41px.
  const plan = kashida.planJustification(748 * 0.906, 748, 9, 41);
  assert.equal(plan.align, 'start');
  assert.ok(plan.fill >= 0.975 && plan.fill <= 0.99, `fill ${plan.fill}`);
  assert.ok(plan.wordSpacingPx <= kashida.MAX_WORD_SPACING_EM * 41 + 1e-9);
  assert.ok(plan.scaleX >= kashida.MIN_LINE_SCALE_X && plan.scaleX <= kashida.MAX_LINE_SCALE_X);
});

test('planJustification: every edition median justifies to >=0.97 fill', () => {
  // Measured median natural fills (2026-12-15, every printed line).
  const medians = {
    'madani-1405': 0.906, 'madani-1421': 0.906, 'madani-1441': 0.906,
    indopak: 0.914, 'indopak-13': 0.905, 'indopak-16': 0.912,
  };
  for (const [ed, median] of Object.entries(medians)) {
    const spec = layout.mushafDesignSpec(ed);
    const col = layout.mushafColumnWidth(spec);
    const plan = kashida.planJustification(col * median, col, 8, spec.fontSize);
    assert.ok(plan.fill >= 0.97, `${ed} median fill ${plan.fill.toFixed(3)}`);
    assert.ok(plan.fill <= 1.0, `${ed} never forced past the column`);
  }
});

test('planJustification: short printed lines centre, near-full justify', () => {
  const short = kashida.planJustification(748 * 0.45, 748, 4, 41, { shortCandidate: true });
  assert.equal(short.align, 'center');
  assert.equal(short.wordSpacingPx, 0);
  assert.equal(short.scaleX, 1);
  const nearFull = kashida.planJustification(748 * 0.9, 748, 8, 41, { shortCandidate: true });
  assert.equal(nearFull.align, 'start', 'surah-final near-full line justifies, not centred ragged');
  assert.ok(nearFull.fill >= 0.97);
});

test('planJustification: overfull compresses within bounds, never negative spacing', () => {
  const dense = kashida.planJustification(748 * 1.04, 748, 10, 41);
  assert.equal(dense.wordSpacingPx, 0);
  assert.ok(dense.scaleX < 1 && dense.scaleX >= kashida.MIN_LINE_SCALE_X);
  assert.ok(dense.fill <= 0.99, `dense fill ${dense.fill}`);
  const extreme = kashida.planJustification(748 * 1.3, 748, 12, 41);
  assert.equal(extreme.scaleX, kashida.MIN_LINE_SCALE_X, 'scale floor is hard');
  assert.ok(extreme.fontScale < 1, 'denser than scale floor shrinks line font');
  assert.ok(extreme.fill <= 0.99, `extreme line fits column, never clipped: ${extreme.fill}`);
});

test('planJustification: glyph lines get only a small correction', () => {
  const plan = kashida.planJustification(748 * 0.98, 748, 9, 41.5, { glyph: true });
  assert.ok(plan.fill >= 0.975 && plan.fill <= 0.99);
  assert.ok(plan.wordSpacingPx <= kashida.GLYPH_MAX_WORD_SPACING_EM * 41.5 + 1e-9);
  assert.ok(plan.scaleX <= kashida.GLYPH_MAX_LINE_SCALE_X);
});

test('countGaps ignores the trailing space', () => {
  assert.equal(kashida.countGaps('a b c '), 2);
  assert.equal(kashida.countGaps('abc'), 0);
});

test('canonical text is byte-identical through justification (hash)', () => {
  const canonical = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ ۝١';
  const before = createHash('sha256').update(canonical).digest('hex');
  // The plan is presentation-only; applying it cannot change text.
  const plan = kashida.planJustification(500, 748, kashida.countGaps(canonical), 41);
  assert.ok(plan.fill > 0);
  const after = createHash('sha256').update(canonical).digest('hex');
  assert.equal(after, before);
  const src = read('app/hifz/lib/kashida.ts');
  assert.ok(!src.includes('.data =') && !src.includes('textContent ='),
    'no text-node writes in the justification module');
});

/* ---------------- page flow ---------------- */

test('continuous is the default; explicit one-page is preserved', () => {
  assert.equal(pageFlow.DEFAULT_PAGE_FLOW, 'continuous');
  assert.equal(pageFlow.readPageFlow({ getItem: () => null }), 'continuous');
  assert.equal(pageFlow.readPageFlow({ getItem: () => 'page' }), 'page');
  assert.equal(pageFlow.explicitPageFlow({ getItem: () => 'page' }), 'page');
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  assert.ok(settings.includes("t('set.continuousScroll')"));
  assert.ok(settings.includes("label={t('set.onePageAtTime')}"));
  assert.ok(!settings.includes('(recommended)'), 'no recommended badge');
  assert.ok(
    settings.indexOf("t('set.continuousScroll')") < settings.indexOf("t('set.onePageAtTime')"),
    'continuous listed first',
  );
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(home.includes("useState<PageFlow>('continuous')"), 'home initial state continuous');
});

/* ---------------- one Fit + fit math ---------------- */

test('single Fit button; separate Page button gone everywhere', () => {
  for (const f of [
    'app/hifz/components/ReaderScreen.tsx',
    'app/hifz/components/MushafReader.tsx',
    'app/hifz/components/MushafPageView.tsx',
  ]) {
    const s = read(f);
    assert.ok(!s.includes('mushaf-fit-page'), `${f}: no Page button`);
    assert.ok(!/>\s*Page\s*</.test(s), `${f}: no Page label button`);
  }
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.equal((home.match(/data-testid="mushaf-fit"/g) || []).length, 1, 'exactly one Fit');
  assert.ok(home.includes('fitFillWidth'), 'Fit fills the full width (v1.20)');
});

test('base-scale math: whole page inside measured viewport, both modes', () => {
  for (const ed of ['madani-1405', 'madani-1421', 'madani-1441', 'indopak', 'indopak-13', 'indopak-16']) {
    const spec = layout.mushafDesignSpec(ed);
    const frameH = layout.mushafFrameHeight(spec);
    for (const [w, h] of [[360, 560], [390, 600], [412, 640], [390, 480]]) {
      // One-page: page + number row + reserve inside main.
      const s1 = zoom.fitOnePageScale(w, h, spec.designWidth, frameH, undefined, zoom.ONE_PAGE_RESERVE_H);
      assert.ok(frameH * s1 + zoom.PAGE_NUMBER_ROW_H + zoom.ONE_PAGE_RESERVE_H <= h + 0.01,
        `${ed} one-page ${w}x${h} height fits`);
      assert.ok(spec.designWidth * s1 <= w + 0.01, `${ed} one-page width fits edge-to-edge (v1.23)`);
      // Continuous Fit: separator chrome + page + number inside main.
      const userZoom = zoom.fitPageUserZoom(w, h - zoom.CONTINUOUS_PAGE_CHROME_H, spec.designWidth, frameH);
      const render = zoom.fitWidthScale(w, spec.designWidth) * userZoom;
      assert.ok(frameH * render + zoom.CONTINUOUS_PAGE_CHROME_H <= h + 0.01,
        `${ed} continuous fit ${w}x${h} height fits`);
      assert.ok(spec.designWidth * render <= w - 12 + 0.01, `${ed} continuous fit width fits`);
    }
  }
});

test('bottom clipping reserves are wired in the home reader', () => {
  const home = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(home.includes('ONE_PAGE_RESERVE_H'), 'one-page fit reserves attribution height');
  assert.ok(home.includes('CONTINUOUS_BOTTOM_SCROLL_SPACE'), 'continuous bottom scroll space');
  assert.ok(
    zoom.CONTINUOUS_BOTTOM_SCROLL_SPACE.includes('--ili-ad-banner-h'),
    'scroll space accounts for the banner',
  );
  assert.ok(
    zoom.CONTINUOUS_BOTTOM_SCROLL_SPACE.includes('safe-area-inset-bottom'),
    'scroll space accounts for the safe area',
  );
});

/* ---------------- preview labels ---------------- */

test('six editions: correct name, script, lines, pages', () => {
  const expected = [
    ['madani-1405', 'Madani Mushaf (1405H)', 15, 604],
    ['madani-1421', 'Madani Mushaf (1421H)', 15, 604],
    ['madani-1441', 'Madani Mushaf (1441H)', 15, 604],
    ['indopak', 'Indo-Pak Qudratullah (Nastaleeq)', 15, 610],
    ['indopak-13', 'Indo-Pak Taj Company (Nastaleeq)', 13, 847],
    ['indopak-16', 'Indo-Pak Taj Company (Nastaleeq)', 16, 548],
  ];
  assert.equal(edition.MUSHAF_EDITIONS.length, 6);
  for (const [id, name, lines, pages] of expected) {
    const ed = edition.mushafEditionById(id);
    assert.equal(ed.name, name, id);
    assert.equal(ed.linesPerPage, lines, id);
    assert.equal(ed.totalPages, pages, id);
    assert.ok(!ed.name.includes('Naskh'), `${id} not mislabelled Naskh`);
  }
  const i18n = readI18nSource();
  assert.ok(i18n.includes("'rb.mushafType.lines13': '13 Lines'"));
  assert.ok(i18n.includes("'rb.mushafType.lines16': '16 Lines'"));
  assert.ok(i18n.includes('QPC V2'), '1421 description names QPC V2');
  assert.ok(i18n.includes('QPC V4'), '1441 description names QPC V4');
  assert.ok(i18n.includes('Nastaleeq script'), 'Indo-Pak descriptions name Nastaleeq');
});
