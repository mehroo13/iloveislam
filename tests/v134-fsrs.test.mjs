// v1.34 — private learning profile + FSRS scheduling (mic frozen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const c = compileTs('app/hifz/lib/fsrs.ts');
const F = c.load('app/hifz/lib/fsrs.ts');
const DAY = 86400000;
const T0 = Date.UTC(2026, 11, 18, 9, 0, 0);
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('pinned FSRS-5 params, retention curve R(S)=0.9, interval solver', () => {
  assert.equal(F.FSRS_PARAMS.length, 19);
  assert.equal(F.FSRS_PARAMS[0], 0.40255);
  assert.ok(Math.abs(F.retrievability(10, 10) - 0.9) < 1e-9);
  assert.ok(Math.abs(F.intervalDaysFor(10) - 10) < 1e-9);
  assert.equal(F.FSRS_STORAGE_KEY, 'ili_fsrs_v1');
  assert.equal(F.LEARNING_PROFILE_KEY, 'ili_learning_profile_v1');
});

test('rating transitions: new card Again/Hard/Good/Easy ordering', () => {
  const card = F.newCard('2:255', T0);
  const p = F.previewReviews(card, T0);
  assert.ok(p[1].due < p[2].due && p[2].due < p[3].due && p[3].due < p[4].due);
  assert.equal(p[1].scheduledDays, 10 / 1440); // Again re-queues in 10m
  assert.equal(p[2].scheduledDays, 1);
  assert.equal(p[3].scheduledDays, 3);
  assert.equal(p[4].scheduledDays, 16);
  assert.ok(p[1].difficulty > p[4].difficulty);
  const good = F.reviewCard(card, 3, T0);
  assert.equal(good.state, 'review');
  assert.equal(good.reps, 1);
  assert.equal(good.lapses, 0);
});

test('rating transitions: mature card recall grows, lapse shrinks + counts', () => {
  let card = F.reviewCard(F.newCard('36:1', T0), 3, T0);
  const s0 = card.stability;
  card = F.reviewCard(card, 3, T0 + 3 * DAY); // on time
  assert.ok(card.stability > s0, 'Good recall grows stability');
  assert.ok(card.scheduledDays > 3);
  const hard = F.reviewCard(card, 2, card.due);
  const easy = F.reviewCard(card, 4, card.due);
  assert.ok(hard.scheduledDays < easy.scheduledDays);
  const lapsed = F.reviewCard(card, 1, card.due + 30 * DAY); // long overdue, forgotten
  assert.equal(lapsed.state, 'relearning');
  assert.equal(lapsed.lapses, card.lapses + 1);
  assert.ok(lapsed.stability < card.stability);
  assert.equal(lapsed.due, card.due + 30 * DAY + 10 * 60000);
  // Same-day repeat: short-term stability, Good never shrinks it.
  const sameDay = F.reviewCard(card, 3, card.lastReview + 3600000);
  assert.ok(sameDay.stability >= card.stability);
});

test('due ordering: overdue first, then due, lapses, difficulty', () => {
  let book = F.emptyFsrsBook();
  book = F.applyReview(book, '1:1', 3, T0).book; // due T0+3d
  book = F.applyReview(book, '1:2', 2, T0).book; // due T0+1d
  book = F.applyReview(book, '1:3', 1, T0).book; // due T0+10m
  book = F.applyReview(book, '1:4', 4, T0).book; // due T0+16d
  const q = F.dueQueue(book, T0 + 2 * DAY);
  assert.deepEqual(q.map((x) => x.key), ['1:3', '1:2', '1:1', '1:4']);
  assert.equal(F.dueCount(book, T0 + 2 * DAY), 2);
  const disputed = F.dueQueue(book, T0 + 2 * DAY, { disputedKeys: new Set(['1:3']) });
  assert.equal(disputed[0].key, '1:2');
});

test('undo restores exact prior card and removes a new card', () => {
  let book = F.applyReview(F.emptyFsrsBook(), '2:1', 3, T0).book;
  const before = structuredClone(book.cards['2:1']);
  book = F.applyReview(book, '2:1', 1, T0 + 3 * DAY).book;
  assert.notDeepEqual(book.cards['2:1'], before);
  book = F.undoLastReview(book);
  assert.deepEqual(book.cards['2:1'], before);
  assert.equal(book.lastUndo, null);
  const fresh = F.applyReview(F.emptyFsrsBook(), '2:2', 4, T0).book;
  assert.deepEqual(F.undoLastReview(fresh).cards, {});
});

const weakBook = () => ({
  '2:255': { streak: 3, attempts: 5, repairs: 1, assists: 2, failed: false, due: T0 + 7 * DAY, at: T0, errors: { 4: { count: 2, type: 'wrong', at: T0 } } },
  '36:1': { streak: 0, attempts: 2, repairs: 0, assists: 0, failed: true, due: T0, at: T0, errors: { 1: { count: 1, type: 'missed', at: T0 } } },
  'bad-key': { streak: 1, attempts: 1, failed: false, due: T0, at: T0, errors: {} },
});

test('migration from weak book: seeded, idempotent twice, never overwrites', () => {
  const once = F.migrateWeakBook(F.emptyFsrsBook(), weakBook(), T0);
  assert.equal(Object.keys(once.cards).length, 2); // invalid key skipped
  assert.equal(once.cards['2:255'].stability, 7); // streak 3 -> legacy 7d
  assert.equal(once.cards['2:255'].due, T0 + 7 * DAY); // due preserved
  assert.equal(once.cards['2:255'].reps, 5);
  assert.equal(once.cards['36:1'].state, 'relearning');
  assert.equal(once.cards['36:1'].lapses, 1);
  // Run twice (even with a later clock): byte-identical.
  const twice = F.migrateWeakBook(once, weakBook(), T0 + 90 * DAY);
  assert.deepEqual(twice, once);
  // Manual FSRS progress survives a later migration with new weak data.
  const rated = F.applyReview(once, '2:255', 4, T0 + 7 * DAY).book;
  const grown = { ...weakBook(), '18:5': { streak: 1, attempts: 1, failed: false, due: T0 + DAY, at: T0, errors: {} } };
  const remigrated = F.migrateWeakBook(rated, grown, T0 + 8 * DAY);
  assert.deepEqual(remigrated.cards['2:255'], rated.cards['2:255']);
  assert.ok(remigrated.cards['18:5'], 'new weak entries still migrate');
});

test('assists never raise migrated difficulty (never penalised)', () => {
  const base = { streak: 0, attempts: 3, failed: false, due: T0, at: T0, errors: {} };
  const a = F.migrateWeakBook(F.emptyFsrsBook(), { '1:1': { ...base, assists: 0 } }, T0);
  const b = F.migrateWeakBook(F.emptyFsrsBook(), { '1:1': { ...base, assists: 9 } }, T0);
  assert.equal(a.cards['1:1'].difficulty, b.cards['1:1'].difficulty);
});

test('assisted/disputed reviews are no-ops in FSRS and legacy', () => {
  const book = F.applyReview(F.emptyFsrsBook(), '2:255', 3, T0).book;
  for (const opts of [{ assisted: true }, { disputed: true }]) {
    const res = F.applyReview(book, '2:255', 1, T0 + 3 * DAY, opts);
    assert.equal(res.applied, false);
    assert.deepEqual(res.book, book); // not counted, not penalised
  }
  const weak = { '2:255': { streak: 2, attempts: 3, repairs: 0, assists: 0, errors: {}, failed: false, due: T0, at: T0 } };
  for (const opts of [{ assisted: true }, { disputed: true }]) {
    const res = F.applyLegacyRating(weak, '2:255', 1, T0, opts);
    assert.equal(res.applied, false);
    assert.deepEqual(res.book, weak);
  }
});

test('legacy fallback intervals and reversible scheduler choice', () => {
  const weak = { '1:1': { streak: 2, attempts: 3, repairs: 0, assists: 0, errors: {}, failed: false, due: T0, at: T0 } };
  assert.equal(F.applyLegacyRating(weak, '1:1', 1, T0).entry.due, T0); // Again due now
  assert.equal(F.applyLegacyRating(weak, '1:1', 1, T0).entry.streak, 0);
  assert.equal(F.applyLegacyRating(weak, '1:1', 2, T0).entry.due, T0 + DAY); // Hard +1d, streak held
  assert.equal(F.applyLegacyRating(weak, '1:1', 2, T0).entry.streak, 2);
  assert.equal(F.applyLegacyRating(weak, '1:1', 3, T0).entry.due, T0 + 7 * DAY); // streak 3 -> 7d
  assert.equal(F.applyLegacyRating(weak, '1:1', 4, T0).entry.due, T0 + 14 * DAY); // streak 4 -> 14d
  // Personalisation off always means legacy; FSRS book untouched either way.
  assert.equal(F.effectiveScheduler(F.resolveLearningPrefs(null)), 'fsrs');
  assert.equal(F.effectiveScheduler(F.resolveLearningPrefs({ personalisation: false })), 'legacy');
  assert.equal(F.effectiveScheduler(F.resolveLearningPrefs({ scheduler: 'legacy' })), 'legacy');
  assert.equal(F.resolveLearningPrefs({ scheduler: 'junk', reminderTime: '99:99' }).scheduler, 'fsrs');
  assert.equal(F.resolveLearningPrefs({ reminderTime: '99:99' }).reminderTime, '19:00');
});

test('quiet hours wrap midnight; reminder gating', () => {
  const prefs = F.resolveLearningPrefs({ reminders: true, reminderTime: '19:00', quietStart: '22:00', quietEnd: '07:00' });
  const at = (h, m = 0) => new Date(2026, 11, 18, h, m);
  assert.equal(F.isQuietTime(prefs, at(23)), true);
  assert.equal(F.isQuietTime(prefs, at(3)), true);
  assert.equal(F.isQuietTime(prefs, at(12)), false);
  assert.equal(F.shouldRemindRevision(prefs, 3, at(19, 30), false), true);
  assert.equal(F.shouldRemindRevision(prefs, 3, at(18), false), false); // before time
  assert.equal(F.shouldRemindRevision(prefs, 3, at(23), false), false); // quiet
  assert.equal(F.shouldRemindRevision(prefs, 0, at(19, 30), false), false); // nothing due
  assert.equal(F.shouldRemindRevision(prefs, 3, at(19, 30), true), false); // fired today
  assert.equal(F.shouldRemindRevision(F.resolveLearningPrefs(null), 3, at(19, 30), false), false); // opt-in
});

test('storage parse sanitises junk; profile summary', () => {
  const book = F.parseFsrsBook({ cards: { '1:1': { stability: 5, difficulty: 6, due: T0, reps: 2 }, junk: { stability: 1, due: T0 }, '1:2': { stability: 'x', due: T0 } } });
  assert.deepEqual(Object.keys(book.cards), ['1:1']);
  assert.deepEqual(F.parseFsrsBook(null).cards, {});
  const s = F.profileSummary(F.migrateWeakBook(F.emptyFsrsBook(), weakBook(), T0), T0);
  assert.equal(s.cards, 2);
  assert.equal(s.due, 1);
});

test('surfaces: settings section, dashboard entry, rating UI, backup keys', () => {
  const readerSettings = read('app/hifz/components/ReaderSettings.tsx');
  assert.match(readerSettings, /titleKey: 'learn\.title'/);
  assert.match(readerSettings, /screen: 'aiPersonalisation'/);
  assert.match(readerSettings, /<AiPersonalisationScreen onBack=\{backFromCurrent\} \/>/);
  const screens = read('app/hifz/components/SettingsScreens.tsx');
  for (const id of ['settings-ai-personalisation', 'settings-personalisation-toggle',
    'settings-scheduler-fsrs', 'settings-scheduler-legacy',
    'settings-revision-reminders', 'settings-quiet-start', 'settings-quiet-end']) {
    assert.ok(screens.includes(id), id);
  }
  const studio = read('app/hifz/components/RecitationStudio.tsx');
  assert.match(studio, /data-testid="dashboard-revision-open"/);
  assert.match(studio, /data-testid="revision-review"/);
  assert.match(studio, /data-testid=\{`revision-rate-\$\{rating\}`\}/);
  assert.match(studio, /data-testid="revision-undo"/);
  assert.match(studio, /initialTab="revision"/);
  const dash = read('app/hifz/components/ReaderDashboard.tsx');
  // 2026-12-25 Features v2: planner/recall moved to the Features
  // directory; dashboard keeps the one recommended-revision launch.
  assert.ok(!dash.includes('<PlannerLaunch'), 'planner launch moved to Features');
  assert.match(dash, /<RevisionLaunch \/>/);
  const progress = read('app/hifz/progress.ts');
  assert.match(progress, /'ili_fsrs_v1', 'ili_learning_profile_v1'/);
  const pwa = read('app/components/PWAProvider.tsx');
  assert.match(pwa, /shouldRemindRevision\(prefs, due, now, fired\.revision === today\)/);
});

test('all learn strings in 13 languages; mic paths untouched by fsrs', () => {
  const i18n = readI18nSource();
  for (const k of ['learn.title', 'learn.personalisation', 'learn.schedulerFsrs',
    'learn.schedulerLegacy', 'learn.reminders', 'learn.quietHours',
    'learn.continueRevision', 'learn.rateAgain', 'learn.rateEasy', 'learn.undo',
    'learn.assistedNote', 'pwa.reminderRevisionBody']) {
    assert.equal((i18n.match(new RegExp(`'${k.replace('.', '\\.')}':`, 'g')) ?? []).length, 13, k);
  }
  const fsrs = read('app/hifz/lib/fsrs.ts');
  assert.doesNotMatch(fsrs, /from '[^']*(tilawa|recitation-studio)'|getUserMedia|rememberTake\(/);
});
