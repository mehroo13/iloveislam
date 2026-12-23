// app/hifz/lib/store.ts — IndexedDB mirror of the localStorage progress keys
// (spec §22, screenshot rebuild 2026-11-21).
//
// localStorage stays the source of truth for synchronous reads (progress.ts
// is sync everywhere), but every progress/mistakes/settings write is ALSO
// mirrored into IndexedDB (database "ili-hifz", store "kv"), and on first
// load any existing localStorage data is migrated into IndexedDB so nothing
// is lost. If IndexedDB is unavailable the app keeps working on
// localStorage alone — storage failure never breaks reading or reciting.
//
// Honest scope: this is a durable mirror + migration, not a rewrite of the
// sync progress API. A future step can promote IndexedDB to primary.

const DB_NAME = 'ili-hifz';
const STORE = 'kv';
/** Session recordings live in their own store: blobs cannot go in the
 * JSON `kv` mirror, and a recording must survive independently of the
 * progress keys (BA, 2026-11-23). */
const AUDIO_STORE = 'session-audio';
/** DB v2 adds the `session-audio` store (v1 had only `kv`). */
const DB_VERSION = 2;
const KEYS = [
  'ili_hifz_v1',
  'ili_hifz_mistakes_v1',
  'ili_hifz_settings_v1',
  // Stage 5 (§6): bookmarks + challenges ride in export/import, so the
  // mirror covers them too.
  'quran_bookmarks_v2',
  'hifz_challenges_v1',
  // Stage 7 (§23): the rest of the guest snapshot — reading location,
  // Mushaf position, goals, sessions, test history — so the IndexedDB
  // mirror is a complete on-device backup, not a partial one.
  'ili_last_read_v1', 'ili_lessons_v1', 'ili_fsrs_v1', 'ili_coach31_v1', 'ili_learning_profile_v1',
  'ili_mushaf_reader_pos_v1',
  'ili_hifz_mode_v1',
  'ili_hifz_listen_pos_v1',
  'ili_hifz_recent_surahs_v1',
  'ili_goals_v1',
  'ili_sessions_v1',
  // Phase 4: coach + reader session records — the Activity tab reads
  // these, so the mirror covers them too.
  'ili_coach_sessions_v1',
  'ili_hifz_test_sessions_v1',
  'ili_hifz_test_in_progress_v1',
  'ili_test_ranges_v1',
  'ili_hifz_best_test_v1',
  // v1.29: weak-ayah spaced-revision book.
  'ili_coach31_v1',
  // v1.34: FSRS book + private learning profile prefs.
  'ili_fsrs_v1',
  'ili_learning_profile_v1',
] as const;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE);
        }
        if (!req.result.objectStoreNames.contains(AUDIO_STORE)) {
          req.result.createObjectStore(AUDIO_STORE);
        }
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
        resolve(req.result);
      };
      req.onerror = () => { dbPromise = null; resolve(null); };
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Copy existing localStorage progress into IndexedDB (first run only). */
export async function migrateToIdb(): Promise<boolean> {
  try {
    const db = await openDb();
    if (!db) return false;
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const key of KEYS) {
      const raw = localStorage.getItem(key);
      if (raw !== null) store.put(raw, key);
    }
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    return true;
  } catch {
    return false;
  }
}

/** Mirror one key's current localStorage value into IndexedDB. Fire-and-forget. */
export function mirrorKeyToIdb(key: string): void {
  try {
    void openDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE, 'readwrite');
        const raw=localStorage.getItem(key);
        if(raw===null)tx.objectStore(STORE).delete(key);
        else tx.objectStore(STORE).put(raw,key);
      } catch {
        /* mirror failure is never fatal */
      }
    });
  } catch {
    /* ignore */
  }
}

/** Mirror all progress keys (call after a save). */
export function mirrorAllToIdb(): void {
  for (const key of KEYS) mirrorKeyToIdb(key);
}

/** Read one key back from IndexedDB (diagnostics / future primary use). */
export async function readKeyFromIdb(key: string): Promise<string | null> {
  try {
    const db = await openDb();
    if (!db) return null;
    return await new Promise<string | null>((resolve) => {
      try {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
        req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Session audio — IndexedDB store `session-audio` (BA, 2026-11-23).  */
/*  Recordings are local-only and saved ONLY when the user has the     */
/*  `saveAudio` setting on (explicit opt-in; the coach calls these     */
/*  functions only in that case). Nothing is ever uploaded. Blobs      */
/*  cannot live in the JSON `kv` mirror, hence the separate store.     */
/*  No cap on the number of recordings: if storage ever fills, the     */
/*  oldest recordings are dropped to make room for the newest one.     */
/* ------------------------------------------------------------------ */

/** Metadata stored alongside each session recording. */
export interface SessionAudioMeta {
  /** ISO timestamp of the session end. */
  date: string;
  /** Human range label, e.g. "67:1–5". */
  rangeLabel: string;
  /** Session length in seconds (excludes any paused time). */
  durationSec: number;
  /** Number of missed/wrong words in the session. */
  mistakes: number;
}

export interface SessionAudioEntry {
  id: string;
  blob: Blob;
  meta: SessionAudioMeta;
}

interface StoredAudio {
  blob: Blob;
  meta: SessionAudioMeta;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function isQuotaError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

/** Save one session recording, keyed by session id. Returns true when
 * the recording is stored. On QuotaExceededError the oldest recordings
 * are deleted (newest kept) and the save is retried; returns false only
 * when even the newest recording alone cannot fit. */
export async function saveSessionAudio(
  sessionId: string,
  blob: Blob,
  meta: SessionAudioMeta,
): Promise<boolean> {
  try {
    const db = await openDb();
    if (!db) return false;
    const value: StoredAudio = { blob, meta };
    try {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).put(value, sessionId);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      });
      return true;
    } catch (err) {
      if (!isQuotaError(err)) return false;
      // Storage full: drop the oldest recordings, newest first-kept,
      // and retry. Each retry drops one more oldest entry; give up only
      // when no older recording is left to drop.
      const entries = await listSessionAudios();
      const older = entries
        .filter((e) => e.id !== sessionId)
        .sort((a, b) => a.meta.date.localeCompare(b.meta.date));
      for (const entry of older) {
        try {
          await deleteSessionAudio(entry.id);
        } catch {
          /* keep trying the next oldest */
        }
        try {
          const tx = db.transaction(AUDIO_STORE, 'readwrite');
          tx.objectStore(AUDIO_STORE).put(value, sessionId);
          await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
          });
          return true;
        } catch (retryErr) {
          if (!isQuotaError(retryErr)) return false;
          // Still full — drop the next oldest and try again.
        }
      }
      return false;
    }
  } catch {
    return false;
  }
}

/** Load one stored recording (blob + meta), or null when absent. */
export async function loadSessionAudio(sessionId: string): Promise<SessionAudioEntry | null> {
  try {
    const db = await openDb();
    if (!db) return null;
    const tx = db.transaction(AUDIO_STORE, 'readonly');
    const store = tx.objectStore(AUDIO_STORE);
    const value = await idbRequest<StoredAudio | undefined>(store.get(sessionId));
    if (!value || !(value.blob instanceof Blob) || !value.meta) return null;
    return { id: sessionId, blob: value.blob, meta: value.meta };
  } catch {
    return null;
  }
}

/** All stored recordings, newest first. */
export async function listSessionAudios(): Promise<SessionAudioEntry[]> {
  try {
    const db = await openDb();
    if (!db) return [];
    const tx = db.transaction(AUDIO_STORE, 'readonly');
    const store = tx.objectStore(AUDIO_STORE);
    const [keys, values] = await Promise.all([
      idbRequest<IDBValidKey[]>(store.getAllKeys()),
      idbRequest<StoredAudio[]>(store.getAll()),
    ]);
    const entries: SessionAudioEntry[] = [];
    for (let i = 0; i < keys.length; i++) {
      const value = values[i];
      if (typeof keys[i] === 'string' && value?.blob instanceof Blob && value.meta) {
        entries.push({ id: keys[i] as string, blob: value.blob, meta: value.meta });
      }
    }
    entries.sort((a, b) => b.meta.date.localeCompare(a.meta.date));
    return entries;
  } catch {
    return [];
  }
}

/** Delete one stored recording. */
export async function deleteSessionAudio(sessionId: string): Promise<void> {
  try {
    const db = await openDb();
    if (!db) return;
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    tx.objectStore(AUDIO_STORE).delete(sessionId);
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* delete failure is never fatal */
  }
}

/**
 * Count stored recordings without loading every blob (v1.28,
 * Labs v1.27 adoption 5): IndexedDB count() in a readonly
 * transaction. Throws when storage is unavailable, the
 * transaction aborts, or the result is not a non-negative
 * integer — callers must show an honest error, never a guessed 0.
 */
export async function countSessionAudio(): Promise<number> {
  const db = await openDb();
  if (!db) throw new Error('Storage unavailable');
  const tx = db.transaction(AUDIO_STORE, 'readonly');
  const count = await new Promise<number>((resolve, reject) => {
    const req = tx.objectStore(AUDIO_STORE).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Storage unavailable'));
    tx.onabort = () => reject(tx.error ?? new Error('Storage unavailable'));
  });
  if (!Number.isInteger(count) || count < 0) {
    throw new Error('Storage unavailable');
  }
  return count;
}

/**
 * Delete every stored recording, verified (v1.28): clear AND
 * count in the SAME readwrite transaction, throwing unless the
 * count is exactly 0. Previously errors were swallowed and the
 * UI reported success unconditionally — a failed delete must
 * never read as deleted.
 */
export async function deleteAllSessionAudio(): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error('Storage unavailable');
  const tx = db.transaction(AUDIO_STORE, 'readwrite');
  const store = tx.objectStore(AUDIO_STORE);
  store.clear();
  const remaining = await new Promise<number>((resolve, reject) => {
    let counted: number | null = null;
    const req = store.count();
    req.onsuccess = () => {
      counted = req.result;
    };
    req.onerror = () => reject(req.error ?? new Error('Storage unavailable'));
    tx.oncomplete = () => {
      if (counted === null) reject(new Error('Storage unavailable'));
      else resolve(counted);
    };
    tx.onerror = () => reject(tx.error ?? new Error('Storage unavailable'));
    tx.onabort = () => reject(tx.error ?? new Error('Storage unavailable'));
  });
  if (remaining !== 0) throw new Error('Storage unavailable');
}

/**
 * Is this localStorage key personal app data that Delete ALL must
 * remove? Covers `ili_*`, `hifz_*`, `quran_bookmarks*` — and `ili-*`
 * (v1.16 P1: the Supabase auth session lives under
 * `ili-supabase-auth`, which the old `ili_` prefix missed, so a
 * signed-in session survived every clear-all path). Pure.
 */
export function isPersonalStorageKey(key: string): boolean {
  return (
    key.startsWith('ili_') ||
    key.startsWith('ili-') ||
    key.startsWith('hifz_') ||
    key.startsWith('quran_bookmarks')
  );
}

/** Delete ALL on-device data. NOTE (commit E, 2026-11-25): the Delete
 * All Audio Data screen no longer calls this — it deletes AUDIO only
 * (deleteAllSessionAudio), preserving goals, sessions, bookmarks and
 * settings. This full wipe backs every Delete ALL / delete-account
 * path in the UI. Clears both IndexedDB stores — the
 * `kv` mirror of the localStorage progress keys AND the
 * `session-audio` recordings — so nothing survives to be re-read
 * later. Best-effort and never throws: the caller still clears
 * localStorage and reloads even if IndexedDB is unavailable. NOTE:
 * the `kv` store holds copies of the same keys localStorage holds,
 * so clearing it is part of "delete all data" — leaving it would
 * leave the user's progress on the device. 2026-12-03 (privacy audit
 * F10): also deletes the `ili-hifz-outbox` sync-outbox database, so
 * this wipe is complete like the Settings Delete ALL. */
export async function deleteAllLocalData(): Promise<boolean> {
  // v1.17 QA: deletion is CONFIRMED before any caller may show
  // success. Returns true only when both IndexedDB stores re-read
  // empty and the personal caches are gone. Font packs + Tilawa
  // model + downloaded audio packs are non-personal and stay.
  let verified = true;
  try {
    const db = await openDb();
    if (!db && typeof indexedDB !== 'undefined') verified = false;
    for (const name of db ? [STORE, AUDIO_STORE] : []) {
      if (!db) break;
      if (!db.objectStoreNames.contains(name)) continue;
      const tx = db.transaction(name, 'readwrite');
      tx.objectStore(name).clear();
      const cleared = await new Promise<boolean>((resolve) => {
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
      if (!cleared) { verified = false; continue; }
      const remaining = await idbRequest<number>(
        db.transaction(name, 'readonly').objectStore(name).count(),
      ).catch(() => -1);
      if (remaining !== 0) verified = false;
    }
  } catch {
    verified = false;
  }
  // v1.24: verified deletion — close our own connection first, then
  // await real deletion of BOTH databases (the empty ili-hifz shell
  // included, deliberately: a privacy wipe leaves nothing behind).
  // A blocked/timed-out delete is reported as failure, never success.
  try {
    const db = await dbPromise?.catch(() => null);
    db?.close();
    dbPromise = null;
    if (typeof indexedDB !== 'undefined') {
      const [outboxGone, mainGone] = await Promise.all([
        deleteDatabaseVerified(indexedDB, 'ili-hifz-outbox'),
        deleteDatabaseVerified(indexedDB, DB_NAME),
      ]);
      if (!outboxGone || !mainGone) verified = false;
    }
  } catch {
    verified = false;
  }
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      const personal = names.filter((n) =>
        n === 'ili-reader-pages-v1' || n === 'ili-mushaf-data-v1' ||
        n.startsWith('hifz-api-') || n.startsWith('hifz-dynamic-'));
      const results = await Promise.all(personal.map((n) => caches.delete(n)));
      if (results.some((r) => !r)) verified = false;
      const after = await caches.keys();
      if (after.some((n) => personal.includes(n))) verified = false;
    }
  } catch {
    verified = false;
  }
  return verified;
}

/** True when no personal localStorage key remains (delete-all proof). */
export const NON_PERSONAL_MODEL_KEYS = ['ili_tilawa_v2_migrated', 'ili_tilawa_v3_migrated'] as const;

/**
 * Remove every personal localStorage key, preserving the non-personal
 * Tilawa model-migration flags (B-10: deleting them wipes/re-downloads
 * the cached recognition model, incl. a downloaded Full, on next mic
 * use). Every delete-all path must use this — the Settings path did,
 * the Your Data and Account paths did not (v1.24 Phase 2).
 */
export function wipePersonalLocalStorage(
  storage: { length: number; key(i: number): string | null; getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void },
): void {
  const flags = NON_PERSONAL_MODEL_KEYS.map((k) => [k, storage.getItem(k)] as const);
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k) keys.push(k);
  }
  for (const k of keys) if (isPersonalStorageKey(k)) storage.removeItem(k);
  for (const [k, v] of flags) if (v !== null) storage.setItem(k, v);
}

export function personalStorageIsEmpty(
  storage: { length: number; key(i: number): string | null } | null | undefined,
  except: readonly string[] = [],
): boolean {
  if (!storage) return false;
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && isPersonalStorageKey(k) && !except.includes(k)) return false;
  }
  return true;
}

/** Await real IndexedDB deletion (v1.24). Blocked, errored or
 *  timed-out deletion resolves false — it must never be reported
 *  as a successful privacy wipe. */
export function deleteDatabaseVerified(
  factory: Pick<IDBFactory, 'deleteDatabase'>,
  name: string,
  timeoutMs = 5000,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    try {
      const req = factory.deleteDatabase(name);
      req.onsuccess = () => done(true);
      req.onerror = () => done(false);
      req.onblocked = () => done(false);
    } catch {
      done(false);
    }
  });
}
