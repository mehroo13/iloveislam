// v1.33 slice A — planner/recall only (mic frozen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const c = compileTs(
  'app/hifz/lib/practice-planner.ts',
  'app/hifz/juz.ts',
  'app/hifz/surahs.ts',
);
const P = c.load('app/hifz/lib/practice-planner.ts');
const { JUZ_PAGES } = c.load('app/hifz/juz.ts');
const { ALL_SURAHS } = c.load('app/hifz/surahs.ts');
test.after(() => c.cleanup());
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const counts = ALL_SURAHS.map((s) => s.ayahCount);

test('minutes clamp 1-120 in lib', () => {
  assert.equal(P.resolvePlannerPrefs({ minutes: 1 }).minutes, 1);
  assert.equal(P.resolvePlannerPrefs({ minutes: 90 }).minutes, 90);
  assert.equal(P.resolvePlannerPrefs({ minutes: 999 }).minutes, 120);
  const one = P.dailyPlan({ minutes: 1, due: ['1:1', '1:2'], weak: [], sabqi: [], manzil: [], sabaq: [] });
  assert.equal(one.length, 1);
  const many = P.dailyPlan({
    minutes: 120, due: Array.from({ length: 90 }, (_, i) => `2:${i + 1}`),
    weak: [], sabqi: [], manzil: [], sabaq: [],
  });
  assert.ok(many.length > 1 && many.length <= 80);
});

test('recall map always represents all 30 juz', () => {
  const empty = P.recallMap([], (k) => P.juzForKey(k, JUZ_PAGES));
  assert.equal(empty.length, 30);
  assert.deepEqual(empty.map((r) => r.juz), Array.from({ length: 30 }, (_, i) => i + 1));
  assert.ok(empty.every((r) => r.band === 'none' && r.total === 0));
  const some = P.recallMap(
    [{ key: '78:1', streak: 5, failed: false }, { key: 'bad', streak: 0, failed: true }],
    (k) => P.juzForKey(k, JUZ_PAGES),
  );
  assert.equal(some.length, 30);
  assert.equal(some[29].total, 1);
  assert.equal(some[29].band, 'strong');
});

test('real juz mapping from segment data (not ceil(surah/4))', () => {
  assert.equal(JUZ_PAGES.length, 30);
  assert.equal(P.juzForKey('1:1', JUZ_PAGES), 1);
  assert.equal(P.juzForKey('2:141', JUZ_PAGES), 1);
  assert.equal(P.juzForKey('2:142', JUZ_PAGES), 2);
  assert.equal(P.juzForKey('2:286', JUZ_PAGES), 3);
  assert.equal(P.juzForKey('36:27', JUZ_PAGES), 22);
  assert.equal(P.juzForKey('36:28', JUZ_PAGES), 23);
  assert.equal(P.juzForKey('78:1', JUZ_PAGES), 30);
  assert.equal(P.juzForKey('114:6', JUZ_PAGES), 30);
  assert.equal(P.juzForKey('999:1', JUZ_PAGES), 0);
  assert.deepEqual(P.juzKeyRange(JUZ_PAGES[0]), { first: '1:1', last: '2:141' });
  assert.deepEqual(P.juzKeyRange(JUZ_PAGES[29]), { first: '78:1', last: '114:6' });
});

test('ayah connection chain is sequential across surahs', () => {
  assert.equal(counts.reduce((a, b) => a + b, 0), 6236);
  assert.deepEqual(P.sequentialAyahChain('1:6', 5, counts),
    ['1:6', '1:7', '2:1', '2:2', '2:3', '2:4']);
  assert.deepEqual(P.sequentialAyahChain('2:286', 1, counts), ['2:286', '3:1']);
  assert.deepEqual(P.sequentialAyahChain('114:5', 5, counts), ['114:5', '114:6']);
  assert.deepEqual(P.sequentialAyahChain('1:8', 1, counts), []);
  assert.equal(P.previousAyahKey('2:1', counts), '1:7');
  assert.equal(P.previousAyahKey('1:1', counts), null);
});

test('page ayah range from edition page starts', () => {
  assert.deepEqual(P.pageAyahRange(['1:1', '2:1', '2:6'], 1, counts),
    { page: 1, first: '1:1', last: '1:7', count: 7, totalPages: 3 });
  assert.deepEqual(P.pageAyahRange(['1:1', '2:1', '2:6'], 2, counts),
    { page: 2, first: '2:1', last: '2:5', count: 5, totalPages: 3 });
  // Split ayah continuing on the next page still ends the range.
  assert.equal(P.pageAyahRange(['2:1', '2:1'], 1, counts).last, '2:1');
  assert.equal(P.pageAyahRange(['1:1'], 1, counts).count, 6236);
  assert.equal(P.pageAyahRange(['1:1'], 2, counts), null);
});

test('resume goes to first undone and marks it done; parse validates', () => {
  const saved = P.parseSavedPlan({ keys: ['1:1', 'bad', '1:2', '1:3'], done: ['1:1', '1:1', '9:9'], at: 1000 });
  assert.deepEqual(saved, { keys: ['1:1', '1:2', '1:3'], done: ['1:1'], at: 1000 });
  assert.ok(P.resumablePlan(saved, 2000));
  const step = P.resumeNext(saved);
  assert.equal(step.key, '1:2');
  assert.deepEqual(step.saved.done, ['1:1', '1:2']);
  assert.equal(P.resumeNext({ keys: ['1:1'], done: ['1:1'], at: 0 }), null);
  assert.equal(P.resumeNext(null), null);
  assert.equal(P.parseSavedPlan(null), null);
  assert.equal(P.parseSavedPlan({ keys: [], done: [], at: 0 }), null);
  assert.equal(P.parseSavedPlan({ keys: ['1:1'], done: [], at: 'x' }), null);
});

test('component: distinct launch, direct recall view, planner fixes', () => {
  const s = read('app/hifz/components/RecitationStudio.tsx');
  // (1) distinct routing
  assert.match(s, /data-testid="planner-launch-planner"[\s\S]*?setOpenTab\('planner'\)/);
  assert.match(s, /data-testid="planner-launch-recall"[\s\S]*?setOpenTab\('recall'\)/);
  assert.ok(!s.includes("initialTab=\"planner\" onClose={() => setOpen(false)}"));
  assert.match(s, /'planner' \| 'recall'/);
  // recall view: title/back/pin/edition/legend/juz select/page grid/actions
  const recall = s.slice(s.indexOf("{tab === 'recall' &&"), s.indexOf("{tab === 'similar'"));
  assert.ok(recall.length > 500);
  assert.match(recall, /data-testid="recall-map"/);
  assert.match(recall, /onClick=\{\(\)=>setTab\('planner'\)\}>\{t\('common\.back'\)\}/);
  assert.match(recall, /pinToggle\(planner\.pinned,'recall'\)/);
  assert.match(recall, /starts\.length/);
  for (const k of ['planner.bandNone', 'planner.bandLearning', 'planner.bandReview', 'planner.bandWeak', 'planner.bandStrong']) {
    assert.ok(recall.includes(k), k);
  }
  assert.match(recall, /data-testid="recall-juz-select"/);
  assert.match(recall, /JUZ_PAGES\.map/);
  assert.match(recall, /data-testid="recall-page-grid"/);
  assert.match(recall, /pageAyahRange\(starts,selPage,ayahCounts\)/);
  assert.match(recall, /go\(range\.first\)/);
  assert.match(recall, /go\(drill\?\.previousLast \?\? range\.first\)/);
  assert.ok(!recall.includes('simpleView'), 'recall must work in simple view');
  assert.ok(!s.includes('Math.ceil(Number(k.split'));
  // (2) minutes
  assert.match(s, /\[1,5,10,15,30,45,60,90,120\]/);
  assert.match(s, /type="number" min=\{1\} max=\{120\}/);
  // (3) resume real + separate save
  assert.match(s, /data-testid="planner-resume"/);
  assert.match(s, /data-testid="planner-save-plan"/);
  assert.match(s, /parseSavedPlan\(JSON\.parse\(localStorage\.getItem\('ili_saved_plan'\)/);
  assert.match(s, /go\(resumeStep\.key\)/);
  // (4) stable surprise seed
  assert.match(s, /const surpriseSeedRef = useRef\(Date\.now\(\)\)/);
  assert.match(s, /surpriseTest\([^)]*surpriseSeedRef\.current/);
  assert.match(s, /surpriseExam\([^)]*surpriseSeedRef\.current/);
  // (5) hide debug literal gone
  assert.ok(!s.includes('hideMasked(m,2'));
  // (6) lists primary tap practises, copy secondary
  assert.match(s, /if\(l\.keys\[0\]\)go\(l\.keys\[0\]\)/);
  assert.match(s, /t\('search\.copy'\)/);
  // (7) sequential chain, not queue order
  assert.match(s, /sequentialAyahChain\(current,1,ayahCounts\)/);
  assert.match(s, /sequentialAyahChain\(current,5,ayahCounts\)/);
  assert.ok(!s.includes('ayahConnectionChain'));
  // (8) pinned state visible in launch row
  assert.match(s, /aria-pressed=\{pinned\.includes\('planner'\)\}/);
  assert.match(s, /aria-pressed=\{pinned\.includes\('recall'\)\}/);
  // same dialog/back handler retained
  assert.match(s, /setModalBackHandler\(ownerRef\.current, \(\) => \{ close\(\); return true; \}\)/);
});
