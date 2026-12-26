// v1.35 — backup: byte caps with consistent boundary, strict unlock
// validation with typed errors, missing personal keys, replace
// restore that clears absent keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';

const c = compileTs(
  'next-env.d.ts',
  'app/hifz/lib/backup-vault.ts',
  'app/hifz/progress.ts',
);
const B = c.load('app/hifz/lib/backup-vault.ts');
const P = c.load('app/hifz/progress.ts');
test.after(() => c.cleanup());
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const PW = 'correct horse battery staple';

async function codeOf(promise) {
  try { await promise; return null; } catch (e) { return e.code ?? e.message; }
}

test('byte caps: seal max plain unlocks; over-cap plain rejected by bytes', async () => {
  assert.ok(B.BACKUP_MAX_PLAIN_BYTES * 4 / 3 < B.BACKUP_MAX_FILE_BYTES,
    'sealed max plain fits under file cap');
  const plain = 'x'.repeat(B.BACKUP_MAX_PLAIN_BYTES);
  const sealed = await B.sealBackup(plain, PW);
  assert.ok(B.backupByteLength(sealed) <= B.BACKUP_MAX_FILE_BYTES);
  assert.equal(await B.unlockBackup(sealed, PW), plain);
  // One byte over, and multi-byte Arabic counted as bytes not chars.
  assert.equal(await codeOf(B.sealBackup('x'.repeat(B.BACKUP_MAX_PLAIN_BYTES + 1), PW)), 'backup-too-large');
  assert.equal(await codeOf(B.sealBackup('ب'.repeat(6_000_001), PW)), 'backup-too-large');
  // Oversized file routes to vault and rejects on size.
  const big = `{"format":"ili-vault-v1","pad":"${'x'.repeat(B.BACKUP_MAX_FILE_BYTES)}"}`;
  assert.equal(B.isVault(big), true);
  assert.equal(await codeOf(B.unlockBackup(big, PW)), 'backup-too-large');
});

test('strict unlock: wrong vs malformed vs not-a-backup are distinct', async () => {
  const sealed = await B.sealBackup('{"hello":1}', PW);
  assert.equal(await codeOf(B.unlockBackup(sealed, 'wrong password here')), 'backup-unlock-failed');
  const o = JSON.parse(sealed);
  const tampered = JSON.stringify({ ...o, data: (o.data[0] === 'A' ? 'B' : 'A') + o.data.slice(1) });
  assert.equal(await codeOf(B.unlockBackup(tampered, PW)), 'backup-unlock-failed',
    'tamper shares the honest wrong-password error (AES-GCM)');
  assert.equal(await codeOf(B.unlockBackup('not json', PW)), 'backup-malformed');
  assert.equal(await codeOf(B.unlockBackup(JSON.stringify({ ...o, extra: 1 }), PW)), 'backup-malformed');
  assert.equal(await codeOf(B.unlockBackup(JSON.stringify({ ...o, iterations: 1 }), PW)), 'backup-malformed');
  assert.equal(await codeOf(B.unlockBackup(JSON.stringify({ ...o, salt: '!!!' }), PW)), 'backup-malformed');
  assert.equal(await codeOf(B.unlockBackup(JSON.stringify({ ...o, iv: o.salt }), PW)), 'backup-malformed');
  const { data, ...noData } = o;
  assert.equal(await codeOf(B.unlockBackup(JSON.stringify(noData), PW)), 'backup-malformed');
  assert.equal(await codeOf(B.unlockBackup('{"kind":"hifz-export"}', PW)), 'not-vault');
  assert.equal(await codeOf(B.unlockBackup(sealed, 'short')), 'password-too-short');
  assert.equal(await codeOf(B.sealBackup('{}', 'short')), 'password-too-short');
  // Distinct i18n messages per kind.
  const keys = new Set([
    B.backupErrorMessageKey(new B.BackupVaultError('backup-too-large')),
    B.backupErrorMessageKey(new B.BackupVaultError('backup-malformed')),
    B.backupErrorMessageKey(new B.BackupVaultError('backup-unlock-failed')),
    B.backupErrorMessageKey(new B.BackupVaultError('not-vault')),
    B.backupErrorMessageKey(new B.BackupVaultError('password-too-short')),
  ]);
  assert.equal(keys.size, 5);
});

test('Labs envelope: same typed errors, still import-only', async () => {
  assert.equal(await codeOf(B.unlockLabsBackup('not json', PW)), 'backup-malformed');
  assert.equal(await codeOf(B.unlockLabsBackup('{"kind":"other"}', PW)), 'not-labs-backup');
  assert.equal(await codeOf(B.unlockLabsBackup(
    JSON.stringify({ kind: 'ili-local-backup-1', salt: 'x', iv: 'y', data: 'z' }), PW)),
    'backup-malformed');
});

test('backup keys: reports/planner/display/tafsir-study now carried', () => {
  for (const k of [
    'ili_ai_feedback_v1', 'ili33_disputes', 'ili_planner_v1', 'ili_saved_plan',
    'ili_display_v1', 'ili_tafsir_study_v1',
  ]) assert.ok(P.BACKUP_LOCAL_KEYS.includes(k), k);
  // Auth/ads/mic-device keys never exported.
  for (const k of ['ili-supabase-auth', 'ili_ads_consent', 'ili_ads_mode_v1', 'ili_mic_device_label']) {
    assert.ok(!P.BACKUP_LOCAL_KEYS.includes(k), k);
  }
  const store = new Map([['ili_ai_feedback_v1', '[]'], ['ili_planner_v1', '{}']]);
  const collected = P.collectBackupLocalData({ getItem: (k) => store.get(k) ?? null });
  assert.deepEqual(Object.keys(collected).sort(), ['ili_ai_feedback_v1', 'ili_planner_v1']);
});

test('restore replace: absent keys cleared, empty backup clears all', () => {
  const m = new Map([
    ['ili_sessions_v1', 'old'], ['ili_planner_v1', 'old-plan'],
    ['ili_ai_feedback_v1', 'old-reports'], ['ili-supabase-auth', 'keep-me'],
  ]);
  const storage = {
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
  };
  const written = P.applyBackupLocalData({ ili_sessions_v1: 'new' }, storage);
  assert.deepEqual(written, ['ili_sessions_v1']);
  assert.equal(m.get('ili_sessions_v1'), 'new');
  assert.equal(m.has('ili_planner_v1'), false, 'absent key removed, not merged');
  assert.equal(m.has('ili_ai_feedback_v1'), false);
  assert.equal(m.get('ili-supabase-auth'), 'keep-me', 'non-allowlisted untouched');
  // Empty/older backup clears every allowlisted key.
  m.set('ili_fsrs_v1', 'book');
  P.applyBackupLocalData({}, storage);
  assert.equal(m.has('ili_sessions_v1'), false);
  assert.equal(m.has('ili_fsrs_v1'), false);
  assert.equal(m.get('ili-supabase-auth'), 'keep-me');
  // Junk keys in the file are dropped, never written.
  P.applyBackupLocalData({ 'ili-supabase-auth': 'evil', ili_sessions_v1: 'ok' }, storage);
  assert.equal(m.get('ili-supabase-auth'), 'keep-me');
  assert.equal(m.get('ili_sessions_v1'), 'ok');
});

test('backup copy keys exist x13 (confirm, password warning, errors)', () => {
  const i18n = readI18nSource();
  for (const k of [
    'backup.replaceConfirm', 'backup.passwordWarning', 'backup.errTooLarge',
    'backup.errMalformed', 'backup.errWrongPassword', 'backup.errNotBackup',
    'backup.errPasswordShort', 'backup.copyFreshNote',
  ]) {
    assert.equal((i18n.match(new RegExp(`'${k.replace('.', '\\.')}':`, 'g')) ?? []).length, 13, k);
  }
  assert.match(i18n, /nobody can recover it for you/);
  assert.match(i18n, /Anything not in the backup is removed/);
});
