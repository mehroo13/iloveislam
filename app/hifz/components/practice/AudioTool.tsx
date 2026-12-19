'use client';

import { useEffect, useRef, useState } from 'react';
import { getSurahById } from '../../surahs';
import { Card, GhostBtn, INK, MUTED, PrimaryBtn, SurahSelect } from './shared';
import { useT } from '../../lib/i18n';

function ayahAudioUrl(surah: number, ayah: number): string {
  const p = (n: number) => String(n).padStart(3, '0');
  return `https://verses.quran.com/Alafasy/mp3/${p(surah)}${p(ayah)}.mp3`;
}

/* ---------------- 10. Offline audio packs ---------------- */

const AUDIO_CACHE = 'ili-audio-packs-v1';
const AUDIO_META_KEY = 'ili_audio_packs_v1';

interface AudioPackMeta { surah: number; ayahs: number; bytes: number; date: string; }

export default function AudioTool() {
  const t = useT();
  const [surah, setSurah] = useState(112);
  const [packs, setPacks] = useState<AudioPackMeta[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [playing, setPlaying] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playRun = useRef(0);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(AUDIO_META_KEY);
      if (raw) setPacks(JSON.parse(raw) as AudioPackMeta[]);
    } catch { /* none */ }
    return () => { playRun.current++; audioRef.current?.pause(); };
  }, []);

  const persist = (list: AudioPackMeta[]) => {
    setPacks(list);
    try { localStorage.setItem(AUDIO_META_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  };

  const download = async () => {
    const meta = getSurahById(surah);
    if (!meta || busy) return;
    if (!('caches' in window)) { setMsg(t('audio.noStorage')); return; }
    setBusy(t('audio.downloading').replace('{name}', meta.name).replace('{done}', '0').replace('{total}', String(meta.ayahCount)));
    setMsg('');
    try {
      const cache = await caches.open(AUDIO_CACHE);
      let bytes = 0;
      for (let a = 1; a <= meta.ayahCount; a++) {
        const url = ayahAudioUrl(surah, a);
        let res = await cache.match(url);
        if (!res) {
          res = await fetch(url);
          if (!res.ok) throw new Error(`ayah ${a} HTTP ${res.status}`);
          await cache.put(url, res.clone());
        }
        bytes += (await res.clone().blob()).size;
        setBusy(t('audio.downloading').replace('{name}', meta.name).replace('{done}', String(a)).replace('{total}', String(meta.ayahCount)));
      }
      persist([
        ...packs.filter((p) => p.surah !== surah),
        { surah, ayahs: meta.ayahCount, bytes, date: new Date().toISOString().slice(0, 10) },
      ].sort((a, b) => a.surah - b.surah));
      setMsg(t('audio.saved').replace('{name}', meta.name).replace('{size}', (bytes / 1048576).toFixed(1)));
    } catch {
      setMsg(t('audio.downloadFail'));
    } finally {
      setBusy('');
    }
  };

  const remove = async (s: number) => {
    try {
      const cache = await caches.open(AUDIO_CACHE);
      const meta = getSurahById(s);
      for (let a = 1; a <= (meta?.ayahCount ?? 0); a++) await cache.delete(ayahAudioUrl(s, a));
    } catch { /* meta removal below still applies */ }
    persist(packs.filter((p) => p.surah !== s));
    setMsg(t('audio.deleted'));
  };

  const playPack = async (pack: AudioPackMeta) => {
    const run = ++playRun.current;
    setPlaying(pack.surah);
    setMsg('');
    try {
      const cache = await caches.open(AUDIO_CACHE);
      for (let a = 1; a <= pack.ayahs; a++) {
        if (playRun.current !== run) return;
        const res = await cache.match(ayahAudioUrl(pack.surah, a));
        if (!res) { setMsg(t('audio.partMissing')); break; }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audioRef.current = audio;
        setMsg(t('audio.playing').replace('{name}', getSurahById(pack.surah)?.name ?? '').replace('{a}', String(a)).replace('{total}', String(pack.ayahs)));
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => resolve();
          void audio.play().catch(() => resolve());
        });
        URL.revokeObjectURL(url);
      }
    } finally {
      if (playRun.current === run) { setPlaying(null); setMsg(''); }
    }
  };

  const meta = getSurahById(surah);
  return (
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('audio.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('audio.note')}
        {meta && meta.ayahCount > 100 ? t('audio.longNote').replace('{name}', meta.name).replace('{n}', String(meta.ayahCount)) : ''}
      </p>
      <div className="mt-3">
        <SurahSelect value={surah} onChange={setSurah} label={t('audio.surahToDownload')} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <PrimaryBtn onClick={() => void download()} disabled={Boolean(busy)}>
          {busy || `Download ${meta?.name ?? ''}`}
        </PrimaryBtn>
        {playing !== null && (
          <GhostBtn onClick={() => { playRun.current++; audioRef.current?.pause(); setPlaying(null); setMsg(''); }}>
            {t('common.stop')}
          </GhostBtn>
        )}
      </div>
      {msg && <p className="mt-2 text-sm font-semibold" style={{ color: INK }} aria-live="polite">{msg}</p>}
      {packs.length > 0 && (
        <ul className="mt-3 divide-y divide-hairline">
          {packs.map((p) => (
            <li key={p.surah} className="flex items-center justify-between gap-3 py-2.5">
              <span className="text-sm" style={{ color: INK }}>
                <strong>{p.surah}. {getSurahById(p.surah)?.name}</strong>
                <span className="block text-xs" style={{ color: MUTED }}>
                  {t('audio.meta').replace('{n}', String(p.ayahs)).replace('{size}', (p.bytes / 1048576).toFixed(1)).replace('{date}', p.date)}
                </span>
              </span>
              <span className="flex shrink-0 gap-2">
                <GhostBtn onClick={() => void playPack(p)}>{t('audio.playOffline')}</GhostBtn>
                <button type="button" onClick={() => void remove(p.surah)} aria-label={t('audio.deletePack').replace('{name}', getSurahById(p.surah)?.name ?? '')}
                  className="press min-h-11 px-2 text-sm font-bold text-rose-600">{t('dash.delete')}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* ---------------- 11. Voice search ---------------- */
