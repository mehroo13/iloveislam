import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync('app/globals.css','utf8');
const cfg = readFileSync('next.config.ts','utf8');
test('no var() in @font-face descriptors (invalid, drops rule)', () => {
  assert.ok(!/@font-face[^}]*var\(/.test(css));
  for (const f of ['UthmanicHafs','IndoPakNastaleeq','surahnames'])
    assert.ok(css.includes(`font-family: '${f}';`), f);
});
test('CSP allows per-page QPC font host', () => {
  assert.ok(cfg.includes("font-src 'self' data: https://verses.quran.foundation"));
  assert.ok(cfg.includes("connect-src 'self' https://verses.quran.foundation"));
});
