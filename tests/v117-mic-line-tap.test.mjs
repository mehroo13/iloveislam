// tests/v117-mic-line-tap.test.mjs — v1.17 workstream B regressions:
// mic state model (self-corrected != uncertain, provisional due,
// withdrawn), exact line-tap seek + honest degradation, canonical
// word identity across page splits (pause-mark token seeding), and
// live-emit dedupe. Drives the REAL adapter (createSession) with a
// fake Tilawa session emitting scripted engine events — no network,
// no device, no fabricated accuracy: these lock state semantics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

// tilawa.ts has a type-only @tilawa/core/web import that tsc cannot
// resolve under Node resolution (erased at compile; JS still emits —
// same tolerance as tools/mic-poststop-verify.mjs), so compile here
// instead of via helpers.compileTs which throws on any tsc exit.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const outDir = mkdtempSync(join(tmpdir(), 'ili-v117-'));
try {
  execFileSync(join(repoRoot, 'node_modules', '.bin', 'tsc'), [
    join(repoRoot, 'next-env.d.ts'),
    join(repoRoot, 'app/hifz/lib/tilawa.ts'),
    join(repoRoot, 'app/hifz/lib/line-tap.ts'),
    join(repoRoot, 'app/hifz/lib/reader-words.ts'),
    join(repoRoot, 'app/hifz/lib/word-numbering.ts'),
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
const tilawa = load('app/hifz/lib/tilawa.ts');
const lineTap = load('app/hifz/lib/line-tap.ts');
const words = load('app/hifz/lib/reader-words.ts');
const numbering = load('app/hifz/lib/word-numbering.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

/* ---------------- fake Tilawa session ---------------- */
const TEXT = 'بسم الله الرحمن الرحيم الحمد لله رب العالمين'; // 8 spoken words, 1:1
function makeTake() {
  let handler = null;
  let mistakes = [];
  const fake = {
    startMemorization: () => ({
      subscribe: (cb) => { handler = cb; },
      pushAudio: async () => {},
      end: async () => {},
      dispose: () => {},
      now: () => 8000,
      mistakes: () => mistakes,
    }),
  };
  const live = [];
  const session = tilawa.createSession(fake, {
    surah: 1, fromAyah: 1, toAyah: 1,
    expected: [{ surah: 1, ayah: 1, text: TEXT, uthmaniText: TEXT }],
    onWord: (e) => live.push(`${e.surah}:${e.ayah}:${e.word}=${e.status}`),
  });
  let t = 1000;
  const locked = (word, conf = 0.9, extra = {}) => handler({
    type: 'position', v: 1, timeMs: (t += 400), referenceVersion: 'test',
    expected: null, state: 'locked',
    observed: [{ word: { surah: 1, ayah: 1, word }, span: { start: { surah: 1, ayah: 1, word }, end: { surah: 1, ayah: 1, word } }, confidence: conf, cost: 0, per: 0 }],
    ...extra,
  });
  const ambiguous = (word) => handler({
    type: 'position', v: 1, timeMs: (t += 400), referenceVersion: 'test',
    expected: null, state: 'ambiguous',
    observed: [{ word: { surah: 1, ayah: 1, word }, confidence: 0.4, cost: 0.2, per: 0.2 }],
  });
  const checker = (id, state, errorClass, word, extra = {}) => {
    const ev = { type: 'checker', v: 1, id, timeMs: (t += 100), state, errorClass, location: { surah: 1, ayah: 1, word }, confidence: 0.9, ...extra };
    if (state === 'confirmed') mistakes = [...mistakes.filter((m) => m.id !== id), ev];
    handler(ev);
    return ev;
  };
  const anchor = () => { locked(1); locked(2); locked(3); };
  return { session, live, locked, ambiguous, checker, anchor };
}
const statusOf = (res, word) => res.words.find((w) => w.word === word)?.status;

/* ---------------- mic state model ---------------- */

test('resolved after due omission: self-corrected, counts correct, never uncertain', async () => {
  const { session, live, locked, checker, anchor } = makeTake();
  anchor();
  checker('m1', 'suspected', 'omitted_word', 4, { due: true });
  locked(5); locked(6);
  checker('m1', 'resolved', 'omitted_word', 4); // went back and said it
  locked(4); // the tracker locks the re-recited word (resolved alone
  // never credits in the one mic's best grading — no false green)
  locked(7); locked(8);
  const res = await session.stop();
  assert.equal(statusOf(res, 4), 'self-corrected');
  assert.equal(res.selfCorrectedCount, 1);
  assert.equal(res.uncertainCount, 0);
  assert.equal(res.missedCount, 0);
  assert.equal(res.correctCount, 8);
  assert.equal(res.reachedCount, 8);
  assert.deepEqual(res.mistakes, []);
  assert.ok(live.includes('1:1:4=provisional'), 'due shown provisionally');
  assert.ok(live.includes('1:1:4=self-corrected'), 'resolution lights it');
  assert.ok(!live.includes('1:1:4=uncertain'), 'never falls back to uncertain');
});

test('resolved wrong word (self-correction) is correct, not outstanding', async () => {
  const { session, locked, checker, anchor } = makeTake();
  anchor();
  checker('m1', 'suspected', 'wrong_word', 4);
  locked(4);
  checker('m1', 'resolved', 'wrong_word', 4);
  locked(5); locked(6); locked(7); locked(8);
  const res = await session.stop();
  assert.equal(statusOf(res, 4), 'self-corrected');
  assert.equal(res.correctCount, 8);
  assert.equal(res.uncertainCount, 0);
});

test('uncertain after due: amber, not missed, not in mistake log', async () => {
  const { session, locked, checker, anchor } = makeTake();
  anchor();
  checker('m1', 'suspected', 'omitted_word', 4, { due: true });
  locked(5); locked(6);
  checker('m1', 'uncertain', 'omitted_word', 4);
  locked(7); locked(8);
  const res = await session.stop();
  assert.equal(statusOf(res, 4), 'uncertain');
  assert.equal(res.uncertainCount, 1);
  assert.equal(res.missedCount, 0);
  assert.deepEqual(res.mistakes, []);
});

test('uncertain blip on a cleanly locked word does not demote it', async () => {
  const { session, locked, checker, anchor } = makeTake();
  anchor(); locked(4); locked(5);
  checker('m9', 'suspected', 'wrong_word', 5);
  checker('m9', 'uncertain', 'wrong_word', 5);
  locked(6); locked(7); locked(8);
  const res = await session.stop();
  assert.equal(statusOf(res, 5), 'correct');
  assert.equal(res.uncertainCount, 0);
  assert.equal(res.correctCount, 8);
});

test('confirmed omission stands; resolved other occurrence does not clear it', async () => {
  const { session, locked, checker, anchor } = makeTake();
  anchor();
  checker('m1', 'suspected', 'omitted_word', 4, { due: true });
  locked(5); locked(6);
  checker('m1', 'confirmed', 'omitted_word', 4);
  checker('m2', 'resolved', 'omitted_word', 4); // different occurrence
  locked(7); locked(8);
  const res = await session.stop();
  assert.equal(statusOf(res, 4), 'missed');
  assert.equal(res.missedCount, 1);
  assert.equal(res.mistakes.length, 1);
  assert.equal(res.mistakes[0].state, 'confirmed');
});

test('confirmed then resolved same id (legacy) becomes self-corrected', async () => {
  const { session, locked, checker, anchor } = makeTake();
  anchor(); locked(4);
  checker('m1', 'confirmed', 'wrong_word', 4);
  checker('m1', 'resolved', 'wrong_word', 4);
  locked(5); locked(6); locked(7); locked(8);
  const res = await session.stop();
  assert.equal(statusOf(res, 4), 'self-corrected');
  assert.equal(res.missedCount, 0);
  assert.deepEqual(res.mistakes, [], 'resolved never logged');
});

test('added word is extra, distinct from missed', async () => {
  const { session, locked, checker, anchor } = makeTake();
  anchor(); locked(4);
  checker('m1', 'confirmed', 'added_word', 4);
  locked(5); locked(6); locked(7); locked(8);
  const res = await session.stop();
  assert.equal(statusOf(res, 4), 'extra');
  assert.equal(res.extraCount, 1);
  assert.equal(res.missedCount, 0);
});

test('withdrawn word un-lights and is not credited; re-recited counts', async () => {
  const { session, live, locked, anchor } = makeTake();
  anchor(); locked(4); locked(5);
  locked(6, 0.9, { withdrawn: [{ surah: 1, ayah: 1, word: 5 }] });
  let res = await session.stop();
  // Withdrawn = not credited; bounded by direct neighbours with no
  // checker evidence it is honestly uncertain, never green/missed.
  assert.equal(statusOf(res, 5), 'uncertain');
  assert.ok(live.includes('1:1:5=withdrawn'));
  assert.equal(res.correctCount, 5); // 1,2,3,4,6

  const again = makeTake();
  again.anchor(); again.locked(4);
  again.locked(5, 0.9, { withdrawn: [{ surah: 1, ayah: 1, word: 4 }] });
  again.locked(4); again.locked(6); again.locked(7); again.locked(8);
  res = await again.session.stop();
  assert.equal(statusOf(res, 4), 'correct', 're-observed after withdrawal counts');
});

test('noise/ambiguous only: nothing credited, no fabricated correct', async () => {
  const { session, ambiguous } = makeTake();
  ambiguous(1); ambiguous(2); ambiguous(3);
  const res = await session.stop();
  assert.equal(res.correctCount, 0);
  assert.equal(res.unclear, true);
});

test('repeat locks dedupe live emits (UI churn); status change still emits', async () => {
  const { session, live, locked, checker, anchor } = makeTake();
  anchor();
  locked(4); locked(4); locked(4); locked(4);
  // Live green is deferred (blue tracking first); advancing two
  // words with no checker suspicion flushes exactly one green.
  locked(5); locked(6); locked(7); locked(8);
  checker('m1', 'confirmed', 'wrong_word', 4);
  await session.stop();
  assert.equal(live.filter((x) => x === '1:1:4=correct').length, 1);
  assert.equal(live.filter((x) => x === '1:1:4=wrong').length, 1);
});

test('pause then continue: words either side correct', async () => {
  const { session, locked, anchor } = makeTake();
  anchor(); locked(4);
  // long pause = no events; then continue
  locked(5); locked(6); locked(7); locked(8);
  const res = await session.stop();
  assert.equal(res.correctCount, 8);
});

test('merge: self-corrected survives segment merge and re-analysis upgrade', async () => {
  const a = makeTake(); a.anchor(); a.locked(4);
  a.checker('m1', 'resolved', 'wrong_word', 4);
  const segA = await a.session.stop();
  const b = makeTake(); b.anchor();
  const segB = await b.session.stop();
  const merged = tilawa.mergeSessionResults([segA, segB]);
  assert.equal(statusOf(merged, 4), 'self-corrected');
  assert.equal(merged.selfCorrectedCount, 1);
  assert.ok(merged.correctCount >= 4);

  const live = { ...segB, words: segB.words.map((w) => w.word === 4 ? { ...w, status: 'uncertain', confidence: 0.4 } : w), uncertainCount: 1 };
  const { result, upgradedKeys } = tilawa.mergeReanalysisResult(live, segA);
  assert.equal(statusOf(result, 4), 'self-corrected');
  assert.ok(upgradedKeys.includes('1:1:4'));
  assert.equal(result.uncertainCount, 0);
});

/* ---------------- exact line tap ---------------- */

test('firstRecitableWord skips rosettes, keeps mid-ayah position', () => {
  const target = lineTap.firstRecitableWord([
    { isEnd: true, verseKey: '2:13', keys: [], position: 20 },
    { isEnd: false, verseKey: '2:14', keys: ['2:14:1'], position: 1 },
  ]);
  assert.deepEqual(target, { verseKey: '2:14', position: 1, keys: ['2:14:1'] });
  const mid = lineTap.firstRecitableWord([
    { isEnd: false, verseKey: '2:255', keys: ['2:255:18'], position: 18 },
  ]);
  assert.equal(mid.position, 18);
  assert.equal(lineTap.firstRecitableWord([]), null);
});

test('segment seek: exact / earlier / start / none, string fields normalised', () => {
  const segs = [[0, 1, 40, 980], [1, 2, 980, 1500], [3, 4, 2000, 2600]];
  assert.deepEqual(lineTap.segmentSeekForPosition(segs, 2),
    { kind: 'exact', startMs: 980, segmentPosition: 2 });
  assert.deepEqual(lineTap.segmentSeekForPosition(segs, 3),
    { kind: 'earlier', startMs: 980, segmentPosition: 2 });
  assert.deepEqual(lineTap.segmentSeekForPosition([[0, 3, 4980, 8580]], 1),
    { kind: 'start', startMs: 0, segmentPosition: null });
  assert.deepEqual(lineTap.segmentSeekForPosition([], 5),
    { kind: 'none', startMs: 0, segmentPosition: null });
  // as-Sudais ships segment fields as strings
  assert.deepEqual(lineTap.segmentSeekForPosition([['0', '1', '50', '980']], 1),
    { kind: 'exact', startMs: 50, segmentPosition: 1 });
  assert.equal(lineTap.lineTapLimitationMessage({ kind: 'exact', startMs: 1, segmentPosition: 1 }, '2:255'), null);
  assert.match(lineTap.lineTapLimitationMessage({ kind: 'earlier', startMs: 1, segmentPosition: 1 }, '2:255', 'X'), /isn't available for X/);
  assert.match(lineTap.lineTapLimitationMessage({ kind: 'none', startMs: 0, segmentPosition: null }, '2:255'), /from its start/);
});

/* ---------------- canonical word identity ---------------- */

test('token seed: pause-mark tokens before a page split do not shift keys', () => {
  // 18:56 shape: raw word 6 carries a pause mark (2 tokens).
  const full = 'w1 w2 w3 w4 w5 وَمُنذِرِينَ ۚ w7 w8';
  assert.equal(words.tokenIndexForRawPosition(full, 6), 5);
  assert.equal(words.tokenIndexForRawPosition(full, 7), 7, 'word 7 token index skips the pause token');
  assert.equal(words.tokenIndexForRawPosition(full, 99), null);
  assert.equal(words.tokenIndexForRawPosition(undefined, 7), null);

  // Continuation page carrying only words 7-8: keys must match the
  // full-ayah numbering (token 8, 9), not restart / undercount.
  const entries = words.displayEntriesForLine(
    [
      { text: 'w7', keyText: 'w7', isEnd: false, verseKey: '18:56', position: 7, tokenSeed: words.tokenIndexForRawPosition(full, 7) },
      { text: 'w8', keyText: 'w8', isEnd: false, verseKey: '18:56', position: 8, tokenSeed: words.tokenIndexForRawPosition(full, 8) },
    ],
    new Map(), (t) => t, new Map(),
  );
  assert.deepEqual(entries[0].keys, ['18:56:8']);
  assert.deepEqual(entries[1].keys, ['18:56:9']);
  assert.equal(entries[0].verseWordIdx, 6, 'raw index stays position-1');

  // Audio segment keys for the same subset agree with display keys.
  const segKeys = words.audioDisplayKeys({
    verse_key: '18:56', text_uthmani: full,
    words: [
      { text_uthmani: 'w7', char_type_name: 'word', position: 7 },
      { text_uthmani: 'w8', char_type_name: 'word', position: 8 },
    ],
  });
  assert.equal(segKeys[6], '18:56:8', 'segment position 7 lights display key 18:56:8');
  assert.equal(segKeys[7], '18:56:9');

  // Tilawa REF 7 -> display token key via word-numbering agrees.
  const tokens = numbering.refAndDisplayLists(full).ref;
  assert.ok(tokens.length >= 7);
});

test('2:13 continuation identity: source/display/audio keys agree, no restart', () => {
  const entries = words.displayEntriesForLine(
    [
      { text: 'a', keyText: 'a', isEnd: false, verseKey: '2:13', position: 18 },
      { text: 'b', keyText: 'b', isEnd: false, verseKey: '2:13', position: 19 },
    ],
    new Map(), (t) => t, new Map(),
  );
  assert.deepEqual(entries.map((e) => e.keys), [['2:13:18'], ['2:13:19']]);
  const segKeys = words.audioDisplayKeys({
    verse_key: '2:13',
    words: [
      { text_uthmani: 'a', char_type_name: 'word', position: 18 },
      { text_uthmani: 'b', char_type_name: 'word', position: 19 },
    ],
  });
  assert.equal(segKeys[17], '2:13:18');
  assert.equal(segKeys[18], '2:13:19');
  const spokenKeys = words.audioSpokenKeys({
    verse_key: '2:13',
    words: [{ text_uthmani: 'a', char_type_name: 'word', position: 18 }],
  });
  assert.equal(spokenKeys[17], '2:13:18');
});

/* ---------------- source guards ---------------- */

test('line tap guards: pan/pinch/long-press cannot trigger playback', () => {
  const fp = read('app/hifz/components/MushafFixedPage.tsx');
  assert.ok(fp.includes('firstRecitableWord(display)'), 'line tap reports first word');
  assert.ok(fp.includes('consumeWordLongPress() || wordTapsSuppressed()'), 'long-press + zoom suppression on line click');
  assert.ok(fp.includes('if (!tapGuard.ok(e)) return;'), 'pan guard on line click');
  const rs = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(rs.includes('segmentSeekForPosition'), 'exact segment seek');
  assert.ok(rs.includes('lineTapLimitationMessage'), 'honest limitation notice');
  assert.ok(rs.includes('playFromLineWord'), 'line-word playback wired');
});

test('mic lifecycle guards: background + device loss stop the take', () => {
  const rs = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(rs.includes("document.addEventListener('visibilitychange', onVisibility)"));
  assert.ok(rs.includes('micDeviceLost && micStateRef.current'));
  const coach = read('app/hifz/components/RecitationCoach.tsx');
  assert.ok(coach.includes("document.addEventListener('visibilitychange', onVisibility)"));
  assert.ok(coach.includes('micDeviceLost && micStateRef.current'));
});

test('resolved is never funnelled into uncertain (v1.16 defect guard)', () => {
  const t = read('app/hifz/lib/tilawa.ts');
  assert.ok(!t.includes("ev.state === 'resolved' || ev.state === 'uncertain'"));
  assert.ok(t.includes("'self-corrected'"));
  assert.ok(t.includes('ev.withdrawn'), 'withdrawn handled');
  assert.ok(t.includes('ev.due'), 'provisional due handled');
});
