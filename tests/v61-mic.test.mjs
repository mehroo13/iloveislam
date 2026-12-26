// tests/v61-mic.test.mjs — Website V6.1 mic pipeline regressions.
// 1. Segment-restart detach must not starve the new segment: the
//    reader attaches the new session to the shared capture pipe
//    BEFORE the old segment ends; the old detach used to null the
//    shared sink, so live audio piled into `pending` (15 s) and
//    then faulted — new segment received 0 blocks (probe-proven).
// 2. Website model download only on a mic request: idle warm with
//    remote, uncached assets must not warm (41.7 MB fetch); cached
//    or bundled in-app assets may.
// 3. Mode toggled mid-take: merged segments keep pronunciation
//    notes visible and any follow segment blocks mastery credit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { repoRoot } from './helpers.mjs';

const outDir = mkdtempSync(join(tmpdir(), 'ili-v61mic-'));
try {
  execFileSync(join(repoRoot, 'node_modules/.bin/tsc'), [
    join(repoRoot, 'next-env.d.ts'),
    join(repoRoot, 'app/hifz/lib/tilawa.ts'),
    join(repoRoot, 'app/hifz/lib/live-pipe.ts'),
    join(repoRoot, 'app/hifz/lib/engine-idle-warm.ts'),
    '--allowJs', '--outDir', outDir, '--rootDir', repoRoot,
    '--module', 'commonjs', '--target', 'es2020',
    '--lib', 'es2020,dom', '--skipLibCheck',
  ], { cwd: repoRoot, stdio: 'pipe' });
} catch (err) {
  if (!existsSync(join(outDir, 'app/hifz/lib/tilawa.js'))) throw err;
}
try { symlinkSync(join(repoRoot, 'node_modules'), join(outDir, 'node_modules'), 'dir'); } catch {}
const require2 = createRequire(join(outDir, 'x.cjs'));
const load = (rel) => require2(join(outDir, rel.replace(/\.ts$/, '.js')));
const { capturePipe } = load('app/hifz/lib/live-pipe.ts');
const { idleWarmDecision } = load('app/hifz/lib/engine-idle-warm.ts');
const { mergeSessionResults } = load('app/hifz/lib/tilawa.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

test('restart order: new attach survives old segment detach', async () => {
  const ctx = {
    sampleRate: 48000, state: 'running',
    addEventListener() {}, removeEventListener() {},
    async suspend() { this.state = 'suspended'; },
    async resume() { this.state = 'running'; },
  };
  let released = 0;
  const pipe = capturePipe(ctx, () => released++);
  const mk = () => { const got = []; return { got, async pushAudio(s) { got.push(s.length); }, async end() { return []; } }; };
  const A = mk(); const B = mk();
  pipe.connected({ getAudioTracks: () => [] });
  const micA = pipe.attach(A, () => {}, null, false);
  pipe.feed(new Float32Array(4800).fill(0.1));
  await tick(50);
  assert.ok(A.got.length >= 1, 'old segment fed');
  // Reader restart: new segment attaches first, old ends after.
  const micB = pipe.attach(B, () => {}, null, false);
  await micA.detach();
  pipe.feed(new Float32Array(4800).fill(0.1));
  pipe.feed(new Float32Array(4800).fill(0.1));
  await tick(80);
  assert.ok(B.got.length >= 1, `new segment keeps feeding after old detach (got ${B.got.length})`);
  assert.equal(pipe.broken(), false);
  await micB.stop();
  assert.equal(released, 1, 'stop releases capture once');
});

test('pause/resume serialise: rapid pause+resume ends running', async () => {
  const ctx = {
    sampleRate: 16000, state: 'running',
    addEventListener() {}, removeEventListener() {},
    async suspend() { this.state = 'suspended'; },
    async resume() { this.state = 'running'; },
  };
  const pipe = capturePipe(ctx, () => {});
  pipe.connected({ getAudioTracks: () => [] });
  const mic = pipe.attach({ async pushAudio() {}, async end() { return []; } }, () => {}, null, false);
  for (let i = 0; i < 50; i++) {
    await pipe.pause(async () => {});
    assert.equal(ctx.state, 'suspended');
    await pipe.resume();
    assert.equal(ctx.state, 'running');
  }
  await Promise.all([pipe.pause(async () => {}), pipe.resume()]);
  assert.equal(ctx.state, 'running');
  await mic.stop();
});

test('idle warm: website remote uncached never downloads; cached/local may', () => {
  const base = { tier: 'lite', fullModelCached: false, saveData: false, supported: true, alreadyReadyOrLoading: false };
  assert.deepEqual(idleWarmDecision({ ...base, assetsLocal: false }),
    { warm: false, reason: 'model-not-cached' });
  assert.deepEqual(idleWarmDecision({ ...base, assetsLocal: false, modelCached: true }),
    { warm: true });
  assert.deepEqual(idleWarmDecision({ ...base, assetsLocal: true }),
    { warm: true }, 'bundled in-app assets still warm (Android unchanged)');
  assert.equal(idleWarmDecision({ ...base, assetsLocal: false, modelCached: true, saveData: true }).reason,
    'save-data');
});

test('coach + reader warm paths are cache-gated; mic tap load stays unconditional', () => {
  const coach = read('app/hifz/components/RecitationCoach.tsx');
  assert.ok(coach.includes('isModelCached()'), 'coach pre-warm checks cache');
  assert.ok(coach.includes('pendingStartRef.current = true;'), 'mic tap still loads on request');
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(reader.includes('modelCached'), 'reader passes modelCached to decision');
  const tier = read('app/hifz/lib/engine-tier.ts');
  assert.ok(tier.includes('MODEL_CACHE_ASSETS'), 'all-assets cache check');
  assert.ok(tier.includes('bytes: 25730001'), 'per-asset byte size, not set total');
});

const seg = (coachMode, notes = []) => ({
  words: [{ surah: 112, ayah: 1, word: 1, wordIndex: 0, status: 'correct', display: 'x' }],
  correctCount: 1, reachedCount: 1, missedCount: 0, extraCount: 0,
  uncertainCount: 0, selfCorrectedCount: 0, unclear: false,
  anchorIndex: 0, anchorKey: '112:1:1', noSpeech: false, micHeardAudio: true,
  audioHealth: { levelCallbacks: 1, maxLevelDb: -20, audibleCallbacks: 1, everAudible: true, silentInput: false, positionEvents: 1, everLocked: true },
  trackedElsewhere: false, mistakes: [], durationMs: 1000, takeRecording: null,
  coachMode, followOnly: coachMode === 'follow', pronunciationNotes: notes, lagMs: [],
});

test('mixed-mode merge: notes visible, any follow blocks mastery', () => {
  const note = { id: 'n1', errorClass: 'short_vowel', location: { surah: 112, ayah: 1, word: 1 }, timeMs: 100 };
  const m1 = mergeSessionResults([seg('pronunciation', [note]), seg('memory')]);
  assert.equal(m1.coachMode, 'pronunciation', 'notes not hidden by later memory segment');
  assert.equal(m1.pronunciationNotes.length, 1);
  assert.equal(mergeSessionResults([seg('follow'), seg('memory')]).followOnly, true);
  assert.equal(mergeSessionResults([seg('memory'), seg('follow')]).followOnly, true);
  assert.equal(mergeSessionResults([seg('memory'), seg('memory')]).followOnly, false);
});

test('telemetry false on the only createTilawa path', () => {
  const t = read('app/hifz/lib/tilawa.ts');
  assert.ok((t.match(/telemetry: false/g) ?? []).length >= 1);
  assert.ok(!/telemetry: true/.test(t));
});
