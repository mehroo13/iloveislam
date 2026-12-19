// app/hifz/components/tafsir-offline-hook.ts — v1.35 shared explicit
// offline-save for tafsir (used by TafsirBlock and the TafsirCompare
// Saved tab, so both report progress identically).
//
// Contract: downloads ONLY on an explicit tap (never auto), bounded
// concurrency, already-saved ayahs skipped (resume), progress counts
// VERIFIED persisted passages only, cancel keeps partial progress,
// storage failure is reported, never claimed as success. Texts land
// in IndexedDB (lib/tafsir-idb.ts) with the legacy localStorage store
// as fallback. Leaving the screen cancels in-flight work.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { API, TAFSIRS } from '../../quran/lib';
import { fetchValidatedTafsir, TAFSIR_LANGUAGE_IDS } from '../lib/tafsir';
import { fetchBounded } from '../lib/tafsir-study';
import { offlineVerseKeys, writeOfflineBatch, offlineTotalCount } from '../lib/tafsir-idb';
import { useT } from '../lib/i18n';

export interface TafsirSaveState {
  saving: boolean;
  /** Human progress / result line, '' when idle with nothing to say. */
  message: string;
  saved: number;
  required: number;
  complete: boolean;
  failed: boolean;
}

const IDLE: TafsirSaveState = { saving: false, message: '', saved: 0, required: 0, complete: false, failed: false };

export function useTafsirOfflineSave(tafsirId: number) {
  const t = useT();
  const [state, setState] = useState<TafsirSaveState>(IDLE);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => { abortRef.current?.abort(); }, []);
  // A source change cancels a running save for the old source: its
  // progress line must never be read as the new source's.
  useEffect(() => { abortRef.current?.abort(); setState(IDLE); }, [tafsirId]);

  const cancel = useCallback(() => { abortRef.current?.abort(); }, []);

  const save = useCallback(
    async (keys: string[], label: string) => {
      if (abortRef.current || keys.length === 0) return;
      const controller = new AbortController();
      abortRef.current = controller;
      const required = keys.length;
      const lang = TAFSIRS.find((x) => x.id === tafsirId)?.lang;
      const expectedLanguageId = lang ? TAFSIR_LANGUAGE_IDS[lang] : undefined;
      let storageFailed = false;
      const fetched = new Map<string, string>();
      try {
        const already = new Set(await offlineVerseKeys(tafsirId));
        const missing = keys.filter((k) => !already.has(k));
        let verifiedSaved = required - missing.length;
        const report = (failed = false) =>
          setState({
            saving: !controller.signal.aborted && verifiedSaved < required,
            message: `${label} · ${verifiedSaved}/${required}${verifiedSaved === required ? ' ✓' : ''}`,
            saved: verifiedSaved,
            required,
            complete: verifiedSaved === required,
            failed,
          });
        report();
        const persistFetched = async (): Promise<boolean> => {
          if (fetched.size === 0) return true;
          const batch = [...fetched.entries()].map(([verseKey, text]) => ({ verseKey, text }));
          if (!(await writeOfflineBatch(tafsirId, batch))) return false;
          verifiedSaved += batch.length;
          fetched.clear();
          return true;
        };
        if (missing.length > 0) {
          let sincePersist = 0;
          await fetchBounded(
            missing,
            4,
            async (k, signal) => {
              const text = (
                await fetchValidatedTafsir(API, tafsirId, k, { signal, expectedLanguageId })
              ).text;
              if (!text.trim()) throw new Error('empty tafsir text');
              fetched.set(k, text);
              if (++sincePersist >= 25) {
                sincePersist = 0;
                if (!(await persistFetched())) { storageFailed = true; controller.abort(); }
              }
              report();
              return text;
            },
            undefined,
            controller.signal,
          );
        }
        if (!(await persistFetched())) storageFailed = true;
        // Final count re-read from storage — the honest number.
        const nowSaved = new Set(await offlineVerseKeys(tafsirId));
        verifiedSaved = keys.filter((k) => nowSaved.has(k)).length;
        const total = await offlineTotalCount();
        if (storageFailed) {
          setState({
            saving: false,
            message: `${t('tafsir.failed')} · ${verifiedSaved}/${required}`,
            saved: verifiedSaved, required, complete: false, failed: true,
          });
        } else {
          setState({
            saving: false,
            message: `${label} · ${verifiedSaved}/${required}${verifiedSaved === required ? ' ✓' : ''} · ${total}`,
            saved: verifiedSaved, required, complete: verifiedSaved === required, failed: false,
          });
        }
      } catch {
        setState((s) => ({ ...s, saving: false, failed: true, message: t('tafsir.failed') }));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setState((s) => ({ ...s, saving: false }));
      }
    },
    [tafsirId, t],
  );

  return { ...state, save, cancel };
}
