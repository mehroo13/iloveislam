// tests/ssm.test.mjs — Sabaq/Sabqi/Manzil guard tests (v1.12).
// Locks in: learnedAt set-once (coach + manual, never reading, never
// fabricated for pre-existing records), sync merge keeps earliest
// learnedAt, export/import round-trip, sabqi window edges, manzil
// wrap/cursor/caps, de-dup, missed-day no-debt, honest backfill,
// pause/review-day, offline completion never memorises, peek blocks
// the tick, deterministic same-day queue, settings rebuild rules.
// Run: npm test (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/ssm.ts', 'app/hifz/progress.ts');
const ssm = load('app/hifz/lib/ssm.ts');
const prog = load('app/hifz/progress.ts');
const {
  DEFAULT_SSM_SETTINGS, defaultSsmState, normaliseSsmState,
  resolveSabaq, resolveSabqi, resolveManzil, refreshSsm, completePortion,
  skipSabaq, applySsmSettings, resetManzilCursor, isCleanToday,
  suggestedManzilCycle, ssmDaysThisWeek, SABQI_DAILY_CAP, MANZIL_DAILY_CAP,
} = ssm;
const {
  markAttempt, markManualPractice, mergeAyahProgress, setAyahMemorised,
  exportProgress, importProgress, createDefaultSettings, isValidProgress,
} = prog;

// Noon UTC keeps local-date maths stable in every test timezone
// (UTC-11..UTC+12); learnedAt stamps use the same convention.
const NOW = new Date('2026-12-14T12:00:00.000Z'); // a Monday
const TODAY = '2026-12-14';
const day = (d) => `${d}T12:00:00.000Z`;

function emptyProgress() {
  return {
    version: 1,
    createdAt: day('2026-12-01'),
    dailyGoalMinutes: 10,
    streak: { count: 0, lastActiveDate: null },
    activePlan: null,
    ayahs: {},
    minutesToday: { date: TODAY, minutes: 0 },
  };
}
function rec(status, learnedAt, extra = {}) {
  return {
    status,
    correctStreak: status === 'memorised' ? 3 : 1,
    lastPractised: learnedAt ?? day('2026-11-01'),
    attempts: 3,
    ...(learnedAt ? { learnedAt } : {}),
    ...extra,
  };
}
function withAyahs(map) {
  const p = emptyProgress();
  p.ayahs = map;
  return p;
}

/* ---------------- learnedAt integrity ---------------- */

test('learnedAt is set once when an ayah first leaves new, never moves', () => {
  let p = emptyProgress();
  p = markAttempt(p, 112, 1, 'correct', new Date(day('2026-12-10')));
  assert.equal(p.ayahs['112:1'].learnedAt, day('2026-12-10'));
  p = markAttempt(p, 112, 1, 'correct', new Date(day('2026-12-12')));
  p = markAttempt(p, 112, 1, 'miss', new Date(day('2026-12-13')));
  assert.equal(p.ayahs['112:1'].learnedAt, day('2026-12-10'));
  // A peek as the very first contact also leaves 'new' (status learning).
  p = markAttempt(p, 112, 2, 'peek', new Date(day('2026-12-13')));
  assert.equal(p.ayahs['112:2'].status, 'learning');
  assert.equal(p.ayahs['112:2'].learnedAt, day('2026-12-13'));
});

test('pre-existing learning/memorised records never gain a fabricated learnedAt', () => {
  let p = withAyahs({
    '1:1': rec('memorised', null),
    '1:2': rec('learning', null),
  });
  p = markAttempt(p, 1, 1, 'correct', NOW);
  p = markAttempt(p, 1, 2, 'correct', NOW);
  assert.equal(p.ayahs['1:1'].learnedAt, undefined);
  assert.equal(p.ayahs['1:2'].learnedAt, undefined);
});

test('manual practice stamps learnedAt with the session date; reading never does', () => {
  let p = emptyProgress();
  p = markManualPractice(p, 112, 1, 2, 'memorisation', '2026-12-09');
  assert.equal(p.ayahs['112:1'].learnedAt, day('2026-12-09'));
  assert.equal(p.ayahs['112:1'].status, 'learning');
  p = markManualPractice(p, 113, 1, 2, 'reading', '2026-12-09');
  assert.equal(p.ayahs['113:1'].learnedAt, undefined);
  assert.equal(p.ayahs['113:1'].status, 'new');
  // A later manual session does not move it.
  p = markManualPractice(p, 112, 1, 2, 'revision', '2026-12-13');
  assert.equal(p.ayahs['112:1'].learnedAt, day('2026-12-09'));
});

test('manual memorised toggle stamps/preserves learnedAt, never fabricates', () => {
  let p = emptyProgress();
  p = setAyahMemorised(p, 112, 1, true, new Date(day('2026-12-10')));
  assert.equal(p.ayahs['112:1'].status, 'memorised');
  assert.equal(p.ayahs['112:1'].learnedAt, day('2026-12-10'));
  p = setAyahMemorised(p, 112, 1, false, new Date(day('2026-12-12')));
  assert.equal(p.ayahs['112:1'].status, 'learning');
  assert.equal(p.ayahs['112:1'].learnedAt, day('2026-12-10'));
  // Pre-existing memorised record: unmark/re-mark invents no date.
  let old = withAyahs({ '1:1': rec('memorised', null) });
  old = setAyahMemorised(old, 1, 1, false, NOW);
  old = setAyahMemorised(old, 1, 1, true, NOW);
  assert.equal(old.ayahs['1:1'].learnedAt, undefined);
});

test('sync merge keeps the earliest learnedAt, newer record otherwise wins', () => {
  const local = rec('learning', day('2026-12-01'), { lastPractised: day('2026-12-02'), correctStreak: 1 });
  const cloud = rec('memorised', day('2026-12-05'), { lastPractised: day('2026-12-13'), correctStreak: 3 });
  const merged = mergeAyahProgress(local, cloud);
  assert.equal(merged.status, 'memorised'); // newer record wins
  assert.equal(merged.learnedAt, day('2026-12-01')); // earliest learnedAt kept
  // One side predates the field: the known date survives either way.
  const old = rec('memorised', null, { lastPractised: day('2026-12-13') });
  assert.equal(mergeAyahProgress(old, local).learnedAt, day('2026-12-01'));
  assert.equal(mergeAyahProgress(local, old).learnedAt, day('2026-12-01'));
  // Neither side has one: none is invented.
  assert.equal(mergeAyahProgress(old, rec('learning', null)).learnedAt, undefined);
  // sync.ts actually uses the helper (grep guard).
  const syncSrc = readFileSync(join(repoRoot, 'app/hifz/lib/sync.ts'), 'utf8');
  assert.match(syncSrc, /mergeAyahProgress\(ayahs\[key\], c\)/);
});

test('export/import round-trips learnedAt; old saves without it load fine', () => {
  const p = withAyahs({
    '112:1': rec('memorised', day('2026-12-01')),
    '112:2': rec('memorised', null), // pre-existing record
  });
  assert.equal(isValidProgress(p), true);
  const json = exportProgress(p, [], createDefaultSettings());
  const back = importProgress(json);
  assert.equal(back.ok, true);
  assert.equal(back.progress.ayahs['112:1'].learnedAt, day('2026-12-01'));
  assert.equal(back.progress.ayahs['112:2'].learnedAt, undefined);
});

/* ---------------- sabaq ---------------- */

test('fresh user: sabaq is Al-Fatihah 1-5, sabqi and manzil honestly empty', () => {
  const { queue } = refreshSsm(emptyProgress(), defaultSsmState(), NOW);
  assert.deepEqual(queue.portions.sabaq.keys, ['1:1', '1:2', '1:3', '1:4', '1:5']);
  assert.equal(queue.portions.sabqi.state, 'empty');
  assert.equal(queue.portions.manzil.state, 'empty');
  assert.equal(queue.activePortions, 1);
});

test('unfinished frontier lesson stays in sabaq (and leaves sabqi via de-dup)', () => {
  const p = withAyahs({
    '1:1': rec('memorised', day('2026-12-01')), '1:2': rec('memorised', day('2026-12-01')),
    '1:3': rec('memorised', day('2026-12-01')), '1:4': rec('memorised', day('2026-12-01')),
    '1:5': rec('memorised', day('2026-12-01')), '1:6': rec('memorised', day('2026-12-01')),
    '1:7': rec('memorised', day('2026-12-01')),
    // Yesterday's unfinished lesson in the next surah.
    '2:1': rec('learning', day('2026-12-13')), '2:2': rec('learning', day('2026-12-13')),
    '2:3': rec('learning', day('2026-12-13')),
  });
  // Anchor = most recently practised surah (2); frontier starts at 2:1.
  for (const k of Object.keys(p.ayahs)) {
    if (k.startsWith('1:')) p.ayahs[k].lastPractised = day('2026-12-01');
  }
  const { queue } = refreshSsm(p, defaultSsmState(), NOW);
  assert.deepEqual(queue.portions.sabaq.keys, ['2:1', '2:2', '2:3', '2:4', '2:5']);
  assert.deepEqual(queue.portions.sabqi.keys, []); // de-duped into sabaq
  // 1:1-7 learned 13 days ago = manzil (min 5/day slice of the 7).
  assert.deepEqual(queue.portions.manzil.keys, ['1:1', '1:2', '1:3', '1:4', '1:5']);
});

test('pause new lessons empties sabaq only; plan chunk wins; plan review day has no sabaq', () => {
  const paused = { ...defaultSsmState(), settings: { ...DEFAULT_SSM_SETTINGS, pauseNewLessons: true } };
  const { queue } = refreshSsm(emptyProgress(), paused, NOW);
  assert.equal(queue.portions.sabaq.state, 'paused');
  assert.deepEqual(queue.portions.sabaq.keys, []);

  // Al-Fatihah 7-day plan started today: day 1 chunk.
  const p = emptyProgress();
  p.activePlan = { surahSlug: 'al-fatihah', planDays: 7, startedAt: day(TODAY), currentDay: 1 };
  const planned = refreshSsm(p, defaultSsmState(), NOW).queue;
  assert.ok(planned.portions.sabaq.keys.length > 0);
  assert.ok(planned.portions.sabaq.keys.every((k) => k.startsWith('1:')));

  // Same plan on day 7 = review day.
  const p2 = emptyProgress();
  p2.activePlan = { surahSlug: 'al-fatihah', planDays: 7, startedAt: day('2026-12-08'), currentDay: 1 };
  const review = refreshSsm(p2, defaultSsmState(), NOW).queue;
  assert.equal(review.portions.sabaq.state, 'review-day');
  assert.deepEqual(review.portions.sabaq.keys, []);
});

test('page / half-page sabaq sizes use the injected page end', () => {
  const opts = { pageEndForKey: () => '1:7' };
  const page = resolveSabaq(emptyProgress(), { ...DEFAULT_SSM_SETTINGS, sabaqSize: 'page' }, NOW, opts);
  assert.deepEqual(page.keys, ['1:1', '1:2', '1:3', '1:4', '1:5', '1:6', '1:7']);
  const half = resolveSabaq(emptyProgress(), { ...DEFAULT_SSM_SETTINGS, sabaqSize: 'half-page' }, NOW, opts);
  assert.deepEqual(half.keys, ['1:1', '1:2', '1:3', '1:4']);
});

/* ---------------- sabqi window edges ---------------- */

test('sabqi window edges: learned today excluded, exactly 7d in, 8d is manzil', () => {
  const p = withAyahs({
    '112:1': rec('learning', day(TODAY)), // today -> sabaq territory, not sabqi
    '112:2': rec('learning', day('2026-12-13')), // 1 day
    '112:3': rec('memorised', day('2026-12-07')), // exactly 7 days
    '112:4': rec('memorised', day('2026-12-06')), // 8 days -> manzil
    '113:1': rec('learning', null), // no learnedAt -> never sabqi
  });
  const sabqi = resolveSabqi(p, DEFAULT_SSM_SETTINGS, TODAY, new Set());
  assert.deepEqual(sabqi.keys, ['112:3', '112:2']); // oldest lesson first
  const manzil = resolveManzil(p, DEFAULT_SSM_SETTINGS, TODAY, new Set(), null);
  assert.deepEqual(manzil.keys, ['112:4']);
});

test('sabqi cap keeps the oldest lessons and reports overflow', () => {
  const ayahs = {};
  // 70 ayahs learned 2 days ago across surahs 2 (286 ayahs).
  for (let a = 1; a <= 70; a++) ayahs[`2:${a}`] = rec('learning', day('2026-12-12'));
  const sabqi = resolveSabqi(withAyahs(ayahs), DEFAULT_SSM_SETTINGS, TODAY, new Set());
  assert.equal(sabqi.keys.length, SABQI_DAILY_CAP);
  assert.equal(sabqi.overflow, 10);
});

/* ---------------- manzil rotation ---------------- */

function manzilCorpus(n, learnedAt = null) {
  const ayahs = {};
  for (let a = 1; a <= n; a++) ayahs[`2:${a}`] = rec('memorised', learnedAt);
  return withAyahs(ayahs);
}

test('manzil sizing: ceil(corpus/cycle), min 5, soft cap 100, honest estimate', () => {
  const small = resolveManzil(manzilCorpus(3), DEFAULT_SSM_SETTINGS, TODAY, new Set(), null);
  assert.equal(small.keys.length, 3);
  const week = resolveManzil(manzilCorpus(70), DEFAULT_SSM_SETTINGS, TODAY, new Set(), null);
  assert.equal(week.dailySize, 10);
  assert.equal(week.cycleEstimateDays, 7);
  const huge = resolveManzil(manzilCorpus(286), DEFAULT_SSM_SETTINGS, TODAY, new Set(), null);
  assert.equal(huge.dailySize, Math.ceil(286 / 7)); // 41, under cap
  const capped = resolveManzil(
    manzilCorpus(286),
    { ...DEFAULT_SSM_SETTINGS, manzilCycleDays: 7 },
    TODAY, new Set(), null,
  );
  assert.ok(capped.dailySize <= MANZIL_DAILY_CAP);
  assert.equal(suggestedManzilCycle(700), 7);
  assert.equal(suggestedManzilCycle(701), 14);
  assert.equal(suggestedManzilCycle(1400), 14);
  assert.equal(suggestedManzilCycle(1401), 30);
});

test('manzil cursor wraps at the corpus end and survives corpus growth', () => {
  const p = manzilCorpus(14); // 2/day on a 7-day cycle -> min 5/day
  const first = resolveManzil(p, DEFAULT_SSM_SETTINGS, TODAY, new Set(), '2:13');
  assert.deepEqual(first.keys, ['2:13', '2:14', '2:1', '2:2', '2:3']); // wrapped
  assert.equal(first.nextCursor, '2:4');
  // Cursor ayah demoted out of the corpus: resume after it.
  p.ayahs['2:4'].status = 'learning';
  const resumed = resolveManzil(p, DEFAULT_SSM_SETTINGS, TODAY, new Set(), '2:4');
  assert.equal(resumed.keys[0], '2:5');
  // New ayahs aging into manzil join in Quran order without breaking the cursor.
  p.ayahs['2:4'] = rec('memorised', day('2026-12-01')); // 13 days old
  const grown = resolveManzil(p, DEFAULT_SSM_SETTINGS, TODAY, new Set(), '2:5');
  assert.equal(grown.keys[0], '2:5');
  assert.equal(grown.eligible, 14);
});

test('peeked/mistake ayahs sort first inside manzil, never teleport in', () => {
  const p = manzilCorpus(14);
  p.ayahs['2:3'].lastPeekAt = day('2026-12-13');
  p.ayahs['2:10'].lastPeekAt = day('2026-12-13'); // outside today's slice
  const m = resolveManzil(p, DEFAULT_SSM_SETTINGS, TODAY, new Set(), null, {
    mistakeKeys: ['2:2'],
  });
  assert.deepEqual(m.keys.slice(0, 2).sort(), ['2:2', '2:3']);
  assert.ok(!m.keys.includes('2:10'));
});

test('honest backfill: old memorised without learnedAt is manzil, sabqi starts empty', () => {
  const p = manzilCorpus(20);
  const { queue } = refreshSsm(p, defaultSsmState(), NOW);
  assert.equal(queue.backfillMemorised, 20);
  assert.deepEqual(queue.portions.sabqi.keys, []);
  assert.ok(queue.portions.manzil.keys.length > 0);
});

/* ---------------- completion semantics ---------------- */

test('clean-today derivation: peek or miss after a clean take un-ticks', () => {
  const clean = rec('learning', day('2026-12-13'), { lastPractised: day(TODAY), correctStreak: 1, lastPeekAt: null });
  assert.equal(isCleanToday(clean, TODAY), true);
  assert.equal(isCleanToday({ ...clean, correctStreak: 0 }, TODAY), false); // miss
  assert.equal(isCleanToday({ ...clean, lastPeekAt: day(TODAY) }, TODAY), false); // peek
  assert.equal(isCleanToday({ ...clean, lastPractised: day('2026-12-13') }, TODAY), false);
});

test('portion completes on all-clean, credits goals once, advances manzil cursor once', () => {
  let p = manzilCorpus(14);
  let state = defaultSsmState();
  let r = refreshSsm(p, state, NOW);
  state = r.state;
  const manzilKeys = r.queue.portions.manzil.keys;
  assert.equal(manzilKeys.length, 5);
  // Recite them all clean today (as the coach would record).
  for (const k of manzilKeys) {
    const [s, a] = k.split(':').map(Number);
    p = markAttempt(p, s, a, 'correct', NOW);
  }
  r = refreshSsm(p, state, NOW);
  p = r.progress; state = r.state;
  assert.equal(r.queue.portions.manzil.state, 'done');
  assert.equal(state.manzilCursor, '2:6');
  assert.equal(p.typeGoals.revision.done, Math.min(p.typeGoals.revision.target, 5));
  const credited = p.typeGoals.revision.done;
  // Refreshing again changes nothing (no double credit, no cursor drift).
  const again = refreshSsm(p, state, NOW);
  assert.equal(again.changed, false);
  assert.equal(again.state.manzilCursor, '2:6');
  assert.equal(again.progress.typeGoals.revision.done, credited);
});

test('offline tap completes the portion, credits goals/streak, never memorises', () => {
  let p = emptyProgress();
  let r = refreshSsm(p, defaultSsmState(), NOW);
  const done = completePortion(p, r.state, 'sabaq', NOW, 'offline');
  p = done.progress;
  assert.equal(done.changed, true);
  // No per-ayah record was created or moved.
  assert.deepEqual(p.ayahs, {});
  // Hand-logged for the streak ayah rule + memorisation goal credited.
  assert.equal(p.handLoggedAyahs[TODAY], 5);
  assert.ok(p.typeGoals.memorisation.done > 0);
  assert.equal(p.streak.lastActiveDate, TODAY); // 5 ayahs = daily goal
  const q = refreshSsm(p, done.state, NOW).queue;
  assert.equal(q.portions.sabaq.state, 'done');
  assert.equal(q.portions.sabaq.offline, true);
});

test('skip sabaq: no credit, portion shows skipped, tomorrow it returns', () => {
  const p = emptyProgress();
  const r = refreshSsm(p, defaultSsmState(), NOW);
  const skipped = skipSabaq(p, r.state, NOW);
  const q = refreshSsm(p, skipped.state, NOW).queue;
  assert.equal(q.portions.sabaq.state, 'skipped');
  assert.equal(skipped.progress.typeGoals, undefined);
  const tomorrow = refreshSsm(p, skipped.state, new Date(day('2026-12-15'))).queue;
  assert.deepEqual(tomorrow.portions.sabaq.keys, ['1:1', '1:2', '1:3', '1:4', '1:5']);
  assert.equal(tomorrow.portions.sabaq.state, 'not-started');
});

test('deterministic same-day queue: completing sabaq ayahs does not shift the snapshot', () => {
  let p = emptyProgress();
  let r = refreshSsm(p, defaultSsmState(), NOW);
  const before = r.queue.portions.sabaq.keys;
  for (const k of before.slice(0, 2)) {
    const [s, a] = k.split(':').map(Number);
    p = markAttempt(p, s, a, 'correct', NOW);
  }
  r = refreshSsm(p, r.state, NOW);
  assert.deepEqual(r.queue.portions.sabaq.keys, before);
  assert.equal(r.queue.portions.sabaq.state, 'in-progress');
  assert.equal(r.queue.portions.sabaq.cleanKeys.length, 2);
});

test('missed days create no debt: manzil cursor holds, sabqi window slides', () => {
  const p = manzilCorpus(70);
  let r = refreshSsm(p, defaultSsmState(), NOW);
  const mondayKeys = r.queue.portions.manzil.keys;
  // Three days away, nothing done: same manzil portion, no backlog wall.
  const thursday = refreshSsm(p, r.state, new Date(day('2026-12-17')));
  assert.deepEqual(thursday.queue.portions.manzil.keys, mondayKeys);
  // A lesson learned 2026-12-10 is sabqi on the 14th, manzil by the 18th.
  const p2 = withAyahs({ '112:1': rec('memorised', day('2026-12-10')) });
  assert.deepEqual(resolveSabqi(p2, DEFAULT_SSM_SETTINGS, TODAY, new Set()).keys, ['112:1']);
  assert.deepEqual(resolveSabqi(p2, DEFAULT_SSM_SETTINGS, '2026-12-18', new Set()).keys, []);
  assert.deepEqual(
    resolveManzil(p2, DEFAULT_SSM_SETTINGS, '2026-12-18', new Set(), null).keys,
    ['112:1'],
  );
});

test('settings change rebuilds untouched portions, keeps touched ones', () => {
  let p = emptyProgress();
  let r = refreshSsm(p, defaultSsmState(), NOW);
  assert.equal(r.queue.portions.sabaq.keys.length, 5);
  const applied = applySsmSettings(
    p, r.state, { ...DEFAULT_SSM_SETTINGS, sabaqSize: 3 }, NOW,
  );
  assert.deepEqual(applied.queue.portions.sabaq.keys, ['1:1', '1:2', '1:3']);
  // Touch it (one clean), then change size: snapshot is kept.
  p = markAttempt(p, 1, 1, 'correct', NOW);
  const kept = applySsmSettings(
    p, applied.state, { ...DEFAULT_SSM_SETTINGS, sabaqSize: 10 }, NOW,
  );
  assert.deepEqual(kept.queue.portions.sabaq.keys, ['1:1', '1:2', '1:3']);
});

test('reset manzil cursor returns rotation to the corpus start', () => {
  const p = manzilCorpus(70);
  const state = { ...defaultSsmState(), manzilCursor: '2:50' };
  const r = refreshSsm(p, state, NOW);
  assert.equal(r.queue.portions.manzil.keys[0], '2:50');
  const reset = resetManzilCursor(p, r.state, NOW);
  assert.equal(reset.queue.portions.manzil.keys[0], '2:1');
  assert.equal(reset.state.manzilCursor, null);
});

test('de-dup across portions: no ayah appears twice in the day', () => {
  const p = withAyahs({
    '1:1': rec('memorised', day('2026-11-20')), '1:2': rec('memorised', day('2026-11-20')),
    '1:3': rec('learning', day('2026-12-13')), '1:4': rec('learning', day('2026-12-13')),
    '112:1': rec('memorised', day('2026-12-12')),
  });
  const { queue } = refreshSsm(p, defaultSsmState(), NOW);
  const all = ['sabaq', 'sabqi', 'manzil'].flatMap((k) => queue.portions[k].keys);
  assert.equal(new Set(all).size, all.length);
});

test('corrupt stored state normalises to defaults; log prunes to 90 days', () => {
  assert.deepEqual(normaliseSsmState(null), defaultSsmState());
  assert.deepEqual(normaliseSsmState('junk'), defaultSsmState());
  const messy = normaliseSsmState({
    settings: { sabaqSize: 99, sabqiDays: 7, manzilCycleDays: 'x', pauseNewLessons: 'yes' },
    manzilCursor: '999:1',
    log: { '2026-12-14': { portions: { sabaq: { keys: ['1:1', 'bad', '1:1'] } } }, junk: {} },
  });
  assert.equal(messy.settings.sabaqSize, 5);
  assert.equal(messy.settings.pauseNewLessons, false);
  assert.equal(messy.manzilCursor, null);
  assert.deepEqual(messy.log[TODAY].portions.sabaq.keys, ['1:1']);
  assert.equal(messy.log.junk, undefined);

  const state = defaultSsmState();
  state.log['2026-01-01'] = {
    date: '2026-01-01',
    portions: { sabaq: { keys: [] }, sabqi: { keys: [] }, manzil: { keys: [] } },
  };
  const r = refreshSsm(emptyProgress(), state, NOW);
  assert.equal(r.state.log['2026-01-01'], undefined);
});

test('ssm days this week counts completed days Mon-Sun', () => {
  const state = defaultSsmState();
  const mk = (date, done) => ({
    date,
    portions: {
      sabaq: done ? { keys: ['1:1'], doneAt: day(date) } : { keys: ['1:1'] },
      sabqi: { keys: [] },
      manzil: { keys: [] },
    },
  });
  state.log['2026-12-13'] = mk('2026-12-13', true); // Sunday, last week
  state.log[TODAY] = mk(TODAY, true); // Monday
  assert.equal(ssmDaysThisWeek(state, NOW), 1);
});
