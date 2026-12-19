// v1.30 encrypted backup vault: PBKDF2-SHA256 600k, AES-GCM-256.
// v1.33: import-only compatibility with the Labs ili-local-backup-1
// envelope (separate format check below). Export is ALWAYS
// ili-vault-v1 — a Labs envelope is never written by this app.
// v1.35: byte caps with a consistent seal/unlock boundary, strict
// unlock validation, and typed errors so the UI can say exactly what
// went wrong (too large / damaged / wrong password / not a backup).
// Wrong password and tampered ciphertext are indistinguishable under
// AES-GCM authentication, so they share one honest error.
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });

/**
 * Caps are BYTES (UTF-8), not characters — Arabic text is multi-byte.
 * The plain cap is chosen so a maximum-size plain backup always
 * seals to a file under the file cap (base64 inflates by ~4/3):
 * 12,000,000 plain bytes -> ~16,000,064 base64 chars + JSON overhead,
 * safely under 16 MiB. Seal and unlock therefore agree at the
 * boundary: anything seal accepts, unlock accepts.
 */
export const BACKUP_MAX_PLAIN_BYTES = 12_000_000;
export const BACKUP_MAX_FILE_BYTES = 16 * 1024 * 1024;
export const BACKUP_MIN_PASSWORD_LENGTH = 12;

export type BackupErrorCode =
  | 'backup-too-large'
  | 'backup-malformed'
  | 'backup-unlock-failed'
  | 'not-vault'
  | 'not-labs-backup'
  | 'password-too-short'
  | 'vault-verify-failed';

/** Typed backup error; `message` is the code (stable for callers). */
export class BackupVaultError extends Error {
  readonly code: BackupErrorCode;
  constructor(code: BackupErrorCode) {
    super(code);
    this.name = 'BackupVaultError';
    this.code = code;
  }
}

/** i18n key for a backup error — distinct message per failure kind. */
export function backupErrorMessageKey(err: unknown): string {
  const code = err instanceof BackupVaultError ? err.code
    : err instanceof Error ? err.message : '';
  switch (code) {
    case 'backup-too-large': return 'backup.errTooLarge';
    case 'backup-malformed': return 'backup.errMalformed';
    case 'backup-unlock-failed': return 'backup.errWrongPassword';
    case 'password-too-short': return 'backup.errPasswordShort';
    case 'not-vault':
    case 'not-labs-backup': return 'backup.errNotBackup';
    default: return 'backup.errMalformed';
  }
}

export function backupByteLength(text: string): number {
  return enc.encode(text).length;
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 16384) {
    s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  }
  return btoa(s);
}

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/** Strict base64: alphabet, padding, and length must all be exact. */
function unb64Strict(s: unknown): Uint8Array {
  if (typeof s !== 'string' || !s || s.length % 4 !== 0 || !B64_RE.test(s)) {
    throw new BackupVaultError('backup-malformed');
  }
  let bin: string;
  try { bin = atob(s); } catch { throw new BackupVaultError('backup-malformed'); }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  // Re-encoding must reproduce the input exactly (no ignored bits).
  if (b64(out) !== s) throw new BackupVaultError('backup-malformed');
  return out;
}

export interface VaultFile {
  format: 'ili-vault-v1'; kdf: 'PBKDF2-SHA256'; iterations: 600000;
  cipher: 'AES-GCM-256'; salt: string; iv: string; data: string;
}

export function isVault(text: string): boolean {
  // Oversized input still routes to the vault unlock path (which
  // rejects it on size) instead of falling through to plain import.
  if (backupByteLength(text) > BACKUP_MAX_FILE_BYTES) {
    return text.slice(0, 512).includes('ili-vault-v1');
  }
  try { const o = JSON.parse(text); return o?.format === 'ili-vault-v1'; } catch { return false; }
}

async function keyFor(password: string, salt: Uint8Array, usage: KeyUsage[]) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 600000 },
    base, { name: 'AES-GCM', length: 256 }, false, usage,
  );
}

export async function sealBackup(plain: string, password: string): Promise<string> {
  if (password.length < BACKUP_MIN_PASSWORD_LENGTH) {
    throw new BackupVaultError('password-too-short');
  }
  if (backupByteLength(plain) > BACKUP_MAX_PLAIN_BYTES) {
    throw new BackupVaultError('backup-too-large');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(password, salt, ['encrypt', 'decrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource }, key, enc.encode(plain),
  ));
  const file: VaultFile = {
    format: 'ili-vault-v1', kdf: 'PBKDF2-SHA256', iterations:600000,
    cipher: 'AES-GCM-256', salt: b64(salt), iv: b64(iv), data: b64(ct),
  };
  const text = JSON.stringify(file);
  if (backupByteLength(text) > BACKUP_MAX_FILE_BYTES) {
    throw new BackupVaultError('backup-too-large');
  }
  // Round-trip verify before save.
  const back = await unlockBackup(text, password);
  if (back !== plain) throw new BackupVaultError('vault-verify-failed');
  return text;
}

const VAULT_KEYS = ['format', 'kdf', 'iterations', 'cipher', 'salt', 'iv', 'data'];

/** Strict structural validation of a vault file (no crypto yet). */
export function parseVaultFile(text: string): { salt: Uint8Array; iv: Uint8Array; data: Uint8Array } {
  if (backupByteLength(text) > BACKUP_MAX_FILE_BYTES) {
    throw new BackupVaultError('backup-too-large');
  }
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new BackupVaultError('backup-malformed'); }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) {
    throw new BackupVaultError('backup-malformed');
  }
  const f = o as Record<string, unknown>;
  if (f.format !== 'ili-vault-v1') throw new BackupVaultError('not-vault');
  // Exact shape: no missing, extra, or mistyped fields.
  const keys = Object.keys(f).sort();
  if (keys.length !== VAULT_KEYS.length
    || keys.some((k, i) => k !== [...VAULT_KEYS].sort()[i])) {
    throw new BackupVaultError('backup-malformed');
  }
  if (f.kdf !== 'PBKDF2-SHA256' || f.iterations !== 600000 || f.cipher !== 'AES-GCM-256') {
    throw new BackupVaultError('backup-malformed');
  }
  const salt = unb64Strict(f.salt);
  const iv = unb64Strict(f.iv);
  const data = unb64Strict(f.data);
  // AES-GCM tag is 16 bytes; data must hold at least the tag.
  if (salt.length !== 16 || iv.length !== 12 || data.length < 16) {
    throw new BackupVaultError('backup-malformed');
  }
  return { salt, iv, data };
}

export async function unlockBackup(text: string, password: string): Promise<string> {
  const { salt, iv, data } = parseVaultFile(text);
  if (password.length < BACKUP_MIN_PASSWORD_LENGTH) {
    throw new BackupVaultError('password-too-short');
  }
  const key = await keyFor(password, salt, ['decrypt']);
  let pt: ArrayBuffer;
  try {
    pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource }, key, data as BufferSource,
    );
  } catch {
    // Wrong password OR tampered file — AES-GCM cannot tell them apart.
    throw new BackupVaultError('backup-unlock-failed');
  }
  try {
    return dec.decode(pt);
  } catch {
    throw new BackupVaultError('backup-malformed');
  }
}

/* Labs ili-local-backup-1 (import only). Reference algorithm exactly:
   PBKDF2-SHA256, 600,000 iterations, AES-GCM-256, 16-byte salt,
   12-byte IV, additionalData = UTF-8 of the kind string, base64
   salt/iv/data, input capped at 16,000,000 characters. */
export const LABS_BACKUP_KIND = 'ili-local-backup-1';
export const LABS_BACKUP_MAX_LENGTH = 16000000;
export interface LabsBackupFile { kind: 'ili-local-backup-1'; salt: string; iv: string; data: string }
export function isLabsBackup(text: string): boolean {
  // Oversized input still routes to the Labs unlock path (which
  // rejects it on size) instead of falling through to plain import.
  if (text.length > LABS_BACKUP_MAX_LENGTH) return text.slice(0, 512).includes(LABS_BACKUP_KIND);
  try { const o = JSON.parse(text); return o?.kind === LABS_BACKUP_KIND; } catch { return false; }
}
export async function unlockLabsBackup(text: string, password: string): Promise<string> {
  if (text.length > LABS_BACKUP_MAX_LENGTH) throw new BackupVaultError('backup-too-large');
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new BackupVaultError('backup-malformed'); }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) {
    throw new BackupVaultError('backup-malformed');
  }
  const f = o as Partial<LabsBackupFile>;
  if (f.kind !== LABS_BACKUP_KIND) throw new BackupVaultError('not-labs-backup');
  const salt = unb64Strict(f.salt);
  const iv = unb64Strict(f.iv);
  const data = unb64Strict(f.data);
  if (salt.length !== 16 || iv.length !== 12 || data.length < 16) {
    throw new BackupVaultError('backup-malformed');
  }
  // No minimum-length check here: the reference seal required 12+,
  // but unlock must attempt whatever password the file was made with;
  // a wrong password fails AES-GCM authentication below.
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 600000 }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let pt: ArrayBuffer;
  try {
    pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData:enc.encode(LABS_BACKUP_KIND) as BufferSource }, key, data as BufferSource);
  } catch {
    throw new BackupVaultError('backup-unlock-failed');
  }
  try {
    return dec.decode(pt);
  } catch {
    throw new BackupVaultError('backup-malformed');
  }
}
