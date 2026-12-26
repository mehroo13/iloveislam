// tests/mic-whole-quran-fixes.test.mjs — whole-Quran harness mic
// fixes (pure gates in recitation-anchor.ts + wiring assertions).
// Failures addressed (lite checkpoints): page-603-604 no live green
// after boundary; page-67-68 tail 3:143 final green;
// error-jump2-juz4-3-135 live green omitted; stream muqattaat
// 2:1/3:1/7:1 zero green; error-skip1-juz1-2-66 aliasing
// (2:68/69/70 share a 7-word prefix); error-skip1-juz6-5-7 one
// green word in skipped 5:9. Real-engine proof is the harness
// re-run (parent); these tests pin the gates themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { repoRoot, skipUnlessPresent } from './helpers.mjs';

// Compile the real adapter (tilawa.ts has a type-only
// @tilawa/core/web import tsc cannot resolve under Node; JS still
// emits — same tolerance as tests/v117-mic-line-tap.test.mjs).
const outDir = mkdtempSync(join(tmpdir(), 'ili-micfix-'));
try {
  execFileSync(join(repoRoot, 'node_modules', '.bin', 'tsc'), [
    join(repoRoot, 'next-env.d.ts'),
    join(repoRoot, 'app/hifz/lib/tilawa.ts'),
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
const A = load('app/hifz/lib/recitation-anchor.ts');
const tilawa = load('app/hifz/lib/tilawa.ts');

const W = (status, evidence, extra = {}) =>
  ({ status, evidence, normLen: 5, boundary: false, ...extra });
const gate = (over = {}) => A.pendingGreenGate({
  idx: 10, timeMs: 1000, nowMs: 5000, frontierIdx: 12,
  directIndices: new Set([10, 11, 12]),
  anchorIndex: 0, scoringFloorIndex: 0, ...over,
});

/* P1 — flushPendingGreen contiguity */
test('P1 gate: support within +1..+4, frontier within +8, time window', () => {
  assert.equal(gate(), 'flush');
  // Support at +1 alone now suffices (tail/boundary shape).
  assert.equal(gate({ directIndices: new Set([10, 11]), frontierIdx: 11 }), 'flush');
  assert.equal(gate({ directIndices: new Set([10, 14]), frontierIdx: 14 }), 'flush');
  // No support within +4: hold (blue), never green on a far lock.
  assert.equal(gate({ directIndices: new Set([10, 15]), frontierIdx: 15 }), 'hold');
  assert.equal(gate({ directIndices: new Set([10]), frontierIdx: 10 }), 'hold');
  // Frontier jumped past +8: drop — skip/jump shape stays blue live.
  assert.equal(gate({ directIndices: new Set([10, 11, 19]), frontierIdx: 19 }), 'drop');
  assert.equal(gate({ directIndices: new Set([10, 11, 18]), frontierIdx: 18 }), 'flush');
  // Suspicion window still applies.
  assert.equal(gate({ nowMs: 2599 }), 'hold');
  assert.equal(gate({ nowMs: 2600 }), 'flush');
  // Anchor / scoring floor.
  assert.equal(gate({ anchorIndex: null }), 'hold');
  assert.equal(gate({ anchorIndex: 11 }), 'drop');
  assert.equal(gate({ scoringFloorIndex: 11 }), 'drop');
});

test('P1 suspected omission deletes [suspected, frontier) and holds covered', () => {
  // Pending at 5 (suspected), 6, 7 false; frontier resumed at 9.
  assert.deepEqual(
    A.suspectedPendingDeletion(5, [4, 5, 6, 7, 9, 10], new Set([4, 9, 10])),
    [5, 6, 7]);
  // No direct beyond: everything at/after the suspicion goes.
  assert.deepEqual(A.suspectedPendingDeletion(5, [4, 5, 6], new Set([4])), [5, 6]);
  // Gate holds a covered word until the checker finalises.
  assert.equal(gate({ suspectedOmissionIndices: [8] }), 'hold');
  assert.equal(gate({ suspectedOmissionIndices: [11] }), 'flush'); // ahead: not covering
  assert.equal(gate({ idx: 100, frontierIdx: 102, directIndices: new Set([100, 101, 102]), suspectedOmissionIndices: [8] }), 'flush'); // stale span
});

/* P2 — aliasing */
const aliasPassage = () => {
  // A=2:68 shape: heads share 7 words, then diverge; B=next ayah.
  const prefix = ['qalu', 'ud', 'lana', 'rabbaka', 'yubayyin', 'lana', 'ma'];
  const normalised = [
    ...prefix, 'hiya', 'inna', 'albaqara', // A: 0..9
    ...prefix, 'lawnuha', 'inna', 'albaqara', // B: 10..19
    'qalu', 'ud', 'lana', 'rabbaka', 'ma', 'hiya', // C head shares 4
  ];
  const ayahKeys = [
    ...Array(10).fill('2:68'), ...Array(10).fill('2:69'), ...Array(6).fill('2:70'),
  ];
  return { normalised, ayahKeys };
};

test('P2 alias horizons: head prefix + suffix shapes, bounds', () => {
  const { normalised, ayahKeys } = aliasPassage();
  const hazards = A.computeAliasHorizons(normalised, ayahKeys);
  // Every prefix word of A carries a hazard to the divergence (7).
  for (let i = 0; i < 7; i++) {
    assert.ok(hazards.get(i)?.some((h) => h.divergentIndex === 7
      && h.counterpartHead === 10 && h.prefixLen === 7), `idx ${i}`);
  }
  // Divergent/suffix words of A: no head hazard.
  assert.ok(!hazards.get(7)?.some((h) => h.counterpartHead === 10));
  // Short common prefix (<3) never hazards.
  const none = A.computeAliasHorizons(
    ['a', 'b', 'x', 'a', 'b', 'y'], ['1:1', '1:1', '1:1', '1:2', '1:2', '1:2']);
  assert.equal(none.size, 0);
});

test('P2 gate: alias hold until divergence evidence; counterpart lock drops', () => {
  const { normalised, ayahKeys } = aliasPassage();
  const hazards = A.computeAliasHorizons(normalised, ayahKeys);
  const base = {
    idx: 2, timeMs: 0, nowMs: 10000, anchorIndex: 0, scoringFloorIndex: 0,
    aliasHazards: hazards.get(2),
  };
  // Frontier inside the shared prefix: hold.
  assert.equal(A.pendingGreenGate({ ...base, frontierIdx: 5, directIndices: new Set([2, 3, 4, 5]) }), 'hold');
  // Frontier past divergence but no divergent lock: still hold.
  assert.equal(A.pendingGreenGate({ ...base, frontierIdx: 9, directIndices: new Set([2, 3, 9]) }), 'hold');
  // Divergent word locked, counterpart not: flush.
  assert.equal(A.pendingGreenGate({ ...base, frontierIdx: 8, directIndices: new Set([2, 3, 4, 7, 8]) }), 'flush');
  // Counterpart prefix locked, no divergent evidence: drop (B said).
  assert.equal(A.pendingGreenGate({ ...base, frontierIdx: 12, directIndices: new Set([2, 3, 10, 11, 12]) }), 'drop');
  // Both recited (divergent + counterpart): flush stands.
  assert.equal(A.pendingGreenGate({ ...base, frontierIdx: 10, directIndices: new Set([2, 3, 4, 7, 8, 10]) }), 'flush');
});

test('P2 final aliasDemote: prefix uncertain, never missed, B never upgraded', () => {
  const { normalised, ayahKeys } = aliasPassage();
  const words = normalised.map((_, i) => {
    if (i < 7) return W('correct', 'direct'); // false-green prefix
    if (i < 10) return W('missed', 'checker', { checkerClass: 'omitted_word' });
    return W('not-reached', 'none'); // B head non-green
  });
  const out = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set([0, 1, 2, 3, 4, 5, 6]),
    aliasNormalised: normalised, aliasAyahKeys: ayahKeys,
  });
  assert.deepEqual(out.slice(0, 7), Array(7).fill('uncertain'));
  assert.deepEqual(out.slice(10, 17), Array(7).fill('not-reached')); // no transfer to B
  // Clean both-recited shape: A suffix not flagged, B green: no demote.
  const clean = normalised.map(() => W('correct', 'direct'));
  const outClean = A.classifyImproved(clean, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set(normalised.map((_, i) => i)),
    aliasNormalised: normalised, aliasAyahKeys: ayahKeys,
  });
  assert.ok(outClean.slice(0, 7).every((s) => s === 'correct'));
  // B head green + A suffix flagged: spec condition not met, no
  // demote. (Passage truncated before C, whose non-green head
  // would itself alias-demote A's first 4 words.)
  const bGreen = words.slice(0, 20)
    .map((w, i) => (i >= 10 && i < 17 ? W('correct', 'direct') : w));
  const outB = A.classifyImproved(bGreen, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set([0, 1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15, 16]),
    aliasNormalised: normalised.slice(0, 20), aliasAyahKeys: ayahKeys.slice(0, 20),
  });
  assert.ok(outB.slice(0, 7).every((s) => s === 'correct'));
});

/* P5 — tail/slack */
test('P5 scoring floor: below-floor direct lock is always not-reached', () => {
  const words = [W('correct', 'direct'), W('correct', 'direct'), W('correct', 'direct')];
  const out = A.classifyImproved(words, {
    anchorIndex: 2, scoringFloorIndex: 2, directIndices: new Set([0, 1, 2]),
  });
  assert.deepEqual(out, ['not-reached', 'not-reached', 'correct']);
});

test('P5 isolated direct demotes; resolved and neighboured stand', () => {
  const words = Array.from({ length: 12 }, (_, i) =>
    i === 5 || i === 10 ? W('correct', 'direct') : W('not-reached', 'none'));
  const out = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([5, 10]),
  });
  assert.equal(out[5], 'uncertain'); // 5:9 single false lock shape
  assert.equal(out[10], 'uncertain');
  const resolved = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([5, 10]),
    resolvedIndices: new Set([5]),
  });
  assert.equal(resolved[5], 'correct');
  const neighboured = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0, directIndices: new Set([5, 8, 10]),
  });
  assert.equal(neighboured[5], 'correct'); // direct within ±4
});

test('P5 out-of-order direct demotes; later in-order lock rescues', () => {
  // Tail word 9 locked at t=1000, lower words locked until t=9000.
  const words = Array.from({ length: 10 }, () => W('correct', 'direct'));
  const times = new Map(words.map((_, i) => [i, [2000 + i * 800]]));
  times.set(9, [1000]);
  const out = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set(words.map((_, i) => i)),
    directLockTimesMs: times,
  });
  assert.equal(out[9], 'uncertain'); // 3:143 tail shape
  assert.equal(out[8], 'correct');
  times.set(9, [1000, 9500]); // locked again in order
  const rescued = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set(words.map((_, i) => i)),
    directLockTimesMs: times,
  });
  assert.equal(rescued[9], 'correct');
});

/* P3 — span-live + provisional anchor */
test('P3 provisional anchor: explicit start + clean span exactly at floor only', () => {
  const base = {
    explicitStart: true, scoringFloorIndex: 4, spanStartIndex: 4,
    spanPer: 0.02, spanWords: 6, spanConfidence: 0.9,
  };
  assert.equal(A.provisionalAnchorIndex(base), 4);
  assert.equal(A.provisionalAnchorIndex({ ...base, explicitStart: false }), null);
  assert.equal(A.provisionalAnchorIndex({ ...base, spanStartIndex: 5 }), null);
  assert.equal(A.provisionalAnchorIndex({ ...base, spanPer: 0.2 }), null); // dirty span
  assert.equal(A.provisionalAnchorIndex({ ...base, spanConfidence: 0.3 }), null);
  assert.equal(A.provisionalAnchorIndex({ ...base, spanStartIndex: null }), null);
});

test('P3 span-clean pending flushes under the same gate + anchor check', () => {
  // Span-clean word at 4, support direct at 6, anchor at floor 4.
  assert.equal(gate({
    idx: 4, frontierIdx: 6, directIndices: new Set([6]),
    anchorIndex: 4, scoringFloorIndex: 4,
  }), 'flush');
  // Anchor not landed yet: hold, however clean the span.
  assert.equal(gate({
    idx: 4, frontierIdx: 6, directIndices: new Set([6]),
    anchorIndex: null, scoringFloorIndex: 4,
  }), 'hold');
});

/* P4 — head-cert v2 + skip-head controls (unit shape) */
test('P4 head-cert v2: every gate required, credit bounded to head ayah', () => {
  const base = {
    cover: { startIndex: 0, endIndex: 0, rawStartIndex: 0 },
    floorIndex: 0, spanStartIndex: 1, checkerClean: true,
    directIndices: new Set([1, 2]), headAyahEndIndex: 0,
  };
  assert.deepEqual(A.headCertV2Decision(base),
    { credit: true, creditEndIndex: 0, reason: 'relaxed-cover' });
  // Skip-head shape: no ambiguous cover at all -> no credit.
  assert.equal(A.headCertV2Decision({ ...base, cover: null }).credit, false);
  assert.equal(A.headCertV2Decision({
    ...base, cover: { startIndex: 1, endIndex: 2, rawStartIndex: 1 },
  }).credit, false); // cover not at floor
  assert.equal(A.headCertV2Decision({ ...base, spanStartIndex: 4 }).credit, false);
  assert.equal(A.headCertV2Decision({ ...base, checkerClean: false }).credit, false);
  assert.equal(A.headCertV2Decision({ ...base, directIndices: new Set([5]) }).credit, false);
  assert.equal(A.headCertV2Decision({ ...base, spanStartIndex: null }).credit, false);
  // Long cover: credit stops at the head ayah / span start.
  const bounded = A.headCertV2Decision({
    ...base,
    cover: { startIndex: 0, endIndex: 9, rawStartIndex: 0 },
    spanStartIndex: 3, headAyahEndIndex: 3,
    directIndices: new Set([10]),
  });
  assert.equal(bounded.credit, true);
  assert.equal(bounded.creditEndIndex, 2);
});

/* Wiring: tilawa + harness carry the gates (no UI/settings touched) */
test('wiring: pending gate, span-live, provisional, v2, harness detail+controls', { skip: skipUnlessPresent('tools/mic-whole-quran.mjs') }, () => {
  const tilawa = readFileSync(join(repoRoot, 'app/hifz/lib/tilawa.ts'), 'utf8');
  const harness = readFileSync(join(repoRoot, 'tools/mic-whole-quran.mjs'), 'utf8');
  for (const needle of [
    'pendingGreenGate', 'suspectedPendingDeletion', 'computeAliasHorizons',
    'provisionalAnchorIndex', 'headCertV2Decision', 'addPendingGreen',
    "'span-clean'", 'directLockTimesMs', 'aliasNormalised',
    'head-cert-v2', 'pendingGreenTimer', 'headCertFirstLockSpanDecision',
    'headCertDiag', 'preLockAmbiguousEvents', 'checkerFlags',
  ]) assert.ok(tilawa.includes(needle), needle);
  // Live green still only via pending/resolved paths: no new
  // direct emitWord correct outside the resolved branch shape.
  assert.match(tilawa, /flushPendingGreen\(directFrontierIdx, ev\.timeMs\)/);
  for (const needle of [
    'detailWords', 'omittedGreenKeys', 'liveOmittedGreenKeys',
    'zeroGreenAyahs', 'error-skiphead-', 'GREEN.has(e.status)',
  ]) assert.ok(harness.includes(needle), needle);
  for (const s of [2, 3, 7, 36]) {
    assert.ok(harness.includes('[2, 3, 7, 36]'), `skiphead surah ${s}`);
  }
});

/* Fake-engine integration: real createSession, scripted events. */
function makeSession({ surah, expected, startAyah }) {
  let handler = null;
  let mistakes = [];
  const fake = {
    startMemorization: () => ({
      subscribe: (cb) => { handler = cb; },
      pushAudio: async () => {},
      end: async () => {},
      dispose: () => {},
      now: () => 20000,
      mistakes: () => mistakes,
    }),
  };
  const live = [];
  const session = tilawa.createSession(fake, {
    surah, fromAyah: expected[0].ayah, toAyah: expected[expected.length - 1].ayah,
    expected, startAyah,
    onWord: (e) => live.push(`${e.surah}:${e.ayah}:${e.word}=${e.status}`),
  });
  let t = 1000;
  const pos = (state, ayah, word, opts = {}) => handler({
    type: 'position', v: 1, timeMs: (t += opts.dt ?? 800),
    referenceVersion: 'test', expected: null, state,
    observed: [{
      word: { surah, ayah, word },
      span: {
        start: { surah, ayah: opts.spanAyah ?? ayah, word: opts.spanStart ?? word },
        end: { surah, ayah: opts.spanEndAyah ?? ayah, word: opts.spanEnd ?? word },
      },
      confidence: opts.conf ?? 0.9, cost: opts.cost ?? 0, per: opts.per ?? 0,
    }],
  });
  const checker = (id, state, errorClass, ayah, word) => {
    const ev = {
      type: 'checker', v: 1, id, timeMs: (t += 100), state, errorClass,
      location: { surah, ayah, word }, confidence: 0.9,
    };
    if (state === 'confirmed') mistakes = [...mistakes.filter((m) => m.id !== id), ev];
    handler(ev);
  };
  return { session, live, pos, checker };
}

test('integration span-live + provisional anchor: short ayah greens live', async () => {
  const { session, live, pos } = makeSession({
    surah: 112,
    expected: [
      { surah: 112, ayah: 1, text: 'قل هو الله احد', uthmaniText: 'قل هو الله احد' },
      { surah: 112, ayah: 2, text: 'الله الصمد', uthmaniText: 'الله الصمد' },
    ],
    startAyah: { surah: 112, ayah: 1 },
  });
  // First lock on word 4, clean span covering 1..4 from the floor.
  pos('locked', 1, 4, { spanStart: 1, spanEnd: 4, per: 0 });
  pos('locked', 2, 1);
  pos('locked', 2, 2);
  pos('ambiguous', 2, 2, { conf: 0.4, per: 0.2, cost: 0.2, dt: 1600 });
  assert.ok(live.includes('112:1:1=correct'), `span word live green: ${live}`);
  const res = await session.stop();
  assert.equal(res.anchorKey, '112:1:1');
  assert.equal(res.words.find((w) => w.ayah === 1 && w.word === 1)?.status, 'correct');
});

test('integration alias: skipped A prefix never greens live, uncertain final, B suffix green', async () => {
  const prefix = 'قالوا ادع لنا ربك يبين لنا ما';
  const { session, live, pos, checker } = makeSession({
    surah: 2,
    expected: [
      { surah: 2, ayah: 68, text: `${prefix} هي ان البقرة`, uthmaniText: `${prefix} هي ان البقرة` },
      { surah: 2, ayah: 69, text: `${prefix} لونها ان البقرة`, uthmaniText: `${prefix} لونها ان البقرة` },
    ],
    startAyah: { surah: 2, ayah: 68 },
  });
  for (let w = 1; w <= 7; w++) pos('locked', 68, w); // tracker sits on A prefix
  checker('m1', 'suspected', 'omitted_word', 68, 8);
  // Reciter is on B; tracker only relocates at the divergence, so
  // B's head never locks (the measured 2:68 shape).
  for (let w = 8; w <= 10; w++) pos('locked', 69, w);
  checker('m1', 'confirmed', 'omitted_word', 68, 8);
  pos('ambiguous', 69, 10, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
  assert.ok(!live.some((e) => e.startsWith('2:68:') && e.endsWith('=correct')),
    `no live green in skipped ayah: ${live}`);
  const res = await session.stop();
  const aPrefix = res.words.filter((w) => w.ayah === 68 && w.word <= 7);
  assert.ok(aPrefix.every((w) => w.status === 'uncertain'),
    `A prefix uncertain: ${aPrefix.map((w) => w.status)}`);
  const bWords = res.words.filter((w) => w.ayah === 69);
  assert.ok(bWords.slice(7).every((w) => w.status === 'correct'),
    `B suffix green: ${bWords.map((w) => w.status)}`);
  assert.ok(bWords.slice(0, 7).every((w) => w.status !== 'correct'),
    `B prefix never upgraded by alias demote: ${bWords.map((w) => w.status)}`);
});

test('integration head-cert v2: single relaxed ambiguous event credits muqattaat head', async () => {
  const expected = [
    { surah: 2, ayah: 1, text: 'الم', uthmaniText: 'الم' },
    { surah: 2, ayah: 2, text: 'ذلك الكتاب لا ريب فيه', uthmaniText: 'ذلك الكتاب لا ريب فيه' },
  ];
  const run = async (withAmbiguous) => {
    const s = makeSession({ surah: 2, expected, startAyah: { surah: 2, ayah: 1 } });
    if (withAmbiguous) {
      s.pos('ambiguous', 1, 1, { conf: 0.6, per: 0.08, cost: 0.03 });
    }
    for (let w = 1; w <= 5; w++) s.pos('locked', 2, w, { per: 0.02 });
    s.pos('ambiguous', 2, 5, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
    const res = await s.session.stop();
    return { ...s, res, head: res.words.find((w) => w.ayah === 1) };
  };
  const credited = await run(true);
  assert.equal(credited.head.status, 'correct');
  assert.equal(credited.head.evidence, 'span-clean');
  assert.ok(credited.live.includes('2:1:1=correct'), `head live green: ${credited.live}`);
  // Skip-head control shape: identical audio from :2, no ambiguous
  // evidence for :1 — zero green, live and final.
  const skipped = await run(false);
  assert.notEqual(skipped.head.status, 'correct');
  assert.ok(!skipped.live.includes('2:1:1=correct'));
});

/* Round 2 — first-lock-span head leg, alias sequence proof,
 * omission-island demote. Measured lite shapes 2026-12-19:
 * clean muqattaat first-lock spans start AT the head word with
 * dirty per/cost and zero pre-lock ambiguous events; skip-head,
 * basmala-then-skip and wrong-muqattaat spans start at :2:1. */
test('R2 head span leg: measured clean shapes credit, controls refuse', () => {
  const base = {
    floorIndex: 0, headAyahEndIndex: 0,
    spanStartIndex: 0, spanEndIndex: 1,
    spanPer: 0.083, spanCost: 0.091, checkerClean: true,
    directIndices: new Set([1, 2, 3]),
  };
  // 2:1 (direct +1), 3:1 (per .200/cost .208, direct +3),
  // 7:1 (per .125/cost .143, direct +1), 36:1 (span ends at the
  // head, per .250/cost .200, direct +4).
  assert.deepEqual(A.headCertFirstLockSpanDecision(base),
    { credit: true, creditEndIndex: 0, reason: 'first-lock-span-start' });
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanPer: 0.2, spanCost: 0.208, directIndices: new Set([3, 4]),
  }).credit, true);
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanPer: 0.125, spanCost: 0.143,
  }).credit, true);
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanEndIndex: 0, spanPer: 0.25, spanCost: 0.2,
    directIndices: new Set([4, 5]),
  }).credit, true);
  // Skip-head / basmala-then-skip / wrong muqattaat: span starts
  // at :2:1 (index 1), however clean — no credit.
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanStartIndex: 1, spanEndIndex: 3, spanPer: 0, spanCost: 0,
  }).reason, 'span-start-not-at-floor');
  // Every other gate refuses on its own.
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, headAyahEndIndex: 3,
  }).reason, 'head-ayah-not-single-word');
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanStartIndex: null, spanEndIndex: null,
  }).reason, 'no-first-lock-span');
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanEndIndex: 3,
  }).reason, 'span-end-too-far');
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanPer: 0.31,
  }).reason, 'span-too-dirty');
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, spanCost: 0.31,
  }).reason, 'span-too-dirty');
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, checkerClean: false,
  }).reason, 'checker-not-clean');
  // Head recited, next ayah skipped: direct lock 8 words out is
  // no sequence confirmation — no credit.
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, directIndices: new Set([8, 9, 10]),
  }).reason, 'no-direct-lock-after-head');
  assert.equal(A.headCertFirstLockSpanDecision({
    ...base, directIndices: new Set([5]),
  }).reason, 'no-direct-lock-after-head');
});

test('R2 alias sequence proof: no checker flag, resume on B suffix demotes A prefix', () => {
  const { normalised, ayahKeys } = aliasPassage();
  // Measured 2:68 shape mapped onto the fixture (A 0..9, B 10..19,
  // C 20..25): A word1 direct-but-uncertain, A words2-7 green,
  // A suffix + B prefix silent, B divergent suffix direct, C green.
  // No checkerClass anywhere (mistakes=[] in the harness run).
  const words = normalised.map((_, i) => {
    if (i === 0) return W('uncertain', 'direct', { checkerUncertain: true });
    if (i < 7) return W('correct', 'direct');
    if (i < 17) return W('uncertain', 'none');
    return W('correct', 'direct');
  });
  const directIndices = new Set([
    0, 1, 2, 3, 4, 5, 6, 17, 18, 19, 20, 21, 22, 23, 24, 25,
  ]);
  const out = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0, directIndices,
    aliasNormalised: normalised, aliasAyahKeys: ayahKeys,
  });
  assert.deepEqual(out.slice(0, 7), Array(7).fill('uncertain'));
  assert.deepEqual(out.slice(10, 17), Array(7).fill('uncertain')); // B prefix: no transfer
  assert.deepEqual(out.slice(17, 20), Array(3).fill('correct')); // B suffix stands
  // Counterpart prefix direct-locked (even ungreened): the alias
  // verdict is no longer clean — no sequence demote.
  const counterpartLocked = A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set([...directIndices, 10, 11, 12]),
    aliasNormalised: normalised, aliasAyahKeys: ayahKeys,
  });
  assert.ok(counterpartLocked.slice(1, 7).every((s) => s === 'correct'));
  // Genuine A+B+C: suffix and counterpart prefix locked — no demote.
  const genuine = normalised.map(() => W('correct', 'direct'));
  const outGenuine = A.classifyImproved(genuine, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set(normalised.map((_, i) => i)),
    aliasNormalised: normalised, aliasAyahKeys: ayahKeys,
  });
  assert.ok(outGenuine.slice(0, 7).every((s) => s === 'correct'));
  // A prefix recited, then stop: B divergent region never locked.
  const stopped = normalised.map((_, i) =>
    i < 7 ? W('correct', 'direct') : W('not-reached', 'none'));
  const outStopped = A.classifyImproved(stopped, {
    anchorIndex: 0, scoringFloorIndex: 0,
    directIndices: new Set([0, 1, 2, 3, 4, 5, 6]),
    aliasNormalised: normalised, aliasAyahKeys: ayahKeys,
  });
  assert.ok(outStopped.slice(0, 7).every((s) => s === 'correct'));
});

test('R2 omission island: lone green after confirmed skip demotes, genuine stands', () => {
  // 5:9 shape: ayah B (3..12) flagged skipped_passage at its head,
  // one direct-green word at 5, rest of B silent, ayah C resumes.
  const ayahKeys = [
    ...Array(3).fill('5:8'), ...Array(10).fill('5:9'), ...Array(3).fill('5:10'),
  ];
  const normalised = ayahKeys.map((_, i) => `w${i}`);
  const mk = (over = {}) => {
    const words = ayahKeys.map((_, i) => {
      if (i < 3) return W('correct', 'direct');
      if (i === 3) return W('missed', 'direct', { checkerClass: 'skipped_passage' });
      if (i === 4) return W('missed', 'checker', { checkerClass: 'skipped_passage' });
      if (i === 5) return W('correct', 'direct');
      if (i < 13) return W('uncertain', 'none');
      if (i === 13) return W('uncertain', 'none');
      return W('correct', 'direct');
    });
    for (const [i, w] of Object.entries(over)) words[Number(i)] = w;
    return words;
  };
  const classify = (words, directIndices) => A.classifyImproved(words, {
    anchorIndex: 0, scoringFloorIndex: 0, directIndices,
    aliasNormalised: normalised, aliasAyahKeys: ayahKeys,
  });
  const direct = new Set([0, 1, 2, 3, 5, 14, 15]);
  assert.equal(classify(mk(), direct)[5], 'uncertain');
  // No checker omission: the same lone lock stands.
  const noFlag = mk({
    3: W('uncertain', 'none'), 4: W('uncertain', 'none'),
  });
  assert.equal(classify(noFlag, new Set([0, 1, 2, 5, 14, 15]))[5], 'correct');
  // Genuine resume inside the ayah: a second green word stands both.
  const resumed = mk({ 6: W('correct', 'direct') });
  const outResumed = classify(resumed, new Set([...direct, 6]));
  assert.equal(outResumed[5], 'correct');
  assert.equal(outResumed[6], 'correct');
  // A later direct lock inside the ayah (even ungreened) blocks it.
  const directAfter = mk({
    8: W('uncertain', 'direct', { checkerUncertain: true }),
  });
  assert.equal(classify(directAfter, new Set([...direct, 8]))[5], 'correct');
});

test('R2 integration head span leg: dirty span at head credits, skip-head refuses', async () => {
  const expected = [
    { surah: 3, ayah: 1, text: 'الم', uthmaniText: 'الم' },
    { surah: 3, ayah: 2, text: 'الله لا اله الا هو الحي القيوم', uthmaniText: 'الله لا اله الا هو الحي القيوم' },
  ];
  // Measured 3:1 shape: zero ambiguous events, first lock on 3:2:1
  // conf 0.173 span 3:1:1..3:2:1 per 0.2 cost 0.208, weak locks,
  // first direct lock at 3:2:3.
  const s = makeSession({ surah: 3, expected, startAyah: { surah: 3, ayah: 1 } });
  s.pos('locked', 2, 1, {
    spanAyah: 1, spanStart: 1, spanEndAyah: 2, spanEnd: 1,
    conf: 0.173, per: 0.2, cost: 0.208,
  });
  s.pos('locked', 2, 2, { conf: 0.496, per: 0.1, cost: 0.1 });
  s.pos('locked', 2, 3, { conf: 0.55, per: 0.05, cost: 0.05 });
  s.pos('locked', 2, 4, { conf: 0.66, per: 0.02, cost: 0.02 });
  s.pos('locked', 2, 5, { conf: 0.7, per: 0.02, cost: 0.02 });
  s.pos('ambiguous', 2, 5, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
  const res = await s.session.stop();
  const head = res.words.find((w) => w.ayah === 1);
  assert.equal(head.status, 'correct');
  assert.equal(head.evidence, 'span-clean');
  assert.ok(s.live.includes('3:1:1=correct'), `head live green: ${s.live}`);
  // Skip-head shape: first-lock span starts at :2:1 — zero green.
  const skipped = makeSession({ surah: 3, expected, startAyah: { surah: 3, ayah: 1 } });
  for (let w = 1; w <= 5; w++) skipped.pos('locked', 2, w, { per: 0, cost: 0 });
  skipped.pos('ambiguous', 2, 5, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
  const resSkipped = await skipped.session.stop();
  assert.notEqual(resSkipped.words.find((w) => w.ayah === 1).status, 'correct');
  assert.ok(!skipped.live.includes('3:1:1=correct'));
});

test('R2 integration head span leg: weak lock ON the head still credits (36:1 shape)', async () => {
  const expected = [
    { surah: 36, ayah: 1, text: 'يس', uthmaniText: 'يس' },
    { surah: 36, ayah: 2, text: 'والقران الحكيم', uthmaniText: 'والقران الحكيم' },
    { surah: 36, ayah: 3, text: 'انك لمن المرسلين', uthmaniText: 'انك لمن المرسلين' },
    { surah: 36, ayah: 4, text: 'على صراط مستقيم', uthmaniText: 'على صراط مستقيم' },
  ];
  // Measured 36:1 shape: first lock ON 36:1:1 conf 0.122 span
  // 36:1:1..36:1:1 per 0.25 cost 0.2, weak locks through 36:3:1,
  // first direct lock at 36:3:2 (head+4).
  const s = makeSession({ surah: 36, expected, startAyah: { surah: 36, ayah: 1 } });
  s.pos('locked', 1, 1, { conf: 0.122, per: 0.25, cost: 0.2 });
  s.pos('locked', 2, 1, { conf: 0.1, per: 0.2, cost: 0.2 });
  s.pos('locked', 2, 2, { conf: 0.08, per: 0.2, cost: 0.2 });
  s.pos('locked', 3, 1, { conf: 0.27, per: 0.1, cost: 0.1 });
  s.pos('locked', 3, 2, { conf: 0.59, per: 0.05, cost: 0.05 });
  s.pos('locked', 3, 3, { conf: 0.66, per: 0.02, cost: 0.02 });
  // Further direct locks land the anchor; the queued head pending
  // green flushes under the same gate as any span-clean word.
  s.pos('locked', 4, 1, { conf: 0.73, per: 0.02, cost: 0.02 });
  s.pos('locked', 4, 2, { conf: 0.76, per: 0.02, cost: 0.02 });
  s.pos('locked', 4, 3, { conf: 0.78, per: 0.02, cost: 0.02 });
  s.pos('ambiguous', 4, 3, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
  const res = await s.session.stop();
  const head = res.words.find((w) => w.ayah === 1);
  assert.equal(head.status, 'correct');
  assert.equal(head.evidence, 'span-clean');
  assert.ok(s.live.includes('36:1:1=correct'), `head live green: ${s.live}`);
});

/* Jump2 resolved flip-flop (error-jump2-juz7-6-16, lite): false
 * lock on the first jumped-over word, checker suspected
 * skipped_passage, resolved 160 ms later on that same
 * pre-suspicion lock, re-suspected 40 ms later, finally
 * confirmed. The word lit live self-corrected inside the omitted
 * ayah. Omission credit must postdate the suspicion, and resolved
 * live green must pass the pending gate like every other word. */
test('resolvedCreditLock: omission credit needs a post-suspicion lock', () => {
  const base = {
    errorClass: 'skipped_passage', suspectedTimeMs: 34040,
    resolvedTimeMs: 34200,
  };
  // Measured trace: only the pre-suspicion false lock exists.
  assert.equal(A.resolvedCreditLock({ ...base, directLockTimesMs: [32720] }), false);
  // Reader went back and said it after the suspicion: credits.
  assert.equal(A.resolvedCreditLock({ ...base, directLockTimesMs: [32720, 35500] }), true);
  assert.equal(A.resolvedCreditLock({
    ...base, errorClass: 'omitted_word', directLockTimesMs: [34040],
  }), true);
  // Wrong-word resolution: the pre-flag lock is the saying the
  // checker doubted then accepted — existing tolerance stands.
  assert.equal(A.resolvedCreditLock({
    ...base, errorClass: 'wrong_word', directLockTimesMs: [32720],
  }), true);
  // No suspicion recorded: fall back to resolvedHasLock tolerance.
  assert.equal(A.resolvedCreditLock({
    ...base, suspectedTimeMs: null, directLockTimesMs: [32720],
  }), true);
  assert.equal(A.resolvedCreditLock({ ...base, directLockTimesMs: [] }), false);
});

test('integration resolved flip-flop: jumped-over word never greens live', async () => {
  const s = makeSession({
    surah: 6,
    expected: [
      { surah: 6, ayah: 1, text: 'قل سيروا في الارض', uthmaniText: 'قل سيروا في الارض' },
      { surah: 6, ayah: 2, text: 'وهو القاهر فوق عباده وهو الحكيم', uthmaniText: 'وهو القاهر فوق عباده وهو الحكيم' },
      { surah: 6, ayah: 3, text: 'الذين اتيناهم الكتاب يعرفونه كما يعرفون', uthmaniText: 'الذين اتيناهم الكتاب يعرفونه كما يعرفون' },
    ],
    startAyah: { surah: 6, ayah: 1 },
  });
  for (let w = 1; w <= 4; w++) s.pos('locked', 1, w);
  s.pos('locked', 2, 1, { conf: 0.7 }); // tracker false lock, jump begins
  s.checker('m1', 'suspected', 'skipped_passage', 2, 1);
  s.checker('m1', 'resolved', 'skipped_passage', 2, 1); // flip-flop, no new lock
  s.checker('m2', 'suspected', 'skipped_passage', 2, 1);
  for (let w = 1; w <= 6; w++) s.pos('locked', 3, w); // resumed after the jump
  s.checker('m2', 'confirmed', 'skipped_passage', 2, 1);
  s.pos('ambiguous', 3, 6, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
  assert.ok(!s.live.some((e) => e.startsWith('6:2:')
    && (e.endsWith('=correct') || e.endsWith('=self-corrected'))),
    `no live green in omitted ayah: ${s.live}`);
  const res = await s.session.stop();
  assert.equal(res.words.find((w) => w.ayah === 2 && w.word === 1)?.status, 'missed');
  assert.ok(res.words.filter((w) => w.ayah === 3)
    .every((w) => w.status === 'correct' || w.status === 'self-corrected'),
    `resumed ayah green final: ${res.words.map((w) => `${w.ayah}:${w.word}=${w.status}`)}`);
});

test('integration genuine self-correction still greens live and final', async () => {
  const text = 'بسم الله الرحمن الرحيم الحمد لله رب العالمين';
  const mk = () => makeSession({
    surah: 1,
    expected: [{ surah: 1, ayah: 1, text, uthmaniText: text }],
    startAyah: { surah: 1, ayah: 1 },
  });
  // Omitted word, reader goes back and says it (lock after the
  // suspicion/resolution), then continues.
  const due = mk();
  for (let w = 1; w <= 3; w++) due.pos('locked', 1, w);
  due.checker('m1', 'suspected', 'omitted_word', 1, 4);
  due.pos('locked', 1, 5); due.pos('locked', 1, 6);
  due.checker('m1', 'resolved', 'omitted_word', 1, 4);
  // Goes back, re-says the word and continues from there.
  for (let w = 4; w <= 8; w++) due.pos('locked', 1, w);
  due.pos('ambiguous', 1, 8, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
  assert.ok(due.live.includes('1:1:4=self-corrected'),
    `correction lights live: ${due.live}`);
  const dueRes = await due.session.stop();
  assert.equal(dueRes.words.find((w) => w.word === 4)?.status, 'self-corrected');
  assert.equal(dueRes.correctCount, 8, dueRes.words.map((w) => `${w.word}=${w.status}/${w.evidence}`).join(' '));
  // Wrong word corrected in place.
  const wrong = mk();
  for (let w = 1; w <= 3; w++) wrong.pos('locked', 1, w);
  wrong.checker('m1', 'suspected', 'wrong_word', 1, 4);
  wrong.pos('locked', 1, 4);
  wrong.checker('m1', 'resolved', 'wrong_word', 1, 4);
  for (let w = 5; w <= 8; w++) wrong.pos('locked', 1, w);
  wrong.pos('ambiguous', 1, 8, { conf: 0.4, per: 0.2, cost: 0.2, dt: 2000 });
  assert.ok(wrong.live.includes('1:1:4=self-corrected'),
    `wrong-word correction lights live: ${wrong.live}`);
  const wrongRes = await wrong.session.stop();
  assert.equal(wrongRes.words.find((w) => w.word === 4)?.status, 'self-corrected');
  assert.equal(wrongRes.correctCount, 8, wrongRes.words.map((w) => `${w.word}=${w.status}/${w.evidence}`).join(' '));
});

test('v1.42 long takes bound timestamp lookups independently of lock order',()=>{
  const n=1500;
  const words=Array.from({length:n},()=>W('correct','direct'));
  const directIndices=new Set(Array.from({length:n},(_,i)=>n-i-1));
  let lookups=0;
  const out=A.classifyImproved(words,{anchorIndex:0,scoringFloorIndex:0,directIndices,
    directLockTimesMs:{get(i){lookups++;return [i===103?0:i*100]}}});
  assert.equal(out[103],'uncertain');
  assert.equal(out.filter(x=>x==='correct').length,n-1);
  assert.ok(lookups<=n*2);
});
