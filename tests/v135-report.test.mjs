// v1.35 — report recognition issue: word|ayah scope, append-only
// history (restore = confirm event), word dispute keeps ayah in
// revision, ayah dispute excludes the queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const c = compileTs('app/hifz/lib/ai-feedback.ts', 'app/hifz/lib/fsrs.ts');
const A = c.load('app/hifz/lib/ai-feedback.ts');
const F = c.load('app/hifz/lib/fsrs.ts');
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

test('word dispute excludes only the word; ayah stays in revision', () => {
  const storage = memStorage();
  A.recordDisputeLocally(
    { createdAt: 1000, source: 'studio', verseKey: '2:255', scope: 'word', wordKey: '2:255:3', wordText: 'ٱلْحَىُّ' },
    storage,
  );
  assert.equal(A.readDisputedAyahKeys(storage).size, 0, 'ayah not hidden');
  assert.deepEqual([...A.readDisputedWordKeys(storage)], ['2:255:3']);
  // No legacy mirror for word scope (older builds must not hide ayah).
  assert.deepEqual(A.readLegacyDisputes(storage), {});
  // FSRS queue still contains the ayah.
  let book = F.emptyFsrsBook();
  book = F.applyReview(book, '2:255', 3, 1000).book;
  const q = F.dueQueue(book, 2000, { disputedKeys: A.readDisputedAyahKeys(storage) });
  assert.deepEqual(q.map((x) => x.key), ['2:255']);
  // Weak-word exclusion drops only that word.
  const weak = [
    { surah: 2, ayah: 255, wordIndex: 2 },
    { surah: 2, ayah: 255, wordIndex: 4 },
    { surah: 1, ayah: 1, wordIndex: 0 },
  ];
  assert.deepEqual(
    A.excludeDisputedWords(weak, A.readDisputedWordKeys(storage)).map((w) => w.wordIndex),
    [4, 0],
  );
});

test('ayah dispute excludes queue; restore appends confirm, never deletes', () => {
  const storage = memStorage();
  A.recordDisputeLocally({ createdAt: 1000, source: 'studio', verseKey: '2:255' }, storage);
  assert.ok(A.readDisputedAyahKeys(storage).has('2:255'));
  assert.equal(A.readLegacyDisputes(storage)['2:255'], 1000);
  const before = A.readFeedbackRecords(storage).length;
  A.restoreDisputeLocally('2:255', storage, { now: 2000 });
  const records = A.readFeedbackRecords(storage);
  assert.equal(records.length, before + 1, 'confirm appended');
  assert.equal(records[records.length - 1].kind, 'confirm');
  assert.equal(records[0].kind, 'dispute', 'original dispute kept in history');
  assert.equal(A.readDisputedAyahKeys(storage).size, 0);
  assert.deepEqual(A.readLegacyDisputes(storage), {}, 'legacy mirror cleared');
  // Restoring again is a no-op (no junk events).
  A.restoreDisputeLocally('2:255', storage, { now: 3000 });
  assert.equal(A.readFeedbackRecords(storage).length, records.length);
  // Re-report after restore works and appends again.
  A.recordDisputeLocally({ createdAt: 4000, source: 'studio', verseKey: '2:255' }, storage);
  assert.ok(A.readDisputedAyahKeys(storage).has('2:255'));
});

test('duplicate live report dedupes; scopes are independent', () => {
  const storage = memStorage();
  A.recordDisputeLocally({ createdAt: 1000, source: 'studio', verseKey: '36:1', scope: 'word', wordKey: '36:1:1' }, storage);
  A.recordDisputeLocally({ createdAt: 2000, source: 'studio', verseKey: '36:1', scope: 'word', wordKey: '36:1:1' }, storage);
  assert.equal(A.readFeedbackRecords(storage).length, 1, 'no pile-up');
  // Ayah report alongside word report; restoring word keeps ayah live.
  A.recordDisputeLocally({ createdAt: 3000, source: 'studio', verseKey: '36:1' }, storage);
  A.restoreDisputeLocally('36:1', storage, { wordKey: '36:1:1', now: 4000 });
  assert.equal(A.readDisputedWordKeys(storage).size, 0);
  assert.ok(A.readDisputedAyahKeys(storage).has('36:1'), 'ayah report still live');
  // And restoring ayah does not resurrect the word report.
  A.restoreDisputeLocally('36:1', storage, { now: 5000 });
  assert.equal(A.readLiveReports(storage).length, 0);
});

test('validation: scope/wordKey must agree and belong to the ayah', () => {
  const base = { schemaVersion: 1, id: 'x', createdAt: 5, kind: 'dispute', source: 'studio', verseKey: '2:255' };
  assert.equal(A.validateFeedbackRecord({ ...base, scope: 'word' }).ok, false);
  assert.equal(A.validateFeedbackRecord({ ...base, scope: 'ayah', wordKey: '2:255:3' }).ok, false);
  assert.equal(A.validateFeedbackRecord({ ...base, scope: 'word', wordKey: '2:254:3' }).ok, false);
  assert.equal(A.validateFeedbackRecord({ ...base, scope: 'word', wordKey: '2:255:3' }).ok, true);
  assert.equal(A.validateFeedbackRecord({ ...base, scope: 'maybe' }).ok, false);
  // Pre-v1.35 record with wordKey infers word scope.
  const legacyWord = { ...base, wordKey: '2:255:3' };
  assert.equal(A.feedbackScope(legacyWord), 'word');
  assert.equal(A.disputedAyahKeys([legacyWord]).size, 0);
});

test('live reports list: date/scope/word/source, legacy included', () => {
  const storage = memStorage();
  storage.setItem('ili33_disputes', JSON.stringify({ '36:1': 500 }));
  A.recordDisputeLocally(
    { createdAt: 1000, source: 'diagnostics', verseKey: '2:255', scope: 'word', wordKey: '2:255:3', wordText: 'ٱلْحَىُّ' },
    storage,
  );
  const live = A.readLiveReports(storage);
  assert.equal(live.length, 2);
  assert.equal(live[0].verseKey, '2:255');
  assert.equal(live[0].scope, 'word');
  assert.equal(live[0].wordText, 'ٱلْحَىُّ');
  assert.equal(live[0].source, 'diagnostics');
  assert.equal(live[1].verseKey, '36:1');
  assert.equal(live[1].scope, 'ayah');
  assert.equal(live[1].source, 'earlier');
  // Restoring the legacy-only report appends a confirm + clears mirror.
  A.restoreDisputeLocally('36:1', storage, { now: 2000 });
  assert.deepEqual(A.readLiveReports(storage).map((r) => r.verseKey), ['2:255']);
  assert.equal(A.readFeedbackRecords(storage).at(-1).kind, 'confirm');
});

test('studio card: word chips + whole-ayah choice + immediate undo', () => {
  const studio = read('app/hifz/components/RecitationStudio.tsx');
  assert.match(studio, /data-testid="report-picker"/);
  assert.match(studio, /t\('ai\.reportPickWord'\)/);
  assert.match(studio, /t\('ai\.reportScopeAyah'\)/);
  assert.match(studio, /scope:'word',wordKey/);
  assert.match(studio, /recordDisputeLocally\(\{createdAt:Date\.now\(\),source:'studio',verseKey:w\.k\}\)/);
  assert.match(studio, /data-testid="report-undo"/);
  assert.match(studio, /restoreDisputeLocally\(lastReport\.key/);
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  assert.match(settings, /data-testid="settings-reported-issues"/);
  assert.match(settings, /readLiveReports\(\)/);
  assert.match(settings, /t\('ai\.restoreReport'\)/);
  assert.match(settings, /formatDate\(r\.createdAt/);
});
