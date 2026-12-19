// v1.33 slice B — backup/data: password backup obvious at both
// Settings entry points, #vault deep link, and import-only
// compatibility with the Labs ili-local-backup-1 envelope.
// Export stays ili-vault-v1 only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const c = compileTs('app/hifz/lib/backup-vault.ts');
const B = c.load('app/hifz/lib/backup-vault.ts');
test.after(() => c.cleanup());

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const PW = 'correct horse battery staple';

/* Reference Labs seal, reproduced exactly from
   mushaf-verify/v133-zip/reference/labs-backup-import.mjs:
   kind ili-local-backup-1, PBKDF2-SHA256 600k, AES-GCM-256,
   salt 16 / iv 12, additionalData = UTF-8(kind), base64 fields. */
const LABS_KIND = 'ili-local-backup-1';
function pack(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 16384) s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(s);
}
async function labsSeal(text, password) {
  if (password.length < 12) throw Error();
  const utf = () => new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', utf().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf().encode(LABS_KIND) }, key, utf().encode(text),
  );
  return JSON.stringify({ kind: LABS_KIND, salt: pack(salt), iv: pack(iv), data: pack(new Uint8Array(data)) });
}

test('Labs ili-local-backup-1 envelope round-trips through unlockLabsBackup', async () => {
  const plain = JSON.stringify({ kind: 'hifz-export', progress: { version: 1 }, note: 'بسم الله' });
  const sealed = await labsSeal(plain, PW);
  assert.equal(B.isLabsBackup(sealed), true);
  assert.equal(B.isVault(sealed), false, 'Labs envelope is not a Muse vault file');
  assert.equal(await B.unlockLabsBackup(sealed, PW), plain);
});

test('Labs backup: wrong password, tamper, malformed and oversized all fail', async () => {
  const sealed = await labsSeal('{"kind":"hifz-export"}', PW);
  await assert.rejects(() => B.unlockLabsBackup(sealed, 'wrong password here'));
  const o = JSON.parse(sealed);
  const tampered = JSON.stringify({ ...o, data: (o.data[0] === 'A' ? 'B' : 'A') + o.data.slice(1) });
  await assert.rejects(() => B.unlockLabsBackup(tampered, PW), 'tampered ciphertext must not unlock');
  await assert.rejects(() => B.unlockLabsBackup(JSON.stringify({ ...o, salt: pack(new Uint8Array(8)) }), PW));
  await assert.rejects(() => B.unlockLabsBackup(JSON.stringify({ kind: LABS_KIND }), PW));
  await assert.rejects(() => B.unlockLabsBackup('not json', PW));
  assert.equal(B.isLabsBackup('{"kind":"hifz-export"}'), false);
  assert.equal(B.isLabsBackup('not json'), false);
  const oversized = `{"kind":"${LABS_KIND}","pad":"${'x'.repeat(16000001)}"}`;
  assert.equal(B.isLabsBackup(oversized), true, 'oversized Labs file routes to the capped unlock path');
  await assert.rejects(() => B.unlockLabsBackup(oversized, PW), /backup-too-large/);
});

test('Muse vault still works and export is ili-vault-v1 only', async () => {
  const sealed = await B.sealBackup('{"hello":1}', PW);
  assert.equal(JSON.parse(sealed).format, 'ili-vault-v1');
  assert.ok(!sealed.includes(LABS_KIND), 'export never writes a Labs envelope');
  assert.equal(B.isVault(sealed), true);
  assert.equal(B.isLabsBackup(sealed), false);
  assert.equal(await B.unlockBackup(sealed, PW), '{"hello":1}');
  await assert.rejects(() => B.unlockBackup(sealed, 'wrong password here'));
  const src = read('app/hifz/lib/backup-vault.ts');
  assert.doesNotMatch(src, /sealLabs|export async function seal\w*Labs/, 'no Labs export path exists');
  assert.match(src, /additionalData:enc\.encode\(LABS_BACKUP_KIND\)/, 'AAD is the kind string');
  assert.match(src, /iterations:600000/);
});

test('entry points: Your data subtitle + Data usage primary link go to #vault', () => {
  const reader = read('app/hifz/components/ReaderSettings.tsx');
  assert.match(reader, /key: 'set\.yourData', subKeys: \['studio\.vault', 'studio\.vaultPassword'\], action: \{ kind: 'link', href: '\/hifz\/settings\/data#vault' \}/);
  assert.match(reader, /row\.subKeys\.map\(\(k\) => t\(k\)\)\.join\(' · '\)/, 'row subtitle is rendered');
  const screens = read('app/hifz/components/SettingsScreens.tsx');
  const primary = screens.indexOf('href="/hifz/settings/data#vault"');
  assert.ok(primary > -1, 'Data usage primary link targets #vault');
  assert.match(screens.slice(primary, primary + 220), /data-testid="settings-vault-link">\{t\('studio\.vault'\)\} · \{t\('studio\.vaultPassword'\)\}/,
    'primary link carries encrypted + password wording');
  const secondary = screens.slice(primary, primary + 500);
  assert.match(secondary, /href="\/hifz\/settings\/data" className="ili-vault-link">\{t\('set\.yourData'\)\}/,
    'secondary link is distinct (plain data page, Your data label)');
  assert.equal((screens.match(/href="\/hifz\/settings\/data#vault"/g) || []).length, 1);
});

test('DataDetail: vault section first, plain export after its warning, #vault focuses password', () => {
  const full = read('app/hifz/settings/DetailContent.tsx');
  const d = full.slice(full.indexOf('export function DataDetail'));
  const jsx = d.slice(d.indexOf('return (\n    <div className="dash-card'));
  const vaultAt = jsx.indexOf('id="vault"');
  const headingAt = jsx.indexOf('<h2', vaultAt);
  const copyAt = jsx.indexOf("t('studio.vaultCopy')");
  const pasteAt = jsx.indexOf("t('studio.vaultPaste')");
  const noteAt = jsx.indexOf("t('rb.dash.backupNote')");
  const plainAt = jsx.indexOf("t('set.export')");
  assert.ok(vaultAt > -1 && headingAt > vaultAt, 'id="vault" section with heading');
  assert.ok(headingAt < copyAt && copyAt < plainAt, 'encrypted export/copy before plain export');
  assert.ok(pasteAt < plainAt, 'paste-restore before plain export');
  assert.ok(noteAt > pasteAt && noteAt < plainAt, 'backupNote warning sits with the plain export, after the vault');
  assert.equal((d.match(/rb\.dash\.backupNote/g) || []).length, 1, 'warning not duplicated');
  assert.match(d, /window\.location\.hash !== '#vault'/);
  assert.match(d, /vaultSectionRef\.current\?\.scrollIntoView/);
  assert.match(d, /vaultPwRef\.current\?\.focus/);
  assert.match(d, /<input ref=\{vaultPwRef\}/, 'focus target is the password field');
});

test('import order: unlock (vault or Labs), schema-validate, replace-confirm, then write', () => {
  const d = read('app/hifz/settings/DetailContent.tsx');
  const confirmAt = d.indexOf("window.confirm(t('backup.replaceConfirm'))");
  const labsAt = d.indexOf('unlockLabsBackup(text,vaultPw)');
  const validateAt = d.indexOf('const result = importProgress(text);');
  const okAt = d.indexOf('if (!result.ok)');
  const writeAt = d.indexOf('saveProgress(result.progress);');
  assert.ok(labsAt > -1 && labsAt < validateAt, 'Labs plaintext goes through existing importProgress validation');
  assert.ok(validateAt < okAt && okAt < confirmAt && confirmAt < writeAt,
    'v1.35: validate, then explicit replace confirm, no write before both');
  assert.match(d, /isVault\(text\)\|\|isLabsBackup\(text\)/, 'separate Labs format check');
  assert.match(d, /backupErrorMessageKey\(err\)/,
    'wrong password/tamper/malformed distinct message, returns without writing');
  assert.match(d, /sealBackup\(buildBackupJson\(\),vaultPw\)/, 'copy re-seals fresh');
});
