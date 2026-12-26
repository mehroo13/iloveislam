// v1.35 — revision counter truthfulness + empty states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const c = compileTs('app/hifz/lib/fsrs.ts');
const F = c.load('app/hifz/lib/fsrs.ts');
test.after(() => c.cleanup());
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const DAY = 86400000;
const T0 = Date.UTC(2026, 11, 18, 9, 0, 0);

test('counters: reps is total reviews, lapses separate, legacy streak', () => {
  let book = F.emptyFsrsBook();
  book = F.applyReview(book, '2:255', 1, T0).book; // Again
  book = F.applyReview(book, '2:255', 3, T0 + DAY).book; // Good
  book = F.applyReview(book, '2:255', 1, T0 + 10 * DAY).book; // lapse
  const counters = F.cardCounters(book.cards['2:255']);
  assert.equal(counters.reviewed, 3, 'all ratings count as reviewed');
  assert.equal(counters.lapses, 1);
  assert.deepEqual(
    F.legacyCounters({ streak: 2, attempts: 5, repairs: 1, assists: 3 }),
    { cleanStreak: 2, reviewed: 5, repairs: 1, assists: 3 },
  );
  assert.deepEqual(F.legacyCounters({}), { cleanStreak: 0, reviewed: 0, repairs: 0, assists: 0 });
});

test('empty states: none tracked / all reported / none due + next date', () => {
  assert.equal(F.revisionSummary({ tracked: 0, visible: 0, due: 0, now: T0 }).emptyKind, 'none-tracked');
  assert.equal(F.revisionSummary({ tracked: 3, visible: 0, due: 0, now: T0 }).emptyKind, 'all-reported');
  const noneDue = F.revisionSummary({
    tracked: 2, visible: 2, due: 0, visibleDueTimes: [T0 + 5 * DAY, T0 + 2 * DAY], now: T0,
  });
  assert.equal(noneDue.emptyKind, 'none-due');
  assert.equal(noneDue.nextDue, T0 + 2 * DAY, 'earliest future due');
  assert.equal(F.revisionSummary({ tracked: 2, visible: 2, due: 1, now: T0 }).emptyKind, 'has-due');
  // FSRS summary respects whole-ayah report exclusion.
  let book = F.emptyFsrsBook();
  book = F.applyReview(book, '1:1', 4, T0).book;
  const s = F.fsrsRevisionSummary(book, T0, new Set(['1:1']));
  assert.deepEqual([s.tracked, s.visible, s.due, s.emptyKind], [1, 0, 0, 'all-reported']);
});

test('studio: no Correct xN, pluralised counters, header, showing', () => {
  const studio = read('app/hifz/components/RecitationStudio.tsx');
  assert.doesNotMatch(studio, /common\.correct.*reps/);
  assert.doesNotMatch(studio, /common\.correct.*streak/);
  for (const base of ['learn.reviewedCount', 'learn.lapsesCount', 'learn.cleanStreak', 'learn.repairsCount', 'learn.assistsCount']) {
    assert.match(studio, new RegExp(`tPlural\\('${base.replace('.', '\\.')}'`), base);
  }
  assert.match(studio, /t\('learn\.revisionHeader'\)/);
  assert.match(studio, /formatNumber\(summary\.due, locale\)/);
  assert.match(studio, /formatNumber\(summary\.tracked, locale\)/);
  assert.match(studio, /t\('learn\.showingOf'\)/);
  assert.match(studio, /V150\.rank\(allItems,\s*now\).*\.slice\(0,\s*20\)/);
  for (const k of ['learn.emptyNoneTracked', 'learn.emptyAllReported', 'learn.emptyNoneDue']) {
    assert.match(studio, new RegExp(`t\\('${k.replace('.', '\\.')}'\\)`), k);
  }
  assert.match(studio, /formatDate\(summary\.nextDue/);
});

test('plural keys exist x13 with ar/ru few/many forms', () => {
  const i18n = readI18nSource();
  for (const base of ['learn.reviewedCount', 'learn.lapsesCount', 'learn.cleanStreak']) {
    for (const suffix of ['one', 'other', 'few', 'many']) {
      assert.equal(
        (i18n.match(new RegExp(`'${base.replace('.', '\\.')}\\.${suffix}':`, 'g')) ?? []).length,
        13, `${base}.${suffix}`,
      );
    }
  }
});
