// Surah-start landing sliver (2026-12-29): heading flush to top,
// no previous-surah line visible; non-start restores keep 14px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('app/hifz/components/ReaderScreen.tsx', 'utf8');

test('surah starts land flush, other ayahs keep restore offset', () => {
  assert.ok(src.includes("ayah && /:1$/.test(ayah) ? 0 : RESTORE_TOP_PX"));
  assert.ok(src.includes('top - landingTopPx(pending.ayah)'));
  assert.ok(!src.includes('top - RESTORE_TOP_PX'), 'raw offset landing must not remain');
});
