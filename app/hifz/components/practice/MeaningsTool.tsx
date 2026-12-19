'use client';

import { useCallback, useEffect, useState } from 'react';
import { API } from '../../../quran/lib';
import { getSurahById } from '../../surahs';
import { Card, INK, MUTED, SurahSelect, audioSrc } from './shared';
import { useT } from '../../lib/i18n';

/* ---------------- 7. Word meanings on tap ---------------- */

interface WordMeaning { arabic: string; translation: string; transliteration: string; audio: string; }
const MEANINGS_KEY = 'ili_word_meanings_v1';

export default function MeaningsTool() {
  const t = useT();
  const [surah, setSurah] = useState(1);
  const [ayah, setAyah] = useState(1);
  const [words, setWords] = useState<WordMeaning[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [cached, setCached] = useState(false);

  const load = useCallback(async (s: number, a: number) => {
    setError('');
    setPicked(null);
    const cacheKey = `${s}:${a}`;
    try {
      const raw = localStorage.getItem(MEANINGS_KEY);
      const store = raw ? (JSON.parse(raw) as Record<string, WordMeaning[]>) : {};
      if (store[cacheKey]) {
        setWords(store[cacheKey]);
        setCached(true);
        return;
      }
    } catch { /* fetch below */ }
    setWords(null);
    setCached(false);
    try {
      const res = await fetch(`${API}/verses/by_key/${s}:${a}?fields=text_indopak&words=true`);
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as {
        verse?: { words?: Record<string, unknown>[] };
      };
      const list = (data.verse?.words ?? [])
        .filter((w) => w.char_type_name !== 'end')
        .map((w) => ({
          arabic: String(w.text_indopak ?? w.text_uthmani ?? w.text ?? ''),
          translation: String((w.translation as { text?: string } | undefined)?.text ?? ''),
          transliteration: String((w.transliteration as { text?: string } | undefined)?.text ?? ''),
          audio: String(w.audio_url ?? ''),
        }))
        .filter((w) => w.arabic);
      if (list.length === 0) throw new Error('empty');
      setWords(list);
      try {
        const raw = localStorage.getItem(MEANINGS_KEY);
        const store = raw ? (JSON.parse(raw) as Record<string, WordMeaning[]>) : {};
        store[cacheKey] = list;
        const keys = Object.keys(store);
        while (keys.length > 60) delete store[keys.shift() as string];
        localStorage.setItem(MEANINGS_KEY, JSON.stringify(store));
      } catch { /* cache is best-effort */ }
    } catch {
      setError(t('meanings.error'));
    }
  }, [t]);

  useEffect(() => { void load(1, 1); }, [load]);

  const word = picked !== null ? words?.[picked] : null;
  return (
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('meanings.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('meanings.note')}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <SurahSelect value={surah} onChange={(n) => { setSurah(n); setAyah(1); void load(n, 1); }} label={t('common.surah')} />
        <label className="block text-xs font-semibold" style={{ color: MUTED }}>
          {t('common.ayah')}
          <input type="number" min={1} max={getSurahById(surah)?.ayahCount} value={ayah}
            onChange={(e) => {
              const a = Math.max(1, Math.min(Number(e.target.value) || 1, getSurahById(surah)?.ayahCount ?? 1));
              setAyah(a);
              void load(surah, a);
            }}
            className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }} />
        </label>
      </div>
      {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
      {words === null && !error && <p className="mt-3 text-sm" style={{ color: MUTED }}>{t('common.loading')}</p>}
      {words && (
        <>
          {cached && <p className="mt-2 text-[11px] font-semibold text-emerald-700">{t('meanings.savedOffline')}</p>}
          <div dir="rtl" className="mt-3 flex flex-wrap gap-2">
            {words.map((w, i) => (
              <button key={i} type="button" onClick={() => setPicked(i)} aria-pressed={picked === i}
                className={`press min-h-11 rounded-xl border px-3 py-2 font-arabic text-2xl leading-relaxed ${picked === i ? 'border-emerald-600 bg-emerald-50' : 'border-hairline bg-card'}`}
                style={{ color: INK }}>
                {w.arabic}
              </button>
            ))}
          </div>
          {word && (
            <div className="mt-3 rounded-2xl bg-emerald-50 p-4 text-center">
              <p dir="rtl" lang="ar" className="font-arabic text-4xl leading-[1.9] text-emerald-950">{word.arabic}</p>
              {word.transliteration && <p className="text-sm italic" style={{ color: MUTED }}>{word.transliteration}</p>}
              <p className="mt-1 text-lg font-bold" style={{ color: INK }}>{word.translation || '—'}</p>
              {word.audio && (
                <button type="button" className="press mt-2 min-h-11 rounded-full bg-emerald-700 px-5 text-sm font-semibold text-white"
                  onClick={() => { void new Audio(audioSrc(word.audio) ?? '').play().catch(() => {}); }}>
                  {t('meanings.hearWord')}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
