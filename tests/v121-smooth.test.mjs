// tests/v121-smooth.test.mjs — v1.21 smoothness guards: per-page
// highlight/mistake scoping, batched justification, transform
// pinch, skeleton placeholders, binary-search scroll tracking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('highlight/mistake scoping: mounted pages get only their own keys', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('highlightedForPage(pg.page, pg.verses)'));
  assert.ok(s.includes('mistakesForPage(pg.page, pg.verses)'));
  assert.ok(!s.includes('pg.page <= visiblePage + 2\n                                  ? displayHighlightedWords'),
    'dead NO_HIGHLIGHT window condition gone');
  assert.ok(s.includes('NO_MISTAKES'));
});

test('justification batched: all clones, all reads, then writes; stamped lines skipped', () => {
  const k = read('app/hifz/lib/kashida.ts');
  assert.ok(k.includes('needMeasure'));
  assert.ok(k.includes('dataset.justifyKey'));
  assert.ok(!k.includes('function measureNatural'), 'interleaved clone-measure gone');
});

test('pinch transform during gesture, zoom commit on release (3 surfaces)', () => {
  for (const f of [
    'app/hifz/components/ReaderScreen.tsx',
    'app/hifz/components/MushafReader.tsx',
    'app/hifz/components/MushafPageView.tsx',
  ]) {
    const s = read(f);
    assert.ok(s.includes('scale(${'), `${f} transform scale`);
    assert.ok(s.includes('willChange'), f);
  }
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(!reader.includes('el.style.zoom = String(box.renderScale)'),
    'no CSS zoom write per pinch move');
});

test('skeleton placeholder + direction-aware window + binary search', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('repeating-linear-gradient'));
  assert.ok(s.includes('scrollDir === 1'));
  assert.ok(s.includes('const mid = (lo + hi) >> 1'));
});
