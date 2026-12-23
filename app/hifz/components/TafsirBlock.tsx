// app/hifz/components/TafsirBlock.tsx — lazy per-ayah tafsir (inline,
// Tafsir view mode on surah/ayah pages).
// CRITICAL (commit 12a3449): tafsir blocks render ONLY in Tafsir view mode.
// This component is only ever mounted when viewMode === 'tafsir' — callers
// must not mount it in other modes. Loads on scroll-into-view like the reader.
// tafsirId defaults to Ibn Kathir (Abridged, 169); any id from TAFSIRS works.
// Callers pass key={`${verseKey}:${tafsirId}`} so a tafsir change remounts
// with fresh state; the request gate below also cancels if the id changes
// while mounted.
//
// v1.35: commentary text comes FIRST (the old block put a wall of
// controls above/below it and the compare text under everything);
// study controls collapse under a details row below the text, and
// Compare opens the dedicated TafsirCompare view (Read/Compare/Saved)
// instead of appending a second passage inline. Responses are
// identity-validated (resource + language + ayah, group range
// labelled), HTML-stripped, and offline copies come from IndexedDB
// with the legacy store as fallback — see lib/tafsir.ts,
// lib/tafsir-idb.ts, components/TafsirCompare.tsx.
'use client';

import {V150} from '../lib/study150';
import {jsx as jsx150} from 'react/jsx-runtime';
import { useCallback, useEffect, useRef, useState } from 'react';
import { API, TAFSIR_ID, TAFSIRS, TAFSIR_NAME, tafsirLangDir, tafsirLangTag } from '../../quran/lib';
import {
  fetchValidatedTafsir,
  tafsirRangeLabel,
  TafsirRequestGate,
  TAFSIR_LANGUAGE_IDS,
} from '../lib/tafsir';
import {
  estimateTafsirBytes,
  loadTafsirStudy,
  saveTafsirStudy,
  setNote,
  toggleBookmark,
  wifiGate,
} from '../lib/tafsir-study';
import {
  deleteOfflinePrefix,
  ensureTafsirIdbMigration,
  offlineTotalCount,
  readOfflineText,
} from '../lib/tafsir-idb';
import { readDownloadOver } from '../lib/download-network';
import { getSurahById } from '../surahs';
import { useT } from '../lib/i18n';
import TafsirCompare from './TafsirCompare';
import { useTafsirOfflineSave } from './tafsir-offline-hook';

interface BlockState {
  status: 'idle' | 'loading' | 'ready' | 'error' | 'none';
  text: string;
  verseKeys: string[];
  offline: boolean;
}

export default function TafsirBlock({ verseKey, tafsirId = TAFSIR_ID }: { verseKey: string; tafsirId?: number }) {
  const t = useT();
  const tt = useCallback(
    (key: string, fallback: string) => {
      const v = t(key);
      return v === key ? fallback : v;
    },
    [t],
  );
  const meta = TAFSIRS.find((x) => x.id === tafsirId);
  const name = meta?.name ?? TAFSIR_NAME;
  const ref = useRef<HTMLDivElement | null>(null);
  const gateRef = useRef(new TafsirRequestGate());
  const [state, setState] = useState<BlockState>({ status: 'idle', text: '', verseKeys: [], offline: false });
  const [expanded, setExpanded] = useState(false);
  const [fontPx, setFontPx] = useState(16);
  const [compareOpen, setCompareOpen] = useState(false);
  const [note, setNoteText] = useState(() => {
    try { return loadTafsirStudy().notes[`${tafsirId}:${verseKey}`] ?? ''; } catch { return ''; }
  });
  const [bookmarked, setBookmarked] = useState<boolean>(() => {
    try { return loadTafsirStudy().bookmarks.includes(`${tafsirId}:${verseKey}`); } catch { return false; }
  });
  const [library, setLibrary] = useState<string[]>(() => {
    try { return loadTafsirStudy().bookmarks; } catch { return []; }
  });
  const [studyMsg, setStudyMsg] = useState('');
  const save = useTafsirOfflineSave(tafsirId);

  const persistStudy = useCallback(
    (store: ReturnType<typeof loadTafsirStudy>, okMsg: string): boolean => {
      const ok = saveTafsirStudy(store);
      setStudyMsg(ok ? okMsg : t('tafsir.failed'));
      return ok;
    },
    [t],
  );

  const load = useCallback(
    async (force = false) => {
      const token = gateRef.current.begin(); // cancels any stale load
      setState({ status: 'loading', text: '', verseKeys: [], offline: false });
      try {
        if (!force) {
          const offlineText = await readOfflineText(tafsirId, verseKey);
          if (!token.isCurrent()) return;
          if (offlineText && V150.usable(tafsirId,offlineText)) {
            setState({ status: 'ready', text: offlineText, verseKeys: [verseKey], offline: true });
            return;
          }
        }
        const v = await fetchValidatedTafsir(API, tafsirId, verseKey, {
          signal: token.signal,
          expectedLanguageId: meta?.lang ? TAFSIR_LANGUAGE_IDS[meta.lang] : undefined,
          force,
        });
        if (!token.isCurrent()) return;
        setState({
          status: v.text.trim() ? 'ready' : 'none',
          text: v.text,
          verseKeys: v.verseKeys,
          offline: false,
        });
      } catch (err) {
        if (!token.isCurrent() || (err as Error)?.name === 'AbortError') return;
        setState({ status: 'error', text: '', verseKeys: [], offline: false });
      }
    },
    [verseKey, tafsirId, meta?.lang],
  );

  useEffect(() => {
    void ensureTafsirIdbMigration();
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void load();
          obs.disconnect();
        }
      },
      { rootMargin: '800px' },
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
      gateRef.current.cancel(); // unmount/change: late results never land
    };
  }, [load]);

  const range = state.verseKeys.length > 1 ? tafsirRangeLabel(state.verseKeys) : '';
  const long = state.text.length > 1000;

  return (
    <div
      ref={ref}
      data-tafsir
      className="mt-4 rounded-2xl border p-4"
      style={{ background: 'var(--t-card-bg)', borderColor: 'var(--t-card-border)', color: 'var(--t-ink)' }}
    >
      <p className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--t-accent-text)' }}>
        {name} · {meta?.lang}
        {range && (
          <span data-tafsir-range>
            {' · '}{tt('tafsir.covers', 'Commentary on {range}').replace('{range}', range)}
          </span>
        )}
        {state.offline && state.status === 'ready' && <> · {tt('tafsir.offlineCopy', 'Saved offline')}</>}
      </p>

      {(state.status === 'loading' || state.status === 'idle') && (
        <p className="mt-2 text-sm" role="status">{t('tafsir.loading')}</p>
      )}
      {state.status === 'none' && <p className="mt-2 text-sm">{t('tafsir.none')}</p>}
      {state.status === 'error' && (
        <div className="mt-2">
          <p className="text-sm" role="alert" style={{ color: 'var(--reader-danger,#b91c1c)' }}>
            {typeof navigator !== 'undefined' && !navigator.onLine
              ? tt('tafsir.offlineNoText', 'You are offline and this commentary is not saved on this device.')
              : t('tafsir.failed')}
          </p>
          <button
            type="button"
            onClick={() => void load(true)}
            className="ili-tafsir-btn mt-2 min-h-12 min-w-12"
          >
            {t('common.retry')}
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <div
          lang={tafsirLangTag(tafsirId)}
          dir={tafsirLangDir(tafsirId)}
          translate="no"
          data-tafsir-text
          className="mt-2 whitespace-pre-line break-words"
          style={{
            fontSize: fontPx,
            lineHeight: tafsirLangDir(tafsirId) === 'rtl' ? 2 : 1.72,
            userSelect: 'text',
            unicodeBidi: 'plaintext',
          }}
        >
          {V150.english(jsx150,tafsirId,long && !expanded ? `${state.text.slice(0, 1000)}…` : state.text,state.text)}
        </div>
      )}

      {state.status === 'ready' && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {long && (
            <button
              type="button"
              className="ili-tafsir-btn"
              aria-expanded={expanded}
              onClick={() => setExpanded((e) => !e)}
            >
              {expanded ? tt('tafsir.showLess', 'Show less') : tt('tafsir.showFull', 'Show full commentary')}
            </button>
          )}
          <button
            type="button"
            className="ili-tafsir-btn"
            aria-label={t('tafsir.fontSmaller')}
            disabled={fontPx <= 14}
            style={{ opacity: fontPx <= 14 ? 0.65 : 1 }}
            onClick={() => setFontPx(Math.max(14, fontPx - 1))}
          >
            A−
          </button>
          <button
            type="button"
            className="ili-tafsir-btn"
            aria-label={t('tafsir.fontLarger')}
            disabled={fontPx >= 30}
            style={{ opacity: fontPx >= 30 ? 0.65 : 1 }}
            onClick={() => setFontPx(Math.min(30, fontPx + 1))}
          >
            A+
          </button>
          <button type="button" className="ili-tafsir-btn" onClick={() => setCompareOpen(true)}>
            {t('studio.compare')}
          </button>
          <button
            type="button"
            className="ili-tafsir-btn"
            aria-pressed={bookmarked}
            onClick={() => {
              const store = toggleBookmark(loadTafsirStudy(), `${tafsirId}:${verseKey}`);
              if (!persistStudy(store, t('studio.bookmark'))) return;
              setBookmarked(store.bookmarks.includes(`${tafsirId}:${verseKey}`));
              setLibrary(store.bookmarks);
            }}
          >
            {t('studio.bookmark')}{bookmarked ? ' ✓' : ''}
          </button>
        </div>
      )}

      {state.status === 'ready' && (
        <details className="mt-2">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">
            {tt('tafsir.saved', 'Saved')} · {tt('tafsir.offlineCopy', 'Saved offline')}
          </summary>
          <div className="grid gap-2 pb-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="ili-tafsir-btn"
                disabled={save.saving}
                onClick={() => {
                  const [surah] = verseKey.split(':').map(Number);
                  const count = getSurahById(surah)?.ayahCount ?? 0;
                  const gate = wifiGate(
                    readDownloadOver(),
                    null,
                    (navigator as { connection?: { saveData?: boolean } }).connection?.saveData,
                  );
                  if (gate !== 'allow' && !window.confirm(`${t('studio.tafsirOffline')} · ~${Math.round(estimateTafsirBytes(count) / 1024)} KB`)) return;
                  void save.save(
                    Array.from({ length: count }, (_, i) => `${surah}:${i + 1}`),
                    t('studio.tafsirOffline'),
                  );
                }}
              >
                {t('studio.tafsirOffline')}
              </button>
              <button
                type="button"
                className="ili-tafsir-btn"
                disabled={save.saving}
                onClick={() => {
                  const gate = wifiGate(
                    readDownloadOver(),
                    null,
                    (navigator as { connection?: { saveData?: boolean } }).connection?.saveData,
                  );
                  if (!window.confirm(`${t('studio.tafsirWhole')} · 6236 · ~${Math.round(estimateTafsirBytes(6236) / 1024 / 1024)} MB`)) return;
                  if (gate !== 'allow' && !window.confirm(t('studio.tafsirOffline'))) return;
                  const keys: string[] = [];
                  for (let surah = 1; surah <= 114; surah++) {
                    const c = getSurahById(surah)?.ayahCount ?? 0;
                    for (let a = 1; a <= c; a++) keys.push(`${surah}:${a}`);
                  }
                  void save.save(keys, t('studio.tafsirWhole'));
                }}
              >
                {t('studio.tafsirWhole')}
              </button>
              {save.saving && (
                <button type="button" className="ili-tafsir-btn" onClick={save.cancel}>
                  {t('common.cancel')}
                </button>
              )}
              <button
                type="button"
                className="ili-tafsir-btn"
                disabled={save.saving}
                onClick={async () => {
                  await deleteOfflinePrefix(`${tafsirId}:${verseKey.split(':')[0]}:`);
                  setStudyMsg(`${await offlineTotalCount()}`);
                }}
              >
                {t('common.clear')}
              </button>
              <button
                type="button"
                className="ili-tafsir-btn"
                disabled={save.saving}
                onClick={async () => {
                  await deleteOfflinePrefix(`${tafsirId}:`);
                  setStudyMsg(`${await offlineTotalCount()}`);
                }}
              >
                {t('studio.tafsirRemoveWhole')}
              </button>
            </div>
            <label className="grid gap-1 text-sm font-semibold">
              {t('studio.bookmarkNote')}
              <textarea
                value={note}
                onChange={(e) => setNoteText(e.target.value)}
                rows={2}
                className="min-h-12 rounded-xl border px-3 py-2 text-base font-normal"
                style={{ borderColor: 'var(--t-card-border)', background: 'var(--t-page)', color: 'var(--t-ink)' }}
                onFocus={(e) => {
                  const el = e.currentTarget;
                  setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
                }}
              />
            </label>
            <button
              type="button"
              className="ili-tafsir-btn justify-self-start"
              onClick={() => persistStudy(setNote(loadTafsirStudy(), `${tafsirId}:${verseKey}`, note), t('studio.noteSave'))}
            >
              {t('studio.noteSave')}
            </button>
            {(save.message || studyMsg) && (
              <output className="text-sm font-semibold" role="status">{save.message || studyMsg}</output>
            )}
            {library.length > 0 && (
              <div className="text-sm">
                <strong>{t('studio.tafsirLibrary')}</strong>
                <ul>{library.map((k) => (<li key={k}>{k}</li>))}</ul>
              </div>
            )}
          </div>
        </details>
      )}

      {compareOpen && (
        <TafsirCompare
          verseKey={verseKey}
          initialTafsirId={tafsirId}
          initialMode="compare"
          onClose={() => setCompareOpen(false)}
        />
      )}
    </div>
  );
}
