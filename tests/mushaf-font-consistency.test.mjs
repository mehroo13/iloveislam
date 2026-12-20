import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const css = readFileSync(join(repoRoot, 'app/globals.css'), 'utf8');
const page = readFileSync(join(repoRoot, 'app/hifz/components/MushafFixedPage.tsx'), 'utf8');
const sw = readFileSync(join(repoRoot, 'public/sw.js'), 'utf8');

test('mushaf faces use bundled glyph fallback only, never system fonts', () => {
  assert.match(css, /\.font-mushaf-indopak \{\s*font-family: 'IndoPakNastaleeq', 'Scheherazade New';/);
  assert.match(css, /\.font-mushaf-madani \{\s*font-family: 'UthmanicHafs', 'Scheherazade New';/);
  assert.match(css, /font-synthesis: none;/);
});

test('no spellcheck/autocorrect on mushaf frame', () => {
  assert.match(page, /spellCheck=\{false\}/);
  assert.match(page, /autoCorrect="off"/);
});

test('indopak opening pages top-align; render gated on nastaleeq map', () => {
  assert.match(page, /layout\.special && spec\.script !== 'indopak'/);
  assert.match(page, /spec\.script === 'indopak' && !nastaleeq && !nastaleeqFailed/);
});

test('service worker cache bumped so stale font CSS purges', () => {
  assert.match(sw, /hifz-v3\.0\.9/);
  assert.match(sw, /hifz-static-v11/);
});
