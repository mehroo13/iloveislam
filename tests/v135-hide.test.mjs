// v1.35 — hide toggle: tap hidden ayah reveals whole ayah, tap the
// same ayah again hides it back. Peek logged only on reveal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, readI18nSource } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const page = read('app/hifz/components/MushafFixedPage.tsx');
const alt = read('app/hifz/components/ReaderAltViews.tsx');

test('mushaf word-mask: reveal whole ayah, tap again hides back', () => {
  assert.match(page, /revealPeekedAyah\(g\.verseKey\)/);
  assert.match(page, /function hidePeekedAyah/);
  assert.match(page, /hidePeekedAyah\(g\.verseKey\)/);
  assert.match(page, /const peekToggleBack = peekedAyahWord && !highlighted && !mistake/);
  // Peek log only on reveal: hide path never calls onRevealLine.
  const hideAt = page.indexOf('hidePeekedAyah(g.verseKey)');
  assert.ok(!page.slice(hideAt, hideAt + 200).includes('onRevealLine'));
  // Long-press precedence on both directions.
  assert.match(page, /wordMasked \? \(e: React\.MouseEvent\) => \{ e\.stopPropagation\(\); if \(consumeWordLongPress\(\)/);
  assert.match(page, /peekToggleBack \? \{\s+onClick: \(e: React\.MouseEvent\) => \{\s+e\.stopPropagation\(\);\s+if \(consumeWordLongPress\(\)/);
  // aria-pressed both states + keyboard toggle.
  assert.match(page, /'aria-pressed': false/);
  assert.match(page, /'aria-pressed': true/);
  assert.match(page, /reader\.hideToggleAria/);
});

test('mushaf line-blur: re-hide overlay, lit/mistake/button precedence', () => {
  assert.match(page, /rehiddenLinesShared/);
  assert.match(page, /setLineRehidden\(lineKey, true\)/);
  assert.match(page, /setLineRehidden\(lineKey, false\)/);
  assert.match(page, /t\.closest\('\.mistake-word'\) \|\| t\.closest\('\.highlight-green'\)/);
  assert.match(page, /'data-hide-toggle': 'line'/);
  // Bismillah slots toggle too.
  assert.match(page, /bismillahToggleBack/);
  assert.match(page, /const toggleBack = hideMode === 'line-blur' && !hidden/);
});

test('reader alt views: 3 sites toggle, peek only on reveal', () => {
  assert.match(alt, /useRehiddenVerses/);
  assert.match(alt, /verseHidden\(hideVerses, revealed, rehidden, key\)/);
  assert.match(alt, /verseHidden\(hideVerses, revealed, rehidden, bKey\)/);
  // Continuous + translation + Bismillah all re-hide.
  assert.ok((alt.match(/setVerseRehidden\(key, true\)/g) ?? []).length >= 3);
  assert.match(alt, /setVerseRehidden\(bKey, true\)/);
  // Reveal clears re-hide and logs via onReveal; hide never calls it.
  assert.match(alt, /setVerseRehidden\(key, false\);\s+onReveal\(key, versePeekInfo/);
  // Lit words play instead of toggling; mistake tooltip excluded.
  assert.match(alt, /closest\('\.highlight-green'\)/);
  assert.match(alt, /closest\('\.mistake-word'\)/);
  assert.match(alt, /consumeWordLongPress\(\)/);
  assert.match(alt, /'aria-pressed': !hidden/);
  assert.match(alt, /'aria-pressed': !bHidden/);
});

test('hint copy says tap again to hide, in all 13 languages', () => {
  const i18n = readI18nSource();
  assert.equal((i18n.match(/'studio\.tapRevealAyah':/g) ?? []).length, 13);
  assert.match(i18n, /Tap a hidden ayah to reveal the whole ayah\. Tap it again to hide it\./);
  assert.equal((i18n.match(/'reader\.hideToggleAria':/g) ?? []).length, 13);
});
