// v1.34 — AI foundation + mic diagnostics/report (mic frozen).
// Schema, dispute exclusion from weak recommendations, flag default,
// synthetic labelling, diagnostics/report wiring, i18n x13.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource, skipUnlessPresent } from './helpers.mjs';

const c = compileTs('app/hifz/lib/ai-feedback.ts', 'app/hifz/lib/recitation-studio.ts');
const A = c.load('app/hifz/lib/ai-feedback.ts');
const S = c.load('app/hifz/lib/recitation-studio.ts');
test.after(() => c.cleanup());
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    _m: m,
  };
}

test('schema is versioned and validation rejects bad records', () => {
  assert.equal(A.AI_FEEDBACK_SCHEMA_VERSION, 1);
  const good = {
    schemaVersion: 1, id: 'x', createdAt: 5, kind: 'dispute',
    source: 'diagnostics', verseKey: '2:255', originalScore: 73,
  };
  assert.equal(A.validateFeedbackRecord(good).ok, true);
  for (const bad of [
    { ...good, schemaVersion: 2 },
    { ...good, verseKey: '115:1' },
    { ...good, verseKey: '2-255' },
    { ...good, kind: 'maybe' },
    { ...good, originalScore: '73' },
    null, 'x', 42,
  ]) assert.equal(A.validateFeedbackRecord(bad).ok, false);
  // Synthetic data can never masquerade as a real report.
  assert.equal(A.validateFeedbackRecord({ ...good, synthetic: true }).ok, false);
  assert.equal(A.validateFeedbackRecord({ ...good, source: 'synthetic' }).ok, false);
  assert.equal(A.parseFeedbackStore('not json').length, 0);
  assert.equal(A.parseFeedbackStore(JSON.stringify([good, { junk: 1 }])).length, 1);
});

test('dispute excludes from weak recommendations; score/history preserved', () => {
  const storage = memStorage();
  const disputed = A.recordDisputeLocally(
    { createdAt: 1000, source: 'diagnostics', verseKey: '2:255', originalScore: 73 },
    storage,
  );
  assert.ok(disputed.has('2:255'));
  // Original score preserved verbatim in the stored record.
  const records = A.readFeedbackRecords(storage);
  assert.equal(records.length, 1);
  assert.equal(records[0].originalScore, 73);
  // Legacy mirror written for older builds.
  assert.equal(A.readLegacyDisputes(storage)['2:255'], 1000);
  // Exclusion helpers.
  assert.deepEqual(A.filterDisputedKeys(['2:255', '1:1'], disputed), ['1:1']);
  assert.deepEqual(
    A.excludeDisputed([{ k: '2:255' }, { k: '1:1' }], disputed).map((i) => i.k),
    ['1:1'],
  );
  // Real queue: disputed ayah leaves recommendations, book untouched.
  const book = {
    '2:255': { streak: 0, attempts: 2, repairs: 0, assists: 0, errors: { 3: { count: 2, type: 'wrong', at: 1 } }, failed: true, due: 0, at: 1 },
    '1:1': { streak: 0, attempts: 1, repairs: 0, assists: 0, errors: { 1: { count: 1, type: 'missed', at: 1 } }, failed: true, due: 0, at: 1 },
  };
  const queue = A.excludeDisputed(S.revisionQueue(book, [], 2000), disputed);
  assert.deepEqual(queue.map((q) => q.k), ['1:1']);
  assert.equal(book['2:255'].attempts, 2); // history not rewritten
  // Re-reporting replaces, never piles up; undo restores.
  A.recordDisputeLocally({ createdAt: 2000, source: 'studio', verseKey: '2:255' }, storage);
  assert.equal(A.readFeedbackRecords(storage).length, 1);
  const afterUndo = A.removeDisputeLocally('2:255', storage);
  assert.equal(afterUndo.has('2:255'), false);
  assert.equal(A.readDisputedAyahKeys(storage).size, 0);
});

test('legacy ili33 disputes still exclude; later confirm clears', () => {
  const storage = memStorage();
  storage.setItem('ili33_disputes', JSON.stringify({ '36:1': 500, 'bad-key': 1 }));
  assert.deepEqual([...A.readDisputedAyahKeys(storage)], ['36:1']);
  const records = [{
    schemaVersion: 1, id: 'c1', createdAt: 900, kind: 'confirm',
    source: 'diagnostics', verseKey: '36:1',
  }];
  assert.equal(A.disputedAyahKeys(records, { '36:1': 500 }).size, 0);
});

test('reliability flag defaults OFF; no prediction without developer opt-in', () => {
  assert.equal(A.AI_RELIABILITY_FLAG_DEFAULT, false);
  const storage = memStorage();
  assert.equal(A.isAiReliabilityEnabled(storage), false);
  assert.equal(A.predictReliability({ lagP50Ms: 200 }, storage), null);
  assert.equal(A.predictReliability({ lagP50Ms: 200 }, null), null);
  storage.setItem(A.AI_RELIABILITY_FLAG_KEY, 'yes'); // only exact '1' enables
  assert.equal(A.isAiReliabilityEnabled(storage), false);
  storage.setItem(A.AI_RELIABILITY_FLAG_KEY, '1');
  const p = A.predictReliability({ lagP50Ms: 200, peakDb: -20, noiseFloorDb: -55 }, storage);
  assert.ok(p && p.pReliable > 0 && p.pReliable < 1);
  assert.equal(p.unproven, true);
  // No UI writes the flag (no fake consent/enable surface).
  for (const f of [
    'app/hifz/diagnostics/DiagnosticsClient.tsx',
    'app/hifz/components/RecitationStudio.tsx',
    'app/hifz/components/SettingsScreens.tsx',
  ]) assert.doesNotMatch(read(f), /AI_RELIABILITY_FLAG_KEY|ili_ai_reliability_enabled/);
});

test('synthetic generator is deterministic and always labelled', { skip: skipUnlessPresent('docs/ai-foundation/synthetic-sample.jsonl') }, () => {
  const a = A.generateSyntheticFeedback(50, 134);
  const b = A.generateSyntheticFeedback(50, 134);
  assert.deepEqual(a, b);
  for (const r of a) {
    assert.equal(r.synthetic, true);
    assert.equal(r.source, 'synthetic');
    assert.ok(r.label === 0 || r.label === 1);
    assert.equal(A.validateFeedbackRecord(r).ok, true);
  }
  const sample = read('docs/ai-foundation/synthetic-sample.jsonl')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(sample.length, 50);
  assert.ok(sample.every((r) => r.synthetic === true && r.source === 'synthetic'));
});

test('diagnostics summaries: lag median/p95, device tier, audio health', () => {
  assert.equal(A.summarizeLag([]), null);
  const lag = A.summarizeLag([100, 200, 300, 400, 1000]);
  assert.equal(lag.medianMs, 300);
  assert.equal(lag.p95Ms, 1000);
  assert.equal(A.deviceTier({}), 'unknown');
  assert.equal(A.deviceTier({ deviceMemoryGb: 2, hardwareConcurrency: 8 }), 'low');
  assert.equal(A.deviceTier({ deviceMemoryGb: 8, hardwareConcurrency: 8 }), 'high');
  assert.equal(A.audioHealthLabel({ framesSeen: 0, peakDb: null, noiseFloorDb: null, clipFrames: 0 }), 'not-tested');
  assert.equal(A.audioHealthLabel({ framesSeen: 10, peakDb: -20, noiseFloorDb: -55, clipFrames: 0 }), 'good');
  assert.equal(A.audioHealthLabel({ framesSeen: 10, peakDb: -60, noiseFloorDb: -55, clipFrames: 0 }), 'quiet');
  assert.equal(A.audioHealthLabel({ framesSeen: 10, peakDb: -2, noiseFloorDb: -55, clipFrames: 3 }), 'clipping');
  assert.equal(A.audioHealthLabel({ framesSeen: 10, peakDb: -20, noiseFloorDb: -30, clipFrames: 0 }), 'noisy');
});

test('report action wired outside mic controls; weak surfaces exclude', () => {
  const diag = read('app/hifz/diagnostics/DiagnosticsClient.tsx');
  assert.match(diag, /t\('ai\.diagTitle'\)/);
  assert.match(diag, /t\('ai\.reportIssue'\)/);
  assert.match(diag, /recordDisputeLocally/);
  assert.match(diag, /t\('ai\.lagMedian'\)/);
  assert.match(diag, /t\('ai\.audioHealth'\)/);
  const studio = read('app/hifz/components/RecitationStudio.tsx');
  assert.match(studio, /excludeDisputed\(revisionQueue\(readWeakBook\(\)/);
  assert.match(studio, /excludeDisputed\(revisionQueue\(book,/);
  assert.match(studio, /recordDisputeLocally\(\{createdAt:Date\.now\(\),source:'studio'/);
  // FSRS due recommendations exclude disputed ayahs too (v1.34 FSRS slice).
  assert.match(studio, /dueQueue\(fsrsBook, now, \{ disputedKeys: readDisputedAyahKeys\(\) \}\)/);
  assert.match(read('app/hifz/components/practice/WeakTool.tsx'), /readDisputedAyahKeys/);
  // Mic grading/flow untouched by this slice: no ai-feedback import there.
  assert.doesNotMatch(read('app/hifz/lib/tilawa.ts'), /ai-feedback/);
  assert.doesNotMatch(read('app/hifz/components/ReaderScreen.tsx'), /ai-feedback/);
});

test('new strings present in all 13 languages', () => {
  const i18n = readI18nSource();
  for (const key of [
    'ai.diagTitle', 'ai.diagIntro', 'ai.deviceTier', 'ai.modelTier',
    'ai.lagMedian', 'ai.lagP95', 'ai.audioHealth', 'ai.reportIssue',
    'ai.reportIntro', 'ai.reportSaved', 'ai.undoReport',
  ]) {
    assert.equal((i18n.match(new RegExp(`'${key.replace('.', '\\.')}':`, 'g')) ?? []).length, 13, key);
  }
});

test('offline tooling + docs exist and stay honest', { skip: skipUnlessPresent('scripts/ai-eval.mjs') }, () => {
  assert.match(read('scripts/ai-eval.mjs'), /UNPROVEN/);
  assert.match(read('scripts/train-reliability.py'), /scikit-learn|sklearn/);
  assert.match(read('scripts/train-reliability.py'), /not part of the APK|separate|shipsInApp/);
  assert.match(read('docs/ai-foundation/semantic-search.md'), /118,308,185/);
  assert.match(read('docs/ai-foundation/semantic-search.md'), /not implemented/i);
  assert.match(read('docs/ai-foundation/README.md'), /Rollback/);
  assert.match(read('docs/ai-foundation/icefall-sherpa.md'), /notes only/i);
});
