// tests/tilawa-engine-guard.test.mjs — Tilawa engine policy guards
// (v1.12 mic round, @tilawa/core 2.2.0 → 2.4.0).
//
// These lock in the sacred mic rules at the source level so a future
// dependency bump or adapter edit cannot silently break them:
//  - telemetry OFF: @tilawa/core sends anonymous usage counts +
//    error stacks to tilawa.dev BY DEFAULT from 2.3.0; the adapter
//    must pass `telemetry: false` (privacy promise + Play
//    data-safety declaration).
//  - Pronunciation Mode OFF: tajweed judgements are out of scope
//    (word accuracy only); the adapter never sets a pronunciation
//    policy, and the shipped model manifests support only the four
//    memorization classes.
//  - No report-to-Tilawa flow: it sends audio off-device.
//  - Energy VAD OFF at every listen() site: gating audio before the
//    model can clip soft word starts.
//  - Lite tier is the default everywhere (Mehran's 2026-12-14
//    decision, reversing the 2026-12-10 full default): bundled,
//    offline at once, identical A/B scores. Full is an explicit
//    Settings choice only, and every engine entry point resolves
//    the tier through lib/engine-tier.ts — no hardcoded tier, no
//    'auto', and the lite-fallback/downgrade notice can only ever
//    reach a user who chose Full.
//  - The installed package's model registry (bytes + SHA-256) still
//    matches the adapter's KNOWN_RECOGNITION_ASSETS and the bundled
//    lite assets, so an engine bump that changes models fails here
//    instead of bricking the offline fallback.
// Run: node --test tests/tilawa-engine-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const src = readFileSync(join(repoRoot, 'app/hifz/lib/tilawa.ts'), 'utf8');
const installed = JSON.parse(
  readFileSync(join(repoRoot, 'node_modules/@tilawa/core/package.json'), 'utf8'),
);
const registry = JSON.parse(
  readFileSync(join(repoRoot, 'node_modules/@tilawa/core/dist/models-v6.json'), 'utf8'),
);
const tierSrc = readFileSync(join(repoRoot, 'app/hifz/lib/engine-tier.ts'), 'utf8');
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

test('@tilawa/core is pinned exactly and the installed copy matches the pin', () => {
  const pin = pkg.dependencies['@tilawa/core'];
  assert.match(pin, /^\d+\.\d+\.\d+$/, 'exact pin, no range — engine bumps are deliberate');
  assert.equal(installed.version, pin, 'node_modules matches package.json (run npm install)');
});

test('createTilawa is called with telemetry: false (on by default from 2.3.0)', () => {
  const callAt = src.indexOf('return createTilawa({');
  assert.notEqual(callAt, -1, 'the single createTilawa call site exists');
  const callBlock = src.slice(callAt, callAt + 3000);
  assert.match(callBlock, /telemetry:\s*false/, 'telemetry must be explicitly off');
  assert.doesNotMatch(callBlock, /models:/, 'no legacy models option in v6');
  assert.match(callBlock, /tier:\s*'lite'/, 'v6 lite only');
  // No second, unguarded engine construction anywhere in the adapter.
  assert.equal((src.match(/return createTilawa\(\{/g) || []).length, 1);
});

test('Pronunciation beta is opt-in only, separate from word accuracy (v1.29)', () => {
  // Only explicit Pronunciation mode enables it; never second pass.
  assert.match(src, /coachMode === 'pronunciation' && !opts\.secondPass \? \{ pronunciation: true \}/);
  assert.equal((src.match(/pronunciation: true/g) || []).length, 1);
  assert.equal(registry.tiers.length,1);
  assert.ok(registry.tiers[0].supported.includes('wrong_word'));
  assert.ok(registry.verifier.id==='tilawa-v6-verifier-int8');
});

test('no report-to-Tilawa flow (audio stays on the phone)', () => {
  assert.doesNotMatch(src, /sendReport/);
  assert.doesNotMatch(src, /@tilawa\/core\/report/);
});

test('energy VAD is explicitly off at every listen() site', () => {
  const listenCalls = (src.match(/tilawa\.listen\(/g) || []).length;
  const vadOff = (src.match(/vad:\s*false/g) || []).length;
  assert.ok(listenCalls >= 2, 'memorization + free-search listen sites exist');
  assert.ok(vadOff >= listenCalls, `${vadOff} vad: false for ${listenCalls} listen() calls`);
});

test('lite tier is the default policy (full = explicit Settings choice only)', () => {
  assert.match(tierSrc, /export const ENGINE_TIER_POLICY[^=]*=\s*'lite'/);
  assert.doesNotMatch(tierSrc, /ENGINE_TIER_POLICY[^=]*=\s*'full'/);
  // The adapter re-exports the one policy and defaults loadEngine()
  // to the stored choice (absent choice = lite), never to full/auto.
  assert.match(src, /export \{ ENGINE_TIER_POLICY, TILAWA_CACHE_NAME \}/);
  assert.match(src, /const tier: EngineTier = 'lite';/);
  assert.doesNotMatch(src, /opts\.tier \?\? 'full'/);
  // The lite fallback (and its downgrade notice) is reachable only
  // from an explicitly requested full load.
  assert.doesNotMatch(src, /loadRecovery|tilawa\/compat/);
});

test('tier resolution: only an explicitly stored full resolves to full', () => {
  const compiled = compileTs('app/hifz/lib/engine-tier.ts');
  try {
    const tier = compiled.load('app/hifz/lib/engine-tier.ts');
    assert.equal(tier.ENGINE_TIER_POLICY, 'lite');
    assert.equal(tier.resolveEngineTier('full'), 'lite', 'legacy full ignored in v6');
    // Never chosen / existing users (full was forced pre-v1.12, so a
    // cached full model was never a choice) / junk all default lite.
    for (const stored of [undefined, null, 'lite', 'auto', '', 'FULL', 1, {}]) {
      assert.equal(tier.resolveEngineTier(stored), 'lite', `stored=${String(stored)}`);
    }
    const byTier = Object.fromEntries(registry.tiers.map((t) => [t.tier, t]));
    assert.equal(tier.LITE_MODEL_BYTES, byTier.lite.bytes + registry.verifier.bytes + 2274422);
    assert.equal(
      tier.FULL_MODEL_CACHE_KEY,
      `${byTier.lite.id}@${byTier.lite.version}/model.onnx`,
    );
    assert.equal(tier.TILAWA_CACHE_NAME, 'tilawa-models-v6');
  } finally {
    compiled.cleanup();
  }
});

test('every engine entry point resolves the tier through the setting', () => {
  const entryPoints = [
    'app/hifz/components/RecitationCoach.tsx', // coach (+ talqin, which embeds it)
    'app/hifz/components/ReaderScreen.tsx', // reader mic
    'app/hifz/components/practice/VoiceTool.tsx', // voice search
    'app/hifz/diagnostics/DiagnosticsClient.tsx', // diagnostics
  ];
  for (const rel of entryPoints) {
    const code = read(rel);
    assert.match(code, /readEngineTierChoice\(\)/, `${rel} reads the setting`);
    assert.match(
      code,
      /tier: (readEngineTierChoice\(\)|choice)/,
      `${rel} loads the resolved tier`,
    );
    assert.doesNotMatch(code, /tier: '(full|lite|auto)'/, `${rel} hardcodes no tier`);
    assert.doesNotMatch(code, /tier: ENGINE_TIER_POLICY/, `${rel} does not bypass the setting`);
  }
  // Talqin has no engine load of its own — it embeds the coach.
  const talqin = read('app/hifz/components/practice/TalqinTool.tsx');
  assert.match(talqin, /RecitationCoach/);
  assert.doesNotMatch(talqin, /loadEngine/);
});

test('Settings offers single v6 model download, no tier picker', () => {
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  assert.match(settings, /Tilawa v6/);
  assert.doesNotMatch(settings, /settings-model-full|chooseFull|writeEngineTierChoice/);
});

test('model-choice copy exists and stale 68 MB-default copy is gone', () => {
  const i18n = readI18nSource();
  // all 13 locales translated (v1.24).
  for (const key of ['set.modelLite', 'set.modelFull', 'set.modelFullFailed']) {
    assert.equal(i18n.split(`'${key}':`).length - 1, 13, `${key} in 13 locales`);
  }
  assert.match(i18n, /'set\.modelLite': 'Tilawa v6/);
  assert.match(i18n, /'set\.modelFull': 'Download once \(about 42 MB\)'/);
  // Diagnostics intro + offline note no longer present 68 MB as the
  // default download in any locale.
  for (const line of i18n.split('\n')) {
    if (line.includes("'diag.engineIntro':") || line.includes("'rb.dash.offlineAppNote':")) {
      assert.doesNotMatch(line, /68/, line.slice(0, 80));
    }
  }
});

test('installed v6 registry matches adapter constants', () => {
  assert.equal(registry.tiers.length, 1);
  const tier = registry.tiers[0];
  assert.ok(src.includes(String(tier.bytes)));
  assert.ok(src.includes(tier.sha256));
  assert.ok(src.includes(`${tier.id}@${tier.version}/model.onnx`));
  assert.ok(src.includes(String(registry.verifier.bytes)));
  assert.ok(src.includes(registry.verifier.sha256));
  assert.ok(src.includes('2274422'), 'reference bytes in adapter');
  assert.ok(src.includes('https://tilawa.dev/v6/'));
});
