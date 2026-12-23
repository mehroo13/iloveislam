import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const css = readFileSync(join(repoRoot, 'app/globals.css'), 'utf8');
const page = readFileSync(join(repoRoot, 'app/hifz/components/MushafFixedPage.tsx'), 'utf8');
const sw = readFileSync(join(repoRoot, 'public/sw.js'), 'utf8');

test('mushaf faces use bundled glyph fallback only, never system fonts', () => {
  // v2.0 alias var (SHA-verified packaged face) with the bundled
  // Scheherazade glyph fallback kept; never a system face.
  assert.match(css, /\.font-mushaf-indopak \{\s*font-family: var\(--ili-face-IndoPakNastaleeq, 'IndoPakNastaleeq'\), 'Scheherazade New';/);
  assert.match(css, /\.font-mushaf-madani \{\s*font-family: var\(--ili-face-UthmanicHafs, 'UthmanicHafs'\), 'Scheherazade New';/);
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
  assert.match(sw, /hifz-v3\.2\.0/);
  assert.match(sw, /hifz-static-v14/);
});

test('waqf cluster rendered as SVG, canonical marks sr-only, narrow scope', () => {
  assert.match(page, /data-waqf-cluster/);
  assert.match(page, /splitTrailingWaqf\(nastWord\)/);
  const glyphs = readFileSync(join(repoRoot, 'app/hifz/lib/waqf-glyphs.ts'), 'utf8');
  for (const cp of ['0615', '06DF', '06D9', '06DA', '06DB', '0617'])
    assert.ok(glyphs.includes(`\\u${cp}`), `glyph ${cp}`);
});

test('tofu codepoints U+0615/U+06DF/U+06D9 verified + font URLs cache-busted', () => {
  const css2 = readFileSync(join(repoRoot, 'app/globals.css'), 'utf8');
  assert.match(page, /\\u06DF\\u0615\\u06D9\\uF500/);
  assert.match(css2, /indopak-nastaleeq\.woff2\?v=20261220/);
  assert.match(css2, /scheherazade-new-arabic-400\.woff2\?v=20261220/);
});
