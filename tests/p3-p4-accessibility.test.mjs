// tests/p3-p4-accessibility.test.mjs — v1.16 P3/P4 regressions:
// practice tools must paint ink from theme variables (hardcoded
// #1C2420/#5B6B62 inline styles were unreadable in dark theme,
// qa18-p3 measured 1.03:1), and Android backup stays off (user
// data backup/restore is in-app; allowBackup=false, P4 decision).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, skipUnlessPresent } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('practice ink/muted use theme variables, not hardcoded hex', () => {
  for (const f of [
    'app/hifz/components/practice/shared.tsx',
    'app/hifz/components/PracticeClient.tsx',
  ]) {
    const src = read(f);
    assert.match(src, /INK = 'var\(--t-ink\)'/, f);
    assert.match(src, /MUTED = 'var\(--t-muted\)'/, f);
    assert.doesNotMatch(src, /INK = '#1C2420'/, f);
    assert.doesNotMatch(src, /MUTED = '#5B6B62'/, f);
  }
  // The variables must be defined for light and dark.
  const css = read('app/globals.css');
  assert.match(css, /--t-ink: #12241B;/);
  assert.match(css, /\[data-theme="dark"\] \{[^}]*--t-ink: #EAF7EF;/s);
  assert.match(css, /\[data-theme="dark"\] \{[^}]*--t-muted: #AAC4B4;/s);
});

test('AndroidManifest: allowBackup=false, mic permissions kept', { skip: skipUnlessPresent('android') }, () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:allowBackup="false"/);
  assert.doesNotMatch(manifest, /android:allowBackup="true"/);
  assert.match(manifest, /android\.permission\.RECORD_AUDIO/);
  assert.match(manifest, /android\.permission\.MODIFY_AUDIO_SETTINGS/);
  assert.match(manifest, /android\.permission\.INTERNET/);
});
