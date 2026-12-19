// v1.35 wiring — backup restore UI (DetailContent + MyProgressClient),
// WeakTool word-scope exclusion, Diagnostics word picker + live
// reports. Source guards pin the ORDER (validate -> replace-confirm
// -> write; localData -> typed fields) because these are client
// components with no DOM harness; behaviour tests exercise the real
// lib functions the wiring calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const detail = read('app/hifz/settings/DetailContent.tsx');
const progress = read('app/hifz/components/MyProgressClient.tsx');
const weak = read('app/hifz/components/practice/WeakTool.tsx');
const diag = read('app/hifz/diagnostics/DiagnosticsClient.tsx');

const c = compileTs('app/hifz/lib/ai-feedback.ts', 'app/hifz/lib/backup-vault.ts');
const A = c.load('app/hifz/lib/ai-feedback.ts');
const B = c.load('app/hifz/lib/backup-vault.ts');
test.after(() => c.cleanup());

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    _m: m,
  };
}

/* ---------------- backup: replace confirm + true replace -------- */

for (const [name, src] of [['DetailContent', detail], ['MyProgressClient', progress]]) {
  test(`${name}: replace-confirm after validation, before any restore write`, () => {
    const validateAt = src.indexOf('const result = importProgress(');
    const okAt = src.indexOf('if (!result.ok)', validateAt);
    const confirmAt = src.indexOf("window.confirm(t('backup.replaceConfirm'))");
    const writeAt = src.indexOf('saveProgress(result.progress);');
    assert.ok(validateAt > -1 && okAt > validateAt, 'schema validated first');
    assert.ok(confirmAt > okAt, 'explicit replace confirm after validation');
    assert.ok(writeAt > confirmAt, 'no write before the confirm');
    // One confirm covers both plain and encrypted: the encrypted
    // path funnels into the same validated restore (unlock first).
    assert.equal((src.match(/backup\.replaceConfirm/g) ?? []).length, 1,
      'exactly one replace confirm, shared by plain + encrypted');
  });

  test(`${name}: typed fields clear when empty/absent (true replace)`, () => {
    // No merge guards left.
    assert.doesNotMatch(src, /if \(result\.bookmarks\.length > 0\) saveBookmarks/);
    assert.doesNotMatch(src, /if \(result\.challenges\.length > 0\) saveChallenges/);
    assert.doesNotMatch(src, /if \(result\.goals\.length > 0\) saveGoals/);
    // Unconditional writes (empty list clears), reader position removed.
    assert.match(src, /saveBookmarks\(result\.bookmarks\);/);
    assert.match(src, /saveChallenges\(result\.challenges\);/);
    assert.match(src, /saveGoals\(result\.goals as Goal\[\]\);/);
    assert.match(src, /removeItem\(READER_POS_KEY\)/);
    // Typed fields after localData, so they win over its raw copies.
    const localAt = src.indexOf('applyBackupLocalData(result.localData');
    assert.ok(localAt > -1 && localAt < src.indexOf('saveBookmarks(result.bookmarks);'),
      'localData applied before typed fields');
    assert.ok(localAt < src.indexOf('removeItem(READER_POS_KEY)'),
      'reader-position clear after localData');
  });

  test(`${name}: password warning shown; distinct backup errors`, () => {
    assert.match(src, /t\('backup\.passwordWarning'\)/);
    assert.match(src, /t\(backupErrorMessageKey\(err\)\)/);
    // No generic vault-password message left in a catch.
    assert.doesNotMatch(src, /catch ?\{ ?set\w*Msg\(t\('studio\.vaultPassword'\)\)/);
    assert.doesNotMatch(src, /catch\{set\w*Msg\(t\('studio\.vaultPassword'\)\)/);
  });
}

test('DetailContent: copy re-seals fresh, never re-copies the paste box', () => {
  const copyFn = detail.slice(detail.indexOf('const doVaultCopy'), detail.indexOf('const clearAll'));
  assert.match(copyFn, /sealBackup\(buildBackupJson\(\),vaultPw\)/);
  assert.doesNotMatch(detail, /vaultText&&isVault\(vaultText\)\?vaultText/);
  assert.match(detail, /t\('backup\.copyFreshNote'\)/);
  // Export + import-unlock + copy all surface the distinct error.
  assert.ok((detail.match(/backupErrorMessageKey\(err\)/g) ?? []).length >= 3,
    'export, unlock and copy each map the typed error');
});

test('MyProgressClient: encrypted file unlocks inline, same restore', () => {
  assert.match(progress, /isVault\(text\) \|\| isLabsBackup\(text\)/);
  assert.match(progress, /setPendingVaultText\(text\)/);
  assert.match(progress, /unlockLabsBackup\(pendingVaultText, vaultPw\)/);
  assert.match(progress, /unlockBackup\(pendingVaultText, vaultPw\)/);
  // Unlock feeds the one shared restore (confirm + true replace).
  assert.match(progress, /if \(restoreBackupText\(text\)\)/);
  assert.match(progress, /const restoreBackupText = \(text: string\)/);
});

test('backup error keys are distinct per failure kind (behaviour)', () => {
  const keys = ['backup-too-large', 'backup-malformed', 'backup-unlock-failed',
    'not-vault', 'password-too-short'].map(
    (code) => B.backupErrorMessageKey(new B.BackupVaultError(code)));
  assert.equal(new Set(keys).size, 5);
  for (const k of keys) assert.match(k, /^backup\.err/);
});

/* ---------------- WeakTool: word-scope exclusion ----------------- */

test('WeakTool: ayah filter AND word exclusion, slice last', () => {
  assert.match(weak, /excludeDisputedWords\(list, readDisputedWordKeys\(\)\)\.slice\(0, 20\)/);
  assert.match(weak, /readDisputedAyahKeys\(\)/);
  const ayahAt = weak.indexOf('readDisputedAyahKeys()');
  const wordAt = weak.indexOf('excludeDisputedWords(list');
  assert.ok(ayahAt > -1 && wordAt > ayahAt, 'both scopes applied');
});

test('WeakTool composition: word report hides only that word (behaviour)', () => {
  const storage = memStorage();
  A.recordDisputeLocally(
    { createdAt: 1000, source: 'diagnostics', verseKey: '2:255', scope: 'word', wordKey: '2:255:3' },
    storage,
  );
  A.recordDisputeLocally(
    { createdAt: 2000, source: 'diagnostics', verseKey: '36:1', scope: 'ayah' },
    storage,
  );
  const list = [
    { surah: 2, ayah: 255, wordIndex: 2 }, // reported word -> out
    { surah: 2, ayah: 255, wordIndex: 4 }, // same ayah, other word -> stays
    { surah: 36, ayah: 1, wordIndex: 0 },  // whole-ayah report -> out
    { surah: 1, ayah: 1, wordIndex: null }, // no index -> stays
  ];
  const disputed = A.readDisputedAyahKeys(storage);
  const afterAyah = list.filter((w) => !disputed.has(`${w.surah}:${w.ayah}`));
  const out = A.excludeDisputedWords(afterAyah, A.readDisputedWordKeys(storage));
  assert.deepEqual(out.map((w) => `${w.surah}:${w.ayah}:${w.wordIndex}`),
    ['2:255:4', '1:1:null']);
});

/* ---------------- Diagnostics: word picker + live reports ------- */

test('Diagnostics: word picker fetches words, ayah report still works', () => {
  assert.match(diag, /ai\.reportScopeWord/);
  assert.match(diag, /ai\.reportScopeAyah/);
  assert.match(diag, /ai\.reportPickWord/);
  assert.match(diag, /words=true&word_fields=text_indopak,position,char_type_name/);
  assert.match(diag, /wordKey: `\$\{key\}:\$\{reportWord\.pos\}`/);
  assert.match(diag, /scope: reportScope/);
  assert.match(diag, /ai\.reportWordSaved/);
  assert.match(diag, /ai\.reportSaved/, 'whole-ayah saved message kept');
  // Picker failure must not block the ayah report.
  assert.match(diag, /wbw\.unavailable/);
});

test('Diagnostics: live-reports list with restore (word + ayah)', () => {
  assert.match(diag, /readLiveReports\(\)/);
  assert.match(diag, /restoreDisputeLocally\(r\.verseKey, undefined, \{\s*wordKey: r\.wordKey/);
  assert.match(diag, /ai\.reportedTitle/);
  assert.match(diag, /ai\.restoreReport/);
  assert.match(diag, /ai\.reportRestored/);
  assert.doesNotMatch(diag, /removeDisputeLocally/, 'old ayah-only undo gone');
});

test('Diagnostics list behaviour: live reports + scoped restore', () => {
  const storage = memStorage();
  A.recordDisputeLocally(
    { createdAt: 1000, source: 'diagnostics', verseKey: '2:255', scope: 'word', wordKey: '2:255:3', wordText: 'x' },
    storage,
  );
  A.recordDisputeLocally(
    { createdAt: 2000, source: 'diagnostics', verseKey: '36:1', scope: 'ayah' },
    storage,
  );
  let live = A.readLiveReports(storage);
  assert.equal(live.length, 2);
  assert.equal(live[0].verseKey, '36:1', 'newest first');
  assert.equal(live[1].scope, 'word');
  assert.equal(live[1].wordKey, '2:255:3');
  // Restoring the word report leaves the ayah report live.
  const word = live.find((r) => r.scope === 'word');
  A.restoreDisputeLocally(word.verseKey, storage,
    { wordKey: word.wordKey, wordText: word.wordText, source: 'diagnostics', now: 3000 });
  live = A.readLiveReports(storage);
  assert.deepEqual(live.map((r) => r.verseKey), ['36:1']);
  // History kept: dispute + confirm both present.
  assert.equal(A.readFeedbackRecords(storage).length, 3);
});
