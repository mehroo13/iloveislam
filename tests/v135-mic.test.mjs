// tests/v135-mic.test.mjs — best-grading mic logic (pure logic;
// formerly the v1.35 "Improved" variant, now the one mic's grading).
// Anchor weighted run, span error budget, resolved+lock, final
// classification (no false green / whole-run missed / particle
// uncertain / pre-anchor+tail not-reached), re-analysis merge
// decisions, window redeclaration, StudioPrefs variant/tapListen.
// Real-engine evidence: tools/mic-v135-verify.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/recitation-anchor.ts',
  'app/hifz/lib/recitation-studio.ts',
);
const A = load('app/hifz/lib/recitation-anchor.ts');
const S = load('app/hifz/lib/recitation-studio.ts');

const locked = (index, confidence = 0.9, timeMs = 2000 + index * 400) =>
  ({ index, state: 'locked', confidence, timeMs });

test('weighted anchor tolerates repeat and one-word gap; strict does not', () => {
  const gap = [locked(5), locked(7), locked(8)];
  assert.equal(A.detectAnchor(gap, 5, { floorIndex: 5, mode: 'weighted' }), 5);
  assert.equal(A.detectAnchor(gap, 7, { floorIndex: 5, mode: 'strict' }), 7);
  const repeat = [locked(5), locked(5), locked(6), locked(7)];
  assert.equal(A.detectAnchor(repeat, 5, { floorIndex: 5, mode: 'weighted' }), 5);
  // repeats alone never anchor
  assert.equal(A.detectAnchor([locked(5), locked(5), locked(5), locked(5)], null, { mode: 'weighted' }), null);
  // jump restarts
  assert.equal(A.detectAnchor([locked(5), locked(9), locked(10), locked(11)], 5, { mode: 'weighted' }), 9);
  // floor respected
  assert.equal(A.detectAnchor([locked(1), locked(2), locked(3)], null, { floorIndex: 5, mode: 'weighted' }), null);
  // low confidence / early locks ignored in both modes
  assert.equal(A.detectAnchor([locked(5, 0.2), locked(6, 0.2), locked(7, 0.2)], null, { mode: 'weighted' }), null);
});

test('span clean = near-zero ABSOLUTE error budget, not rate alone', () => {
  assert.equal(A.spanIsClean(0, 29), true);
  assert.equal(A.spanIsClean(0.03, 10), true);       // 0.3 word-errors
  assert.equal(A.spanIsClean(0.03, 29), false);      // rate dilutes: 0.87
  assert.equal(A.spanIsClean(0.207, 8), false);      // measured skip span
  assert.equal(A.spanIsClean(0.05, 9), true);
  assert.equal(A.spanIsClean(0.06, 4), false);
  assert.equal(A.spanIsClean(NaN, 4), false);
});

test('resolved credits only with a locked observation', () => {
  assert.equal(A.resolvedHasLock(5000, []), false);
  assert.equal(A.resolvedHasLock(5000, [2000]), false);
  assert.equal(A.resolvedHasLock(5000, [5200]), true);
  assert.equal(A.resolvedHasLock(5000, [4000]), true); // lock just before resolved event
});

const W = (status, evidence, extra = {}) =>
  ({ status, evidence, normLen: 5, boundary: false, ...extra });

test('classify: span-only green demotes; direct/span-clean/resolved stay', () => {
  const words = [
    W('correct', 'direct'), W('correct', 'span'), W('correct', 'span-clean'),
    W('self-corrected', 'resolved'), W('correct', 'direct'),
  ];
  const out = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 4]),
  });
  assert.deepEqual(out, ['correct', 'uncertain', 'correct', 'self-corrected', 'correct']);
});

test('classify: flagged skip run missed; unflagged recovery suffix uncertain', () => {
  // Two-ayah omission shape: the adapter expands the confirmed
  // skip onto each omitted word (flagged), then the reciter resumes
  // and the tracker re-acquires with weak/no locks on the first
  // resumed words (unflagged). Those recovery words must not be
  // marked missed by gap inference — uncertain, never green.
  const words = [
    W('correct', 'direct'), W('correct', 'direct'),
    W('missed', 'checker', { checkerClass: 'skipped_passage' }),
    W('missed', 'checker', { checkerClass: 'skipped_passage' }),
    W('missed', 'checker', { checkerClass: 'skipped_passage' }),
    W('not-reached', 'none'),
    W('uncertain', 'direct-weak', { confidence: 0.12 }),
    W('uncertain', 'direct-weak', { confidence: 0.03 }),
    W('correct', 'direct'), W('correct', 'direct'),
  ];
  const out = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 1, 8, 9]),
  });
  assert.deepEqual(out, [
    'correct', 'correct', 'missed', 'missed', 'missed',
    'uncertain', 'uncertain', 'uncertain', 'correct', 'correct',
  ]);
  // Every gap word checker-flagged: the whole run is missed.
  const allFlagged = [
    W('correct', 'direct'),
    W('missed', 'checker', { checkerClass: 'omitted_word' }),
    W('missed', 'checker', { checkerClass: 'omitted_word' }),
    W('correct', 'direct'),
  ];
  assert.deepEqual(
    A.classifyImproved(allFlagged, {
      anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 3]),
    }),
    ['correct', 'missed', 'missed', 'correct'],
  );
});

test('classify: single particle / boundary gap = uncertain even with checker flag', () => {
  const particle = [W('correct', 'direct'),
    W('missed', 'checker', { checkerClass: 'omitted_word', normLen: 2 }),
    W('correct', 'direct')];
  assert.equal(A.classifyImproved(particle, { anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 2]) })[1], 'uncertain');
  const boundary = [W('correct', 'direct'),
    W('missed', 'checker', { checkerClass: 'omitted_word', boundary: true }),
    W('correct', 'direct')];
  assert.equal(A.classifyImproved(boundary, { anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 2]) })[1], 'uncertain');
});

test('classify: interior gap without checker evidence = uncertain, never missed/green', () => {
  const words = [W('correct', 'direct'), W('not-reached', 'span'), W('not-reached', 'none'), W('correct', 'direct')];
  const out = A.classifyImproved(words, { anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 3]) });
  assert.deepEqual(out, ['correct', 'uncertain', 'uncertain', 'correct']);
});

test('classify: pre-anchor and tail are not-reached, never missed', () => {
  const words = [
    W('missed', 'checker', { checkerClass: 'omitted_word' }),
    W('missed', 'checker', { checkerClass: 'skipped_passage' }),
    W('correct', 'direct'), W('correct', 'direct'),
    W('missed', 'checker', { checkerClass: 'omitted_word' }),
    W('not-reached', 'none'),
  ];
  const out = A.classifyImproved(words, {
    anchorIndex: 2, scoringFloorIndex: 2, directIndices: new Set([2, 3]),
  });
  assert.deepEqual(out, ['not-reached', 'not-reached', 'correct', 'correct', 'not-reached', 'not-reached']);
});

test('classify: wrong_word stands; silence (no direct) credits nothing', () => {
  const words = [W('wrong', 'checker', { checkerClass: 'wrong_word' }), W('correct', 'span'), W('not-reached', 'none')];
  const out = A.classifyImproved(words, { anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set() });
  assert.deepEqual(out, ['wrong', 'not-reached', 'not-reached']);
});

test('merge decision: no upgrade of skipped, direct-only upgrade, span demotion', () => {
  const d = A.mergeDecisionImproved;
  assert.equal(d({ liveStatus: 'missed', liveEvidence: 'checker', reStatus: 'correct', reEvidence: 'direct', reConfidence: 1 }), 'keep');
  assert.equal(d({ liveStatus: 'uncertain', reStatus: 'correct', reEvidence: 'span', reConfidence: 1 }), 'keep');
  assert.equal(d({ liveStatus: 'uncertain', reStatus: 'correct', reEvidence: 'direct', reConfidence: 0.9 }), 'upgrade');
  assert.equal(d({ liveStatus: 'uncertain', liveEvidence: 'span', reStatus: 'correct', reEvidence: 'span-clean', reConfidence: 0.9 }), 'upgrade');
  assert.equal(d({ liveStatus: 'uncertain', reStatus: 'correct', reEvidence: 'direct', reConfidence: 0.3 }), 'keep');
  assert.equal(d({ liveStatus: 'correct', liveEvidence: 'span-clean', reStatus: 'missed' }), 'demote');
  assert.equal(d({ liveStatus: 'correct', liveEvidence: 'direct', reStatus: 'missed' }), 'keep');
  assert.equal(d({ liveStatus: 'self-corrected', liveEvidence: 'resolved', reStatus: 'missed' }), 'keep');
  assert.equal(d({ liveStatus: 'uncertain', reStatus: 'correct', reEvidence: 'direct', reConfidence: 1, checkGap: true }), 'keep');
});

test('reanalysis window range redeclares window ayahs', () => {
  const ayahs = [1, 1, 2, 2, 2, 3, 3, 4];
  assert.deepEqual(A.reanalysisWindowRange(ayahs, 3, 6), { fromAyah: 2, toAyah: 3, startAyah: 2 });
  assert.deepEqual(A.reanalysisWindowRange(ayahs, -5, 99), { fromAyah: 1, toAyah: 4, startAyah: 1 });
  assert.equal(A.reanalysisWindowRange([], 0, 0), null);
});

test('studio prefs: one mic + tapListen resolve and persist shape (v1.36)', () => {
  const dflt = S.resolveStudioPrefs(null);
  assert.equal(dflt.tapListen, true);
  assert.equal(dflt.micVariant, 'original'); // one mic only
  assert.equal(S.resolveStudioPrefs({ micVariant: 'original' }).micVariant, 'original');
  // Stored tester/native choices migrate to the one mic on read.
  assert.equal(S.resolveStudioPrefs({ micVariant: 'improved' }).micVariant, 'original');
  assert.equal(S.resolveStudioPrefs({ micVariant: 'native' }).micVariant, 'original');
  assert.equal(S.resolveStudioPrefs({ micVariant: 'bogus' }).micVariant, dflt.micVariant);
  assert.equal(S.resolveStudioPrefs({ tapListen: false }).tapListen, false);
  assert.equal(S.resolveStudioPrefs({ tapListen: 'yes' }).tapListen, true);
  // Legacy v1.35 tapRecite is ignored, never resurrects tap-to-mic.
  assert.equal(S.resolveStudioPrefs({ tapRecite: true }).tapListen, true);
});

test('wiring: one mic in reader+coach, tap gate, no variant keys', () => {
  const reader = readFileSync(join(repoRoot, 'app/hifz/components/ReaderScreen.tsx'), 'utf8');
  const coach = readFileSync(join(repoRoot, 'app/hifz/components/RecitationCoach.tsx'), 'utf8');
  const settings = readFileSync(join(repoRoot, 'app/hifz/components/SettingsScreens.tsx'), 'utf8');
  const tilawa = readFileSync(join(repoRoot, 'app/hifz/lib/tilawa.ts'), 'utf8');
  assert.doesNotMatch(reader, /micVariant|engineMicVariant/);
  assert.doesNotMatch(coach, /micVariant|engineMicVariant/);
  assert.match(reader, /data-testid="reader-tap-listen"/);
  assert.match(reader, /tapListenRef\.current/);
  for (const k of ['reader.tapListen', 'reader.tapListenOn', 'reader.tapListenOff', 'reader.tapListenHint']) {
    assert.ok(reader.includes(`t('${k}')`), k);
  }
  for (const k of ['mic.variant', 'mic.variantOriginal', 'mic.variantImproved', 'mic.variantNative', 'mic.variantNote']) {
    assert.ok(!settings.includes(`t('${k}')`), k);
  }
  assert.match(tilawa, /mode: 'weighted'/);
  assert.match(tilawa, /reanalysis-window-declared/);
  assert.match(tilawa, /start-ayah-not-in-passage/);
});

test('WS1/2/3 colours, omission span dedupe+plausibility, recovery ranking', () => {
  assert.equal(A.LIVE_STATUS_COLOUR.tracking, 'blue');
  assert.equal(A.LIVE_STATUS_COLOUR.correct, 'green');
  assert.equal(A.LIVE_STATUS_COLOUR.uncertain, 'amber');
  assert.equal(A.LIVE_STATUS_COLOUR.missed, 'red');
  assert.equal(A.LIVE_STATUS_COLOUR.withdrawn, 'grey');
  const keys = ['79:1:1','79:2:1','79:2:2','79:3:1'];
  assert.deepEqual(
    A.omissionSpanWords({ orderedKeys: keys, startKey: '79:2:1', nextDirectIndex: 3, normLens: [4,4,4,4] }),
    ['79:2:1','79:2:2']);
  assert.deepEqual(
    A.omissionSpanWords({ orderedKeys: keys, startKey: '79:2:1', endKey: '79:3:1', normLens: [4,4,4,4], gapMs: 200 }),
    ['79:2:1','79:2:2','79:3:1']); // 3 words not trimmed
  const hyps = A.rankRecoveryHypotheses({ lastDirectIndex: 2, candidateIndex: 10, candidateConfidence: 0.9, checkerOmissionBetween: true, gapMs: 3000 });
  assert.equal(A.recoveryWinner(hyps)?.kind, 'skipped-ahead');
  const weak = A.rankRecoveryHypotheses({ lastDirectIndex: 2, candidateIndex: 10, candidateConfidence: 0.3, checkerOmissionBetween: false, gapMs: 3000 });
  assert.equal(A.recoveryWinner(weak)?.kind, 'wrong-passage'); // no credit hypothesis wins
});

test('WS4/5 selective pass, stop timing, benchmark stats, catalogue honesty', () => {
  assert.equal(A.needsSecondPass({ uncertainCount: 0, weakCount: 0, correctCount: 29, totalWords: 29, captureLost: false, unclear: false }).run, false);
  assert.equal(A.needsSecondPass({ uncertainCount: 2, weakCount: 0, correctCount: 20, totalWords: 29, captureLost: false, unclear: false }).run, true);
  assert.match(A.stopTimingSummary({ ackMs: 10, firstResultMs: 300, finalMs: 900 }), /ack 10ms/);
  const st = A.benchmarkStats([100, 200, 300, 400, 1000]);
  assert.equal(st.median, 300); assert.equal(st.worst, 1000);
  assert.ok(A.MODEL_CATALOGUE.every((m) => m.available || m.id === 'larger-alternative'));
});

test('WS7/8 quality guidance, calibration bounds, capture-loss never missed', () => {
  assert.equal(A.micQuality({ peakDb: -20, floorDb: -60, clipCallbacks: 0, levelCallbacks: 100, maxGapMs: 0 }).quality, 'good');
  assert.equal(A.micQuality({ peakDb: -55, floorDb: -60, clipCallbacks: 0, levelCallbacks: 100, maxGapMs: 0 }).quality, 'too-quiet');
  assert.equal(A.micQuality({ peakDb: -5, floorDb: -60, clipCallbacks: 9, levelCallbacks: 100, maxGapMs: 0 }).quality, 'clipping');
  assert.equal(A.calibrationWeakFloor(null), 0.25);
  assert.equal(A.calibrationWeakFloor({ surahs: [1], medianLockConfidence: 0.1, samples: 50, createdAt: 0, applied: true }), 0.25);
  assert.ok(A.calibrationWeakFloor({ surahs: [1], medianLockConfidence: 0.95, samples: 50, createdAt: 0, applied: true }) <= 0.4);
  const words = [W('correct', 'direct'),
    W('missed', 'checker', { checkerClass: 'omitted_word', captureLost: true }),
    W('correct', 'direct')];
  assert.equal(A.classifyImproved(words, { anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 2]) })[1], 'uncertain');
});

test('compare diff, hash identity, dataset evaluator/counter, tajweed gate', () => {
  const a = [{ surah: 1, ayah: 4, word: 1, status: 'missed', display: 'مَٰلِكِ' },
             { surah: 1, ayah: 4, word: 2, status: 'correct', display: 'يَوْمِ' }];
  const b = [{ surah: 1, ayah: 4, word: 1, status: 'correct', display: 'مَٰلِكِ' },
             { surah: 1, ayah: 4, word: 2, status: 'correct', display: 'يَوْمِ' }];
  const diff = A.compareResults(a, b);
  assert.equal(diff.length, 1); assert.equal(diff[0].key, '1:4:1');
  assert.equal(A.pcmHash(new Int16Array([1, 2, 3])), A.pcmHash(new Int16Array([1, 2, 3])));
  assert.notEqual(A.pcmHash(new Int16Array([1, 2, 3])), A.pcmHash(new Int16Array([1, 2, 4])));
  const clip = { id: 'x', surah: 1, ayahFrom: 1, ayahTo: 7, label: 'omit', omittedKeys: ['1:4:1'], durationMs: 1000, createdAt: 0 };
  assert.equal(A.evaluateDatasetClip(clip, a).pass, true);
  assert.equal(A.evaluateDatasetClip(clip, b).pass, false);
  assert.equal(A.datasetProgress([clip]).goal, 1300);
  assert.equal(A.tajweedExperimentEnabled({ tajweedDev: true }, false), false);
  assert.equal(A.tajweedExperimentEnabled({ tajweedDev: true }, true), true);
  assert.equal(A.tajweedExperimentEnabled({}, true), false);
});

test('sequential weak-lock credit; weak in gap never missed', () => {
  const words = [W('correct', 'direct'),
    W('correct', 'direct-weak', { confidence: 0.4 }),
    W('correct', 'direct-weak', { confidence: 0.34 }),
    W('correct', 'direct')];
  assert.deepEqual(
    A.classifyImproved(words, { anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 3]) }),
    ['correct', 'correct', 'correct', 'correct']);
  const gap = [W('correct', 'direct'),
    W('missed', 'checker', { checkerClass: 'omitted_word' }),
    W('not-reached', 'direct-weak', { confidence: 0.29 }),
    W('correct', 'direct')];
  const out = A.classifyImproved(gap, { anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([0, 3]) });
  assert.equal(out[1], 'missed'); assert.equal(out[2], 'correct'); // exact-word weak lock, checker-clean: said, not skipped
});
