// app/hifz/components/TafsirCompare.tsx — v1.35 dedicated tafsir
// Read / Compare / Saved view.
//
// Replaces the old sheet, where the commentary began ~771px down a
// 375×812 screen (title + selector + a block whose controls sat above
// its text). Here the chrome is compact and sticky (title/close, mode
// tabs, source pickers ≈ 150px) and the commentary itself starts in
// the first viewport; secondary actions live below the text or in
// the Saved tab.
//
// Identity rules (lib/tafsir.ts): every passage is validated against
// the requested surah/ayah + resource id + language before it renders;
// group commentary is labelled with its full range; changing a source
// clears that slot immediately and aborts its in-flight request, and
// a per-slot sequence gate means a stale response can never land.
// One slot failing never touches the other. Text is the published
// commentary only — never AI-generated or summarised — rendered as
// plain text after HTML stripping.
//
// The reader stays mounted beneath this overlay, so opening/closing
// preserves the exact mushaf position, zoom, mode, hide state and
// edition. Back closes this first (ReaderScreen's layer handler).
// Overscroll is contained so scrolling here never chains to the page.
'use client';
import * as React151 from 'react';
import {Study151} from '../lib/study151';


import {V150} from '../lib/study150';
import {jsx as jsx150} from 'react/jsx-runtime';
import { useCallback, useEffect, useRef, useState } from 'react';
import { API, TAFSIRS, TRANSLATIONS, groupByLanguage, stripHtml, tafsirLangDir, tafsirLangTag, translationLangDir, translationLangTag } from '../../quran/lib';
import {
  fetchValidatedTafsir,
  parseVerseKey,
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
  offlineVerseKeys,
  readOfflineText,
} from '../lib/tafsir-idb';
import { readDownloadOver } from '../lib/download-network';
import { ALL_SURAHS, getSurahById } from '../surahs';
import { useT } from '../lib/i18n';
import { useTafsirOfflineSave } from './tafsir-offline-hook';
import { useModalBackHandler } from './HifzShared';

type Mode = 'read' | 'compare' | 'saved';
type Slot = 'A' | 'B';

interface SlotState {
  status: 'loading' | 'ready' | 'error' | 'none';
  text: string;
  verseKeys: string[];
  offline: boolean;
  slow: boolean;
}

const LOADING: SlotState = { status: 'loading', text: '', verseKeys: [], offline: false, slow: false };
const COMPARE_KEY = 'ili_tafsir_compare_id_v1';
const FONT_KEY = 'ili_tafsir_font_px_v1';
const TAFSIR_KEY = 'ili_hifz_tafsir_v1';

/** Arabic ayah text cache (validated by verse_key before caching). */
const arabicCache = new Map<string, string>();

async function fetchArabic(verseKey: string, signal: AbortSignal): Promise<string> {
  const hit = arabicCache.get(verseKey);
  if (hit) return hit;
  const res = await fetch(`${API}/verses/by_key/${verseKey}?fields=text_uthmani`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { verse?: { verse_key?: string; text_uthmani?: string } };
  if (data.verse?.verse_key !== verseKey || typeof data.verse.text_uthmani !== 'string') {
    throw new Error('verse response did not match the request');
  }
  arabicCache.set(verseKey, data.verse.text_uthmani);
  return data.verse.text_uthmani;
}

export default function TafsirCompare({
  verseKey,
  initialTafsirId,
  initialMode = 'read',
  onClose,
  onSelectTafsir,
  onVerseChange,
  mode: controlledMode,
  onModeChange,
  translationId,
}: {
  verseKey: string;
  initialTafsirId: number;
  initialMode?: Mode;
  /** Overlay-history sync: when set, the reader owns the mode so
   *  Back from Compare returns to Read and Forward restores it. */
  mode?: Mode;
  onModeChange?: (mode: Mode) => void;
  /** Reader's chosen translation, shown with transliteration
   *  (resource 57) — the retired secondary reader's tap-a-line
   *  panel, preserved here because a page tap is tap-to-listen. */
  translationId?: number;
  onClose: () => void;
  /** Features-directory entry: surah/ayah selector + prev/next. */
  onVerseChange?: (verseKey: string) => void;
  /** Persist source A as the reader's chosen tafsir. */
  onSelectTafsir?: (id: number) => void;
}) {
  const t = useT();
  // New v1.35 keys fall back to English until the i18n pass lands
  // them in all 13 locales — never a raw key on screen.
  const tt = useCallback(
    (key: string, fallback: string) => {
      const v = t(key);
      return v === key ? fallback : v;
    },
    [t],
  );

  const parsed = parseVerseKey(verseKey);
  const surah = parsed ? getSurahById(parsed.surah) : undefined;

  const [ownMode, setOwnMode] = useState<Mode>(initialMode);
  const mode = controlledMode ?? ownMode;
  const setMode = useCallback((m: Mode) => {
    setOwnMode(m);
    onModeChange?.(m);
  }, [onModeChange]);
  const [idA, setIdA] = useState(initialTafsirId);
  const [idB, setIdB] = useState<number>(() => {
    try {
      const stored = Number(localStorage.getItem(COMPARE_KEY) ?? '');
      if (TAFSIRS.some((x) => x.id === stored) && stored !== initialTafsirId) return stored;
    } catch { /* storage unavailable */ }
    return initialTafsirId === 169 ? 168 : 169;
  });
  const [slots, setSlots] = useState<Record<Slot, SlotState>>({ A: LOADING, B: LOADING });
  const [expanded, setExpanded] = useState<Record<Slot, boolean>>({ A: false, B: false });
  const [arabic, setArabic] = useState('');
  const [arabicOpen, setArabicOpen] = useState(false);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [fontPx, setFontPx] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(FONT_KEY) ?? '');
      if (n >= 14 && n <= 30) return n;
    } catch { /* ignore */ }
    return 17;
  });
  const [studyTick, setStudyTick] = useState(0);
  const [verseText, setVerseText] = useState<{ translation: string; transliteration: string } | null>(null);
  useEffect(() => {
    if (!translationId) return;
    let alive = true;
    setVerseText(null);
    fetch(`/api/quran/verses/by_key/${verseKey}?fields=text_uthmani&translations=${translationId},57`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data) => {
        if (!alive || data?.verse?.verse_key !== verseKey) return;
        const trs = (data?.verse?.translations ?? []) as { resource_id?: number; text?: string }[];
        setVerseText({
          translation: stripHtml(String(trs.find((x) => x.resource_id === translationId)?.text ?? '')),
          transliteration: stripHtml(String(trs.find((x) => x.resource_id === 57)?.text ?? '')),
        });
      })
      .catch(() => { /* tafsir itself still renders; no fake text */ });
    return () => { alive = false; };
  }, [verseKey, translationId]);
  const [savedCounts, setSavedCounts] = useState<Record<number, number>>({});
  const [msg, setMsg] = useState('');
  const [kbPad, setKbPad] = useState(0);

  // Android Back closes this view first, wherever it was opened from
  // (modal stack outranks page and reader handlers).
  useModalBackHandler(true, () => { onClose(); return true; });

  const gates = useRef<Record<Slot, TafsirRequestGate>>({ A: new TafsirRequestGate(), B: new TafsirRequestGate() });
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const saveA = useTafsirOfflineSave(idA);

  const nameOf = (id: number) => TAFSIRS.find((x) => x.id === id);
  const idOf = (slot: Slot) => (slot === 'A' ? idA : idB);

  /* ---- loading one slot: offline first, then validated fetch ---- */
  const loadSlot = useCallback(
    async (slot: Slot, tafsirId: number, force = false) => {
      const gate = gates.current[slot];
      const token = gate.begin(); // aborts the slot's previous request
      setSlots((s) => ({ ...s, [slot]: LOADING })); // old text cleared at once
      setExpanded((s) => ({ ...s, [slot]: false }));
      const slowTimer = setTimeout(() => {
        if (token.isCurrent()) setSlots((s) => ({ ...s, [slot]: { ...s[slot], slow: true } }));
      }, 3000);
      try {
        if (!force) {
          const offlineText = await readOfflineText(tafsirId, verseKey);
          if (!token.isCurrent()) return;
          if (offlineText && V150.usable(tafsirId,offlineText)) {
            setSlots((s) => ({
              ...s,
              [slot]: { status: 'ready', text: offlineText, verseKeys: [verseKey], offline: true, slow: false },
            }));
            return;
          }
        }
        const lang = nameOf(tafsirId)?.lang;
        const v = await fetchValidatedTafsir(API, tafsirId, verseKey, {
          signal: token.signal,
          expectedLanguageId: lang ? TAFSIR_LANGUAGE_IDS[lang] : undefined,
          force,
        });
        if (!token.isCurrent()) return; // superseded: never lands
        setSlots((s) => ({
          ...s,
          [slot]: {
            status: v.text.trim() ? 'ready' : 'none',
            text: v.text,
            verseKeys: v.verseKeys,
            offline: false,
            slow: false,
          },
        }));
      } catch (err) {
        if (!token.isCurrent() || (err as Error)?.name === 'AbortError') return;
        setSlots((s) => ({ ...s, [slot]: { status: 'error', text: '', verseKeys: [], offline: false, slow: false } }));
      } finally {
        clearTimeout(slowTimer);
      }
    },
    [verseKey],
  );

  useEffect(() => { void ensureTafsirIdbMigration(); }, []);
  const loadedBRef = useRef('');
  useEffect(() => { void loadSlot('A', idA); }, [idA, loadSlot]);
  useEffect(() => {
    if (mode !== 'compare') return;
    const key = `${idB}:${verseKey}`;
    if (loadedBRef.current === key) return; // already shown; no flicker
    loadedBRef.current = key;
    void loadSlot('B', idB);
  }, [idB, mode, loadSlot, verseKey]);
  useEffect(() => () => {
    loadedBRef.current = '';
    gates.current.A.cancel(); gates.current.B.cancel();
  }, []);

  /* Arabic ayah (identity-validated; failure just hides the line). */
  useEffect(() => {
    const c = new AbortController();
    fetchArabic(verseKey, c.signal).then(setArabic).catch(() => setArabic(''));
    return () => c.abort();
  }, [verseKey]);

  /* Online/offline state, live. */
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  /* Escape closes; focus lands on Close and returns on unmount. */
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.({ preventScroll: true });
    };
  }, [onClose]);

  /* Keyboard: pad the scroller by the occluded height so the note
   * field is never hidden behind the on-screen keyboard. */
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => setKbPad(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  /* Saved-tab counts (re-read whenever it opens or a save lands). */
  useEffect(() => {
    if (mode !== 'saved') return;
    let live = true;
    void (async () => {
      const counts: Record<number, number> = {};
      for (const x of TAFSIRS) {
        if (!live) return;
        counts[x.id] = (await offlineVerseKeys(x.id)).length;
      }
      if (live) setSavedCounts(counts);
    })();
    return () => { live = false; };
  }, [mode, studyTick, saveA.complete, saveA.saved]);

  const pickA = (id: number) => {
    if (id === idB) {
      setIdB(idA);
      try { localStorage.setItem(COMPARE_KEY, String(idA)); } catch { /* session only */ }
    }
    setIdA(id);
    if (onSelectTafsir) onSelectTafsir(id);
    else { try { localStorage.setItem(TAFSIR_KEY, String(id)); } catch { /* session only */ } }
  };
  const pickB = (id: number) => {
    if (id === idA) { pickA(idB); return; }
    setIdB(id);
    try { localStorage.setItem(COMPARE_KEY, String(id)); } catch { /* session only */ }
  };
  const setFont = (px: number) => {
    const next = Math.min(30, Math.max(14, px));
    setFontPx(next);
    try { localStorage.setItem(FONT_KEY, String(next)); } catch { /* session only */ }
  };

  const study = loadTafsirStudy();
  void studyTick;

  const persist = (store: ReturnType<typeof loadTafsirStudy>, okMsg: string) => {
    setMsg(saveTafsirStudy(store) ? okMsg : t('tafsir.failed'));
    setStudyTick((n) => n + 1);
  };

  const sourceSelect = (slot: Slot) => (
    <label className="block min-w-0 flex-1">
      <span className="sr-only">
        {slot === 'A' ? tt('tafsir.sourceA', 'Source A') : tt('tafsir.sourceB', 'Source B')}
      </span>
      <select
        value={idOf(slot)}
        onChange={(e) => (slot === 'A' ? pickA(Number(e.target.value)) : pickB(Number(e.target.value)))}
        aria-label={slot === 'A' ? tt('tafsir.sourceA', 'Source A') : tt('tafsir.sourceB', 'Source B')}
        className="min-h-12 w-full min-w-0 rounded-xl border px-2 text-sm font-semibold"
        style={{ borderColor: 'var(--t-card-border)', background: 'var(--t-page)', color: 'var(--t-ink)' }}
      >
        {groupByLanguage(TAFSIRS).map((g) => (
          <optgroup key={g.lang} label={g.lang}>
            {g.items.map((x) => (
              <option key={x.id} value={x.id}>{x.name} · {x.lang}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );

  const panel = (slot: Slot) => {
    const id = idOf(slot);
    const meta = nameOf(id);
    const st = slots[slot];
    const range = st.verseKeys.length > 1 ? tafsirRangeLabel(st.verseKeys) : '';
    const bookmarkKey = `${id}:${verseKey}`;
    const bookmarked = study.bookmarks.includes(bookmarkKey);
    const long = st.text.length > 1200;
    const shown = long && !expanded[slot] ? `${st.text.slice(0, 1200)}…` : st.text;
    return (
      <section
        key={slot}
        data-tafsir-panel={slot}
        aria-label={`${meta?.name ?? ''} · ${meta?.lang ?? ''}`}
        className="min-w-0 rounded-2xl border p-4"
        style={{ background: 'var(--t-card-bg)', borderColor: 'var(--t-card-border)', color: 'var(--t-ink)' }}
      >
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h3 className="text-base font-bold">{meta?.name}</h3>
          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--t-accent-text)' }}>
            {meta?.lang}
          </span>
          {range && (
            <span className="text-xs font-semibold" data-tafsir-range>
              {tt('tafsir.covers', 'Commentary on {range}').replace('{range}', range)}
            </span>
          )}
          {st.offline && st.status === 'ready' && (
            <span className="text-xs font-semibold">{tt('tafsir.offlineCopy', 'Saved offline')}</span>
          )}
        </div>

        {st.status === 'loading' && (
          <p className="mt-3 text-sm" role="status">
            {t('tafsir.loading')}
            {st.slow ? ` ${tt('tafsir.stillLoading', 'Still loading — slow connection…')}` : ''}
          </p>
        )}
        {st.status === 'none' && <p className="mt-3 text-sm">{t('tafsir.none')}</p>}
        {st.status === 'error' && (
          <div className="mt-3">
            <p className="text-sm" role="alert" style={{ color: 'var(--reader-danger,#b91c1c)' }}>
              {online ? t('tafsir.failed') : tt('tafsir.offlineNoText', 'You are offline and this commentary is not saved on this device.')}
            </p>
            <button type="button" className="ili-tafsir-btn mt-2" onClick={() => void loadSlot(slot, id, true)}>
              {t('common.retry')}
            </button>
          </div>
        )}
        {st.status === 'ready' && (
          <div
            lang={tafsirLangTag(id)}
            dir={tafsirLangDir(id)}
            translate="no"
            data-tafsir-text={slot}
            className="mt-2 whitespace-pre-line break-words"
            style={{
              fontSize: fontPx,
              lineHeight: tafsirLangDir(id) === 'rtl' ? 2 : 1.72,
              userSelect: 'text',
              unicodeBidi: 'plaintext',
            }}
          >
            {V150.english(jsx150,id,shown,st.text)}
          </div>
        )}

        {st.status === 'ready' && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {long && (
              <button
                type="button"
                className="ili-tafsir-btn"
                aria-expanded={expanded[slot]}
                onClick={() => setExpanded((s) => ({ ...s, [slot]: !s[slot] }))}
              >
                {expanded[slot] ? tt('tafsir.showLess', 'Show less') : tt('tafsir.showFull', 'Show full commentary')}
              </button>
            )}
            <button
              type="button"
              className="ili-tafsir-btn"
              aria-pressed={bookmarked}
              onClick={() => persist(toggleBookmark(loadTafsirStudy(), bookmarkKey), t('studio.bookmark'))}
            >
              {t('studio.bookmark')}{bookmarked ? ' ✓' : ''}
            </button>
          </div>
        )}
        {st.status === 'ready' && (
          <details className="mt-2">
            <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">
              {tt('tafsir.note', 'Note')}
              {study.notes[bookmarkKey] ? ' ✓' : ''}
            </summary>
            <NoteEditor
              key={bookmarkKey}
              initial={study.notes[bookmarkKey] ?? ''}
              label={t('studio.bookmarkNote')}
              saveLabel={t('studio.noteSave')}
              onSave={(note) => persist(setNote(loadTafsirStudy(), bookmarkKey, note), t('studio.noteSave'))}
            />
          </details>
        )}
      </section>
    );
  };

  const savedTab = () => {
    const surahKeys = surah ? Array.from({ length: surah.ayahCount }, (_, i) => `${surah.id}:${i + 1}`) : [];
    const allKeys: string[] = [];
    for (let s = 1; s <= 114; s++) {
      const c = getSurahById(s)?.ayahCount ?? 0;
      for (let a = 1; a <= c; a++) allKeys.push(`${s}:${a}`);
    }
    const gateConfirm = (sizeLabel: string) => {
      const gate = wifiGate(
        readDownloadOver(),
        null,
        (navigator as { connection?: { saveData?: boolean } }).connection?.saveData,
      );
      return gate === 'allow' || window.confirm(sizeLabel);
    };
    return (
      <div className="grid gap-4">
        <section className="rounded-2xl border p-4" style={{ background: 'var(--t-card-bg)', borderColor: 'var(--t-card-border)', color: 'var(--t-ink)' }}>
          <h3 className="text-base font-bold">{nameOf(idA)?.name} · {nameOf(idA)?.lang}</h3>
          <p className="mt-1 text-sm">
            {tt('tafsir.savedCount', '{saved} of {total} ayahs saved offline')
              .replace('{saved}', String(savedCounts[idA] ?? 0))
              .replace('{total}', '6236')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button" className="ili-tafsir-btn" disabled={saveA.saving}
              onClick={() => {
                if (!gateConfirm(`${t('studio.tafsirOffline')} · ~${Math.round(estimateTafsirBytes(surahKeys.length) / 1024)} KB`)) return;
                void saveA.save(surahKeys, t('studio.tafsirOffline'));
              }}
            >
              {t('studio.tafsirOffline')}
            </button>
            <button
              type="button" className="ili-tafsir-btn" disabled={saveA.saving}
              onClick={() => {
                if (!window.confirm(`${t('studio.tafsirWhole')} · 6236 · ~${Math.round(estimateTafsirBytes(6236) / 1024 / 1024)} MB`)) return;
                if (!gateConfirm(t('studio.tafsirOffline'))) return;
                void saveA.save(allKeys, t('studio.tafsirWhole'));
              }}
            >
              {t('studio.tafsirWhole')}
            </button>
            {saveA.saving && (
              <button type="button" className="ili-tafsir-btn" onClick={saveA.cancel}>{t('common.cancel')}</button>
            )}
            <button
              type="button" className="ili-tafsir-btn" disabled={saveA.saving}
              onClick={async () => {
                const n = await deleteOfflinePrefix(`${idA}:${parsed?.surah}:`);
                setMsg(`${t('common.clear')} · ${n}`);
                setStudyTick((x) => x + 1);
              }}
            >
              {tt('tafsir.removeSurah', 'Remove this surah download')}
            </button>
            <button
              type="button" className="ili-tafsir-btn" disabled={saveA.saving}
              onClick={async () => {
                const n = await deleteOfflinePrefix(`${idA}:`);
                setMsg(`${t('studio.tafsirRemoveWhole')} · ${n}`);
                setStudyTick((x) => x + 1);
              }}
            >
              {t('studio.tafsirRemoveWhole')}
            </button>
          </div>
          {saveA.message && (
            <output className="mt-2 block text-sm font-semibold" role="status">{saveA.message}</output>
          )}
          {Object.entries(savedCounts).filter(([, n]) => n > 0).length > 0 && (
            <ul className="mt-3 grid gap-1 text-sm">
              {TAFSIRS.filter((x) => (savedCounts[x.id] ?? 0) > 0).map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-2">
                  <span>{x.name} · {x.lang} — {savedCounts[x.id]}/6236</span>
                  <button
                    type="button" className="ili-tafsir-btn shrink-0" disabled={saveA.saving}
                    style={{ whiteSpace: 'nowrap' }}
                    aria-label={`${t('common.clear')} ${x.name}`}
                    onClick={async () => {
                      await deleteOfflinePrefix(`${x.id}:`);
                      setStudyTick((v) => v + 1);
                    }}
                  >
                    {t('common.clear')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border p-4" style={{ background: 'var(--t-card-bg)', borderColor: 'var(--t-card-border)', color: 'var(--t-ink)' }}>
          <h3 className="text-base font-bold">{t('studio.tafsirLibrary')}</h3>
          {study.bookmarks.length === 0 && Object.keys(study.notes).length === 0 && (
            <p className="mt-1 text-sm">{tt('tafsir.noSaved', 'No bookmarks or notes yet.')}</p>
          )}
          <ul className="mt-2 grid gap-2 text-sm">
            {[...new Set([...study.bookmarks, ...Object.keys(study.notes)])].sort().map((key) => {
              const [idStr, ...rest] = key.split(':');
              const meta = nameOf(Number(idStr));
              return (
                <li key={key} className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <strong>{rest.join(':')}</strong> · {meta?.name ?? idStr} · {meta?.lang ?? ''}
                    {study.notes[key] && <span className="block break-words">{study.notes[key]}</span>}
                  </span>
                  <button
                    type="button" className="ili-tafsir-btn shrink-0"
                    style={{ whiteSpace: 'nowrap' }}
                    aria-label={`${t('common.clear')} ${rest.join(':')}`}
                    onClick={() => {
                      let store = loadTafsirStudy();
                      if (store.bookmarks.includes(key)) store = toggleBookmark(store, key);
                      store = setNote(store, key, '');
                      persist(store, t('common.clear'));
                    }}
                  >
                    {t('common.clear')}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    );
  };

  const modeTab = (m: Mode, label: string) => (
    <button
      key={m}
      type="button"
      role="tab"
      aria-selected={mode === m}
      aria-pressed={mode === m}
      className="ili-tafsir-btn flex-1"
      style={{ whiteSpace: 'nowrap', padding: '6px 2px', fontSize: 15 }}
      onClick={() => setMode(m)}
    >
      {label}
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 sm:items-center"
      role="presentation"
      onClick={onClose}
      data-tafsir-compare
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('reader.tafsirFor').replace('{key}', verseKey)}
        className="flex max-h-[100dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl shadow-xl [overflow-wrap:anywhere] sm:max-h-[92dvh] sm:rounded-3xl"
        style={{ background: 'var(--t-page)', color: 'var(--t-ink)', overscrollBehavior: 'contain' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky compact chrome: title/close, Arabic, modes, sources.
            Commentary starts right below, in the first viewport. */}
        <div
          className="shrink-0 px-4 pb-2"
          style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 10px)', background: 'var(--t-page)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="min-w-0 text-lg font-bold">
              {surah ? `${surah.name} ` : ''}{verseKey}
              {surah && <>{' '}<span lang="ar" dir="rtl" className="font-normal">{surah.arabic}</span></>}
            </h2>
            <button
              ref={closeRef}
              type="button"
              aria-label={t('reader.closeTafsir')}
              onClick={onClose}
              className="ili-tafsir-btn shrink-0"
              style={{ width: 48, height: 48, padding: 0, fontSize: 18 }}
            >
              ×
            </button>
          </div>
          {arabic && (
            <button
              type="button"
              aria-expanded={arabicOpen}
              onClick={() => setArabicOpen((o) => !o)}
              className="mt-1 block w-full text-start"
              style={{ minHeight: 48 }}
            >
              <span
                lang="ar"
                dir="rtl"
                translate="no"
                data-tafsir-arabic
                className="block break-words text-xl"
                style={{
                  lineHeight: 1.9,
                  display: '-webkit-box',
                  WebkitLineClamp: arabicOpen ? 'unset' : 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: arabicOpen ? 'visible' : 'hidden',
                }}
              >
                {arabic}
              </span>
            </button>
          )}
          {verseText && (verseText.translation || verseText.transliteration) && (
            <div className="mt-1" data-tafsir-translation>
              {verseText.translation && (
                <p lang={translationLangTag(translationId ?? 20)} dir={translationLangDir(translationId ?? 20)} translate="no" className="text-sm leading-relaxed">
                  {verseText.translation}
                  <span className="opacity-60"> — {TRANSLATIONS.find((x) => x.id === translationId)?.name ?? ''}</span>
                </p>
              )}
              {verseText.transliteration && (
                <p lang="ar-Latn" translate="no" className="mt-0.5 text-sm italic leading-relaxed opacity-80">
                  {verseText.transliteration}
                </p>
              )}
            </div>
          )}
          <div className="mt-1 flex items-center gap-2" role="tablist" aria-label={t('common.tafsir')}>
            {modeTab('read', tt('tafsir.read', 'Read'))}
            {modeTab('compare', tt('tafsir.compare', 'Compare'))}
            {modeTab('saved', tt('tafsir.saved', 'Saved'))}
            <button
              type="button" className="ili-tafsir-btn shrink-0" aria-label={t('tafsir.fontSmaller')}
              disabled={fontPx <= 14} style={{ opacity: fontPx <= 14 ? 0.65 : 1 }}
              onClick={() => setFont(fontPx - 1)}
            >
              A−
            </button>
            <button
              type="button" className="ili-tafsir-btn shrink-0" aria-label={t('tafsir.fontLarger')}
              disabled={fontPx >= 30} style={{ opacity: fontPx >= 30 ? 0.65 : 1 }}
              onClick={() => setFont(fontPx + 1)}
            >
              A+
            </button>
          </div>
          {onVerseChange && parsed && surah && (
            <div className="mt-2 flex items-center gap-2">
              <button type="button" className="ili-tafsir-btn shrink-0" aria-label={t('reader.prevPage')}
                onClick={() => {
                  if (parsed.ayah > 1) onVerseChange(`${parsed.surah}:${parsed.ayah - 1}`);
                  else if (parsed.surah > 1) { const prev = getSurahById(parsed.surah - 1); if (prev) onVerseChange(`${prev.id}:${prev.ayahCount}`); }
                }}>‹</button>
              <select aria-label={t('common.surah')} value={parsed.surah}
                className="ili-tafsir-btn min-w-0 flex-1"
                onChange={(e) => onVerseChange(`${e.target.value}:1`)}>
                {ALL_SURAHS.map((x) => <option key={x.id} value={x.id}>{x.id}. {x.name}</option>)}
              </select>
              <input aria-label={t('common.ayahCap')} type="number" min={1} max={surah.ayahCount}
                value={parsed.ayah} className="ili-tafsir-btn w-20 shrink-0"
                onChange={(e) => {
                  const n = Math.min(surah.ayahCount, Math.max(1, Number(e.target.value) || 1));
                  onVerseChange(`${parsed.surah}:${n}`);
                }} />
              <button type="button" className="ili-tafsir-btn shrink-0" aria-label={t('common.next')}
                onClick={() => {
                  if (parsed.ayah < surah.ayahCount) onVerseChange(`${parsed.surah}:${parsed.ayah + 1}`);
                  else if (parsed.surah < 114) onVerseChange(`${parsed.surah + 1}:1`);
                }}>›</button>
            </div>
          )}
          <div className="mt-2 flex gap-2">
            {sourceSelect('A')}
            {mode === 'compare' && sourceSelect('B')}
          </div>
          {!online && (
            <p className="mt-2 text-sm font-semibold" role="status">
              {tt('tafsir.youAreOffline', 'You are offline — showing saved commentary where available.')}
            </p>
          )}
        </div>

        <div
          className="min-h-0 flex-1 overflow-y-auto px-4 pt-2"
          data-tafsir-scroll
          style={{
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            paddingBottom: `calc(env(safe-area-inset-bottom, 0px) + var(--ili-ad-banner-h, 0px) + ${16 + kbPad}px)`,
          }}
        >
          {Study151.render(React151,verseKey,t,API,mode,(label:string)=>wifiGate(readDownloadOver(),null,(navigator as any).connection?.saveData)==='allow'||window.confirm(label))}
          {mode === 'saved' ? (
            savedTab()
          ) : mode === 'compare' ? (
            // Mobile: stacked full-width panels (never narrow columns).
            // Tablet/desktop (md+): side by side.
            <div className="grid gap-3 md:grid-cols-2 md:items-start">
              {panel('A')}
              {panel('B')}
            </div>
          ) : (
            panel('A')
          )}
          {msg && <output className="mt-3 block text-sm font-semibold" role="status">{msg}</output>}
        </div>
      </div>
    </div>
  );
}

function NoteEditor({
  initial,
  label,
  saveLabel,
  onSave,
}: {
  initial: string;
  label: string;
  saveLabel: string;
  onSave: (note: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <div className="grid gap-2 pb-2">
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={label}
        rows={3}
        className="w-full rounded-xl border px-3 py-2 text-base"
        style={{ borderColor: 'var(--t-card-border)', background: 'var(--t-page)', color: 'var(--t-ink)' }}
        onFocus={(e) => {
          // Keep the field clear of the keyboard once it has opened.
          const el = e.currentTarget;
          setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
        }}
      />
      <button type="button" className="ili-tafsir-btn justify-self-start" onClick={() => onSave(value)}>
        {saveLabel}
      </button>
    </div>
  );
}
