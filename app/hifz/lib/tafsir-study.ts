// v1.30 tafsir study: offline packs (bounded concurrency), compare,
// bookmark/note/library. Pure helpers + localStorage store.
//
// v1.33: the `offline` store below holds ONLY explicitly saved tafsir
// ("Save this surah" / "Save entire Tafsir" in TafsirBlock). Reading a
// passage never writes here — the recent-passage cache is the separate
// in-memory map in lib/tafsir.ts and is not persisted. Explicit saves
// are therefore never capped or evicted by this module: a whole-tafsir
// save is complete only at all 6,236 ayahs, and silently dropping
// entries to bound the store would break that promise. Storage-full
// failures are reported by saveTafsirStudy's boolean instead.
export async function fetchBounded<T>(
  items: string[],
  limit: number,
  fn: (item: string, signal?: AbortSignal) => Promise<T>,
  onProgress?: (done: number, total: number, succeeded: number) => void,
  signal?: AbortSignal,
): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  let i = 0, done = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    // Cancellation stops new work starting; items already in flight
    // finish (fn receives the signal so it may abort sooner) and
    // their results are kept, so a cancelled save can persist the
    // partial progress and a later resume only fetches the rest.
    while (i < items.length && !signal?.aborted) {
      const item = items[i++];
      try { out.set(item, await fn(item, signal)); } catch {}
      done++;
      onProgress?.(done, items.length, out.size);
    }
  });
  await Promise.all(workers);
  return out;
}
export function estimateTafsirBytes(ayahCount: number, avgChars = 1200) { return ayahCount * avgChars * 2; }
export function wifiGate(pref: 'wifi' | 'any', metered: boolean | null, saveData?: boolean): 'allow' | 'prompt' | 'block' {
  if (saveData) return 'prompt';
  if (pref === 'any') return 'allow';
  // Only KNOWN-metered prompts. Callers on the web pass null
  // (browsers cannot report Wi-Fi vs mobile — see
  // download-network.ts); unknown must not false-gate Wi-Fi.
  if (metered === true) return 'prompt';
  return 'allow';
}
export interface TafsirStudyStore { offline: Record<string, string>; bookmarks: string[]; notes: Record<string, string> }
export const TAFSIR_STUDY_KEY = 'ili_tafsir_study_v1';
export function loadTafsirStudy(storage: { getItem(k: string): string | null } | null = typeof localStorage !== 'undefined' ? localStorage : null): TafsirStudyStore {
  try { const o = JSON.parse(storage?.getItem(TAFSIR_STUDY_KEY) ?? '{}'); return { offline: o.offline ?? {}, bookmarks: o.bookmarks ?? [], notes: o.notes ?? {} }; } catch { return { offline: {}, bookmarks: [], notes: {} }; }
}
/** Persist the store. Returns false when there is no storage or the
 *  write throws (e.g. quota exceeded) so callers can say so honestly
 *  instead of claiming a save that never landed. */
export function saveTafsirStudy(s: TafsirStudyStore, storage: { setItem(k: string, v: string): void } | null = typeof localStorage !== 'undefined' ? localStorage : null): boolean {
  if (!storage) return false;
  try { storage.setItem(TAFSIR_STUDY_KEY, JSON.stringify(s)); return true; } catch { return false; }
}
/** A saved entry counts only when it holds real text — an empty or
 *  whitespace value is not a verified save and must be refetched. */
function hasSavedText(s: TafsirStudyStore, key: string): boolean {
  const v = s.offline[key];
  return typeof v === 'string' && v.trim().length > 0;
}
/** Verse keys from `keys` not yet saved for this tafsir source —
 *  the resume set: already-saved keys are skipped, never refetched. */
export function missingTafsirKeys(s: TafsirStudyStore, tafsirId: number, keys: string[]): string[] {
  return keys.filter((k) => !hasSavedText(s, `${tafsirId}:${k}`));
}
/** Verified saved count for one tafsir source. With `keys`, only
 *  those verse keys count (e.g. one surah); without, every saved
 *  entry for the source counts. Other sources never count. */
export function countByTafsir(s: TafsirStudyStore, tafsirId: number, keys?: string[]): number {
  if (keys) return keys.length - missingTafsirKeys(s, tafsirId, keys).length;
  const prefix = `${tafsirId}:`;
  return Object.keys(s.offline).filter((k) => k.startsWith(prefix) && hasSavedText(s, k)).length;
}
/** Completeness against an explicit required set (a surah's ayahs,
 *  or all 6,236). Complete only when every required key is saved. */
export function tafsirCompleteness(s: TafsirStudyStore, tafsirId: number, requiredKeys: string[]): { saved: number; required: number; complete: boolean } {
  const saved = countByTafsir(s, tafsirId, requiredKeys);
  return { saved, required: requiredKeys.length, complete: requiredKeys.length > 0 && saved === requiredKeys.length };
}
export function toggleBookmark(s: TafsirStudyStore, key: string): TafsirStudyStore {
  return { ...s, bookmarks: s.bookmarks.includes(key) ? s.bookmarks.filter((k) => k !== key) : [...s.bookmarks, key] };
}
export function setNote(s: TafsirStudyStore, key: string, note: string): TafsirStudyStore {
  const notes = { ...s.notes }; if (note.trim()) notes[key] = note; else delete notes[key]; return { ...s, notes };
}
export function libraryCount(s: TafsirStudyStore) { return Object.keys(s.offline).length; }
export function removeOffline(s: TafsirStudyStore, prefix: string): TafsirStudyStore {
  const offline = { ...s.offline }; for (const k of Object.keys(offline)) if (k.startsWith(prefix)) delete offline[k]; return { ...s, offline };
}
