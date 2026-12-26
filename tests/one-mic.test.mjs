// tests/one-mic.test.mjs — ONE MIC ONLY. The single web Tilawa mic
// (best grading logic folded into tilawa.ts); no Native/Improved
// selector, compare, calibration/dataset or native-diagnostics UI,
// no NativeMic/NativeCapture plugin, no dev.tilawa Android dep.
// Stored native/improved prefs migrate to 'original' on read;
// Lite/Full model choice and tap-to-listen are preserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource, skipUnlessPresent } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/recitation-studio.ts');
const S = load('app/hifz/lib/recitation-studio.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('prefs migration: native/improved/bogus read back as the one mic', () => {
  assert.equal(S.resolveStudioPrefs(null).micVariant, 'original');
  assert.equal(S.resolveStudioPrefs({ micVariant: 'original' }).micVariant, 'original');
  assert.equal(S.resolveStudioPrefs({ micVariant: 'improved' }).micVariant, 'original');
  assert.equal(S.resolveStudioPrefs({ micVariant: 'native' }).micVariant, 'original');
  assert.equal(S.resolveStudioPrefs({ micVariant: 'bogus' }).micVariant, 'original');
  // Legacy tester/native keys are dropped, everything else preserved.
  const migrated = S.resolveStudioPrefs({
    micVariant: 'native', nativePerformance: 'highAccuracy',
    nativeCapture: true, calibration: { samples: 9 },
    testRecorder: true, tajweedDev: true,
    engine: 'full', mode: 'follow', hide: 'ayah', tapListen: false,
  });
  for (const k of ['nativePerformance', 'nativeCapture', 'calibration',
    'testRecorder', 'tajweedDev']) {
    assert.ok(!(k in migrated), k);
  }
  assert.equal(migrated.engine, 'full'); // Lite/Full choice stays
  assert.equal(migrated.mode, 'follow');
  assert.equal(migrated.hide, 'ayah');
  assert.equal(migrated.tapListen, false);
  assert.equal(S.resolveStudioPrefs(null).engine, 'lite'); // Lite default stays
  assert.equal(S.resolveStudioPrefs({ engine: 'auto' }).engine, 'auto');
});

test('no variant selector / compare / calibration / native UI remains', () => {
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  const coach = read('app/hifz/components/RecitationCoach.tsx');
  for (const src of [settings, reader, coach]) {
    assert.doesNotMatch(src, /mic\.variant|settings-mic-variant|MicExtras|native-mic|NativeMic|nmic\.|miccmp|engineMicVariant/);
  }
  assert.doesNotMatch(settings, /settings-native-capture|settings-test-recorder|settings-tajweed-dev|settings-native-performance|settings-native-diagnostics/);
  assert.doesNotMatch(reader, /native-practice-only|mic-use-original|isNative|nativeCapture|getNativeCapture/);
  // The one mic's settings survive: detect-mistakes, microphone note,
  // Studio, planner, display, Lite/Full model picker.
  for (const id of ['settings-detect-mistakes']) {
    assert.ok(settings.includes(id), id);
  }
  assert.ok(settings.includes('<RecitationModelPicker />'));
  assert.ok(settings.includes("t('set.microphone')"));
  assert.ok(reader.includes('data-testid="reader-tap-listen"'));
  assert.ok(reader.includes('data-testid="mic-cancel-loading"'));
});

test('deleted files and Android dep/plugin registrations are gone', { skip: skipUnlessPresent('android') }, () => {
  for (const p of [
    'app/hifz/components/MicExtras.tsx',
    'app/hifz/lib/native-mic.ts',
    'android/app/src/main/java/life/iloveislam/app/NativeMicPlugin.kt',
    'android/app/src/main/java/life/iloveislam/app/NativeCapturePlugin.java',
  ]) {
    assert.equal(existsSync(join(repoRoot, p)), false, p);
  }
  const gradle = read('android/app/build.gradle');
  assert.doesNotMatch(gradle, /dev\.tilawa:tilawa-android/);
  const main = read('android/app/src/main/java/life/iloveislam/app/MainActivity.java');
  assert.doesNotMatch(main, /NativeMicPlugin|NativeCapturePlugin/);
  // Web-mic permissions path untouched.
  assert.match(main, /RECORD_AUDIO/);
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /MODIFY_AUDIO_SETTINGS/);
  assert.match(manifest, /RECORD_AUDIO/);
});

test('tilawa: single mic always uses best grading, legacy variant ignored', () => {
  const tilawa = read('app/hifz/lib/tilawa.ts');
  assert.match(tilawa, /ONE MIC ONLY/);
  assert.match(tilawa, /const micVariant: MicVariant = 'original';/);
  assert.doesNotMatch(tilawa, /micVariant === 'improved'|if \(improved|!improved|improved &&/);
  // Best-logic pieces are unconditional now.
  assert.match(tilawa, /mode: 'weighted'/);
  assert.match(tilawa, /anchorFloorIndex = scoringFloorIndex;/);
  assert.match(tilawa, /classifyImproved\(/);
  assert.match(tilawa, /mergeDecisionImproved\(\{/);
  assert.match(tilawa, /export const TAP_BUFFER_MIN_MS = 60;/);
  assert.match(tilawa, /gradingFallback/);
  assert.doesNotMatch(tilawa, /micVariantFallback/);
});

test('i18n: variant/native/compare keys gone, mic-quality keys kept x13', () => {
  const i18n = readI18nSource();
  assert.doesNotMatch(i18n, /'(mic\.variant\w*|nmic\.[\w]+|miccmp\.[\w]+|cal\.[\w]+)':/);
  for (const k of ['micq.good', 'micq.silent', 'micq.clipping',
    'micq.tooQuiet', 'micq.noisy', 'micq.interrupted']) {
    assert.equal((i18n.match(new RegExp(`'${k.replace('.', '\\.')}':`, 'g')) ?? []).length, 13, k);
  }
});
