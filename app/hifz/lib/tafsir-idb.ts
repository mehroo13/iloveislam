// app/hifz/lib/tafsir-idb.ts — v1.35 IndexedDB store for downloaded
// tafsir texts, with a reversible migration from the localStorage
// study store (lib/tafsir-study.ts).
//
// Why: a whole-tafsir download is 6,236 passages — far beyond the
// ~5 MB localStorage quota, so whole downloads silently failed at the
// quota wall. IndexedDB holds them comfortably. Bookmarks and notes
// stay in localStorage (tiny, and other screens read them sync).
//
// Migration contract (reversible, loss-free):
//  1. Copy every legacy `offline` entry into IDB.
//  2. Verify: IDB now holds at least every copied key with same text.
//  3. Only then clear `offline` from the legacy store (bookmarks and
//     notes untouched), recording a meta flag.
//  If any step fails, the legacy store is left exactly as it was and
//  reads keep falling back to it. rollbackTafsirIdbMigration() copies
//  IDB texts back into the legacy store and clears the flag, so the
//  migration can be undone wholesale. Nothing is ever auto-downloaded:
//  this module only moves texts the user already explicitly saved.
//
// Every operation degrades to the legacy localStorage store when IDB
// is unavailable (old WebView, private mode, quota), so callers have
// one API: readOfflineText / writeOfflineBatch / offlineKeysFor /
// deleteOfflinePrefix. The storage adapter is injectable for tests.

import { TAFSIR_IDENTITY_VERSION } from './tafsir';
import {
  loadTafsirStudy,
  saveTafsirStudy,
  type TafsirStudyStore,
} from './tafsir-study';

export const TAFSIR_IDB_NAME = 'ili-tafsir';
export const TAFSIR_IDB_VERSION = 1;
const OFFLINE_STORE = 'offline';
const META_STORE = 'meta';
const MIGRATED_FLAG = 'migratedFromLocalStorageV1';

export interface OfflineEntry {
  /** `${tafsirId}:${verseKey}` — same key shape as the legacy store. */
  key: string;
  text: string;
  savedAt: number;
  version: number;
}

/** Minimal adapter the migration + fallbacks run against. The real
 *  implementation is IndexedDB; tests inject an in-memory fake. */
export interface TafsirOfflineAdapter {
  get(key: string): Promise<OfflineEntry | null>;
  putBatch(entries: OfflineEntry[]): Promise<void>;
  keys(prefix: string): Promise<string[]>;
  deletePrefix(prefix: string): Promise<number>;
  getMeta(flag: string): Promise<boolean>;
  setMeta(flag: string, value: boolean): Promise<void>;
}

/* ---------------- real IndexedDB adapter ---------------- */

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'));
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(TAFSIR_IDB_NAME, TAFSIR_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORE)) db.createObjectStore(OFFLINE_STORE, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error ?? new Error('IndexedDB open failed')); };
    req.onblocked = () => { dbPromise = null; reject(new Error('IndexedDB blocked')); };
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
        t.onerror = () => reject(t.error ?? new Error('IndexedDB transaction failed'));
      }),
  );
}

export const indexedDbAdapter: TafsirOfflineAdapter = {
  async get(key) {
    const hit = await tx<OfflineEntry | undefined>(OFFLINE_STORE, 'readonly', (s) => s.get(key));
    return hit && typeof hit.text === 'string' ? hit : null;
  },
  async putBatch(entries) {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(OFFLINE_STORE, 'readwrite');
      const store = t.objectStore(OFFLINE_STORE);
      for (const e of entries) store.put(e);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error ?? new Error('IndexedDB write failed'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB write aborted'));
    });
  },
  async keys(prefix) {
    const all = await tx<IDBValidKey[]>(OFFLINE_STORE, 'readonly', (s) =>
      s.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}￿`)),
    );
    return all.filter((k): k is string => typeof k === 'string');
  },
  async deletePrefix(prefix) {
    const keys = await this.keys(prefix);
    if (keys.length === 0) return 0;
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(OFFLINE_STORE, 'readwrite');
      const store = t.objectStore(OFFLINE_STORE);
      for (const k of keys) store.delete(k);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error ?? new Error('IndexedDB delete failed'));
    });
    return keys.length;
  },
  async getMeta(flag) {
    const v = await tx<unknown>(META_STORE, 'readonly', (s) => s.get(flag));
    return v === true;
  },
  async setMeta(flag, value) {
    await tx(META_STORE, 'readwrite', (s) => s.put(value, flag));
  },
};

export function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

/* ---------------- migration (pure logic, injectable) ---------------- */

export interface MigrationDeps {
  adapter: TafsirOfflineAdapter;
  loadLegacy: () => TafsirStudyStore;
  saveLegacy: (s: TafsirStudyStore) => boolean;
  now?: () => number;
}

export interface MigrationResult {
  status: 'migrated' | 'already' | 'nothing' | 'failed';
  copied: number;
  /** Legacy entries preserved either way (bookmarks/notes always). */
  bookmarks: number;
  notes: number;
}

/**
 * Move legacy offline texts into the adapter. Loss-free: the legacy
 * `offline` map is cleared ONLY after every entry is verified present
 * in the adapter with identical text. On any failure the legacy store
 * is untouched. Bookmarks/notes are never modified.
 */
export async function migrateTafsirOfflineToIdb(deps: MigrationDeps): Promise<MigrationResult> {
  const legacy = deps.loadLegacy();
  const base = { bookmarks: legacy.bookmarks.length, notes: Object.keys(legacy.notes).length };
  try {
    if (await deps.adapter.getMeta(MIGRATED_FLAG)) return { status: 'already', copied: 0, ...base };
    const entries: OfflineEntry[] = Object.entries(legacy.offline)
      .filter(([, text]) => typeof text === 'string' && text.trim().length > 0)
      .map(([key, text]) => ({ key, text, savedAt: (deps.now ?? Date.now)(), version: TAFSIR_IDENTITY_VERSION }));
    if (entries.length === 0) {
      await deps.adapter.setMeta(MIGRATED_FLAG, true);
      return { status: 'nothing', copied: 0, ...base };
    }
    // Copy in batches so one giant transaction cannot stall the UI.
    for (let i = 0; i < entries.length; i += 250) {
      await deps.adapter.putBatch(entries.slice(i, i + 250));
    }
    // Verify before touching the legacy store.
    for (const e of entries) {
      const hit = await deps.adapter.get(e.key);
      if (!hit || hit.text !== e.text) return { status: 'failed', copied: 0, ...base };
    }
    await deps.adapter.setMeta(MIGRATED_FLAG, true);
    const cleared: TafsirStudyStore = { ...deps.loadLegacy(), offline: {} };
    if (!deps.saveLegacy(cleared)) {
      // IDB has the texts and reads prefer IDB; a stale legacy copy is
      // harmless duplication, not loss. Report migrated.
      return { status: 'migrated', copied: entries.length, ...base };
    }
    return { status: 'migrated', copied: entries.length, ...base };
  } catch {
    return { status: 'failed', copied: 0, ...base };
  }
}

/** Undo the migration: copy IDB texts back into the legacy store and
 *  clear the flag. IDB entries are kept (deleting the only other copy
 *  during a rollback would risk loss if the legacy write fails). */
export async function rollbackTafsirIdbMigration(deps: MigrationDeps): Promise<MigrationResult> {
  const legacy = deps.loadLegacy();
  const base = { bookmarks: legacy.bookmarks.length, notes: Object.keys(legacy.notes).length };
  try {
    const keys = await deps.adapter.keys('');
    const offline: Record<string, string> = { ...legacy.offline };
    let copied = 0;
    for (const k of keys) {
      const hit = await deps.adapter.get(k);
      if (hit && hit.text.trim()) { offline[k] = hit.text; copied++; }
    }
    if (!deps.saveLegacy({ ...legacy, offline })) return { status: 'failed', copied: 0, ...base };
    await deps.adapter.setMeta(MIGRATED_FLAG, false);
    return { status: 'migrated', copied, ...base };
  } catch {
    return { status: 'failed', copied: 0, ...base };
  }
}

/* ---------------- unified read/write (IDB first, legacy fallback) --- */

let migrationStarted: Promise<MigrationResult> | null = null;

/** Run the one-time migration (memoised). Safe to call on every open;
 *  resolves 'failed'/'nothing' without throwing when IDB is absent. */
export function ensureTafsirIdbMigration(): Promise<MigrationResult> {
  migrationStarted ??= (async () => {
    const legacy = loadTafsirStudy();
    const base = { bookmarks: legacy.bookmarks.length, notes: Object.keys(legacy.notes).length };
    if (!idbAvailable()) return { status: 'failed' as const, copied: 0, ...base };
    return migrateTafsirOfflineToIdb({
      adapter: indexedDbAdapter,
      loadLegacy: loadTafsirStudy,
      saveLegacy: saveTafsirStudy,
    });
  })();
  return migrationStarted;
}

/** Offline text for one ayah, or null. IDB first, legacy fallback —
 *  a passage saved before the migration (or when IDB is unavailable)
 *  is still found. Empty text never counts as saved. */
export async function readOfflineText(tafsirId: number, verseKey: string): Promise<string | null> {
  const key = `${tafsirId}:${verseKey}`;
  if (idbAvailable()) {
    try {
      const hit = await indexedDbAdapter.get(key);
      if (hit && hit.text.trim()) return hit.text;
    } catch { /* fall through to legacy */ }
  }
  const legacy = loadTafsirStudy().offline[key];
  return typeof legacy === 'string' && legacy.trim() ? legacy : null;
}

/** Persist downloaded passages. Returns true only when the write
 *  landed (IDB, or legacy when IDB is unavailable/fails). */
export async function writeOfflineBatch(
  tafsirId: number,
  entries: { verseKey: string; text: string }[],
): Promise<boolean> {
  const clean = entries.filter((e) => e.text.trim().length > 0);
  if (clean.length === 0) return true;
  if (idbAvailable()) {
    try {
      await ensureTafsirIdbMigration();
      await indexedDbAdapter.putBatch(
        clean.map((e) => ({
          key: `${tafsirId}:${e.verseKey}`,
          text: e.text,
          savedAt: Date.now(),
          version: TAFSIR_IDENTITY_VERSION,
        })),
      );
      return true;
    } catch { /* fall through to legacy */ }
  }
  const store = loadTafsirStudy();
  for (const e of clean) store.offline[`${tafsirId}:${e.verseKey}`] = e.text;
  return saveTafsirStudy(store);
}

/** Verse keys saved offline for one source (union of IDB + legacy,
 *  deduped) — the resume/completeness set. */
export async function offlineVerseKeys(tafsirId: number): Promise<string[]> {
  const prefix = `${tafsirId}:`;
  const keys = new Set<string>();
  if (idbAvailable()) {
    try {
      for (const k of await indexedDbAdapter.keys(prefix)) keys.add(k.slice(prefix.length));
    } catch { /* legacy only */ }
  }
  for (const [k, v] of Object.entries(loadTafsirStudy().offline)) {
    if (k.startsWith(prefix) && typeof v === 'string' && v.trim()) keys.add(k.slice(prefix.length));
  }
  return [...keys];
}

/** Delete saved passages under a prefix (`${id}:` whole source, or
 *  `${id}:${surah}:` one surah) from both stores. Returns count. */
export async function deleteOfflinePrefix(prefix: string): Promise<number> {
  let removed = 0;
  if (idbAvailable()) {
    try { removed += await indexedDbAdapter.deletePrefix(prefix); } catch { /* legacy below */ }
  }
  const store = loadTafsirStudy();
  let legacyRemoved = 0;
  for (const k of Object.keys(store.offline)) {
    if (k.startsWith(prefix)) { delete store.offline[k]; legacyRemoved++; }
  }
  if (legacyRemoved > 0 && saveTafsirStudy(store)) removed += legacyRemoved;
  return removed;
}

/** Total saved passages across all sources (both stores, deduped). */
export async function offlineTotalCount(): Promise<number> {
  const keys = new Set<string>();
  if (idbAvailable()) {
    try {
      for (const k of await indexedDbAdapter.keys('')) keys.add(k);
    } catch { /* legacy only */ }
  }
  for (const [k, v] of Object.entries(loadTafsirStudy().offline)) {
    if (typeof v === 'string' && v.trim()) keys.add(k);
  }
  return keys.size;
}
