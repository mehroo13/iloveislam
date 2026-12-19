'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { getSurahById } from '../../surahs';
import type { CoachAyah } from '../RecitationCoach';
import { Card, GhostBtn, INK, MUTED, PrimaryBtn, SurahSelect, audioSrc, fetchCoachAyah } from './shared';
import { useT } from '../../lib/i18n';

const RecitationCoach = dynamic(() => import('../RecitationCoach'), { ssr: false });

export default function TalqinTool() {
  const t = useT();
  const [surah, setSurah] = useState(112);
  const [start, setStart] = useState(1);
  const [count, setCount] = useState(4);
  const [repeats, setRepeats] = useState(2);
  const [phase, setPhase] = useState<'setup' | 'listening' | 'repeat' | 'done'>('setup');
  const [ayahs, setAyahs] = useState<CoachAyah[]>([]);
  const [idx, setIdx] = useState(0);
  const [cycle, setCycle] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const runRef = useRef(0);

  const stopAudio = () => {
    audioRef.current?.pause();
    audioRef.current = null;
  };
  useEffect(() => () => { runRef.current++; stopAudio(); }, []);

  const playAyah = useCallback(
    (list: CoachAyah[], i: number, run: number) => {
      const src = audioSrc(list[i]?.audioUrl);
      setPhase('listening');
      setStatus(t('talqin.listen').replace('{n}', String(list[i].ayah)).replace('{name}', getSurahById(list[i].surah)?.name ?? ''));
      if (!src) {
        setStatus(t('talqin.noAudio'));
        setPhase('repeat');
        return;
      }
      const audio = new Audio(src);
      audioRef.current = audio;
      audio.onended = () => {
        if (runRef.current !== run) return;
        setStatus(t('talqin.yourTurn'));
        setPhase('repeat');
      };
      audio.onerror = () => {
        if (runRef.current !== run) return;
        setStatus(t('talqin.audioFail'));
        setPhase('repeat');
      };
      void audio.play().catch(() => {
        if (runRef.current === run) setPhase('repeat');
      });
    },
    [t],
  );

  const begin = async () => {
    const run = ++runRef.current;
    setError('');
    setStatus(t('talqin.loading'));
    try {
      const meta = getSurahById(surah);
      const from = Math.max(1, Math.min(start, meta?.ayahCount ?? 1));
      const n = Math.max(1, Math.min(count, (meta?.ayahCount ?? 1) - from + 1));
      const list: CoachAyah[] = [];
      for (let a = from; a < from + n; a++) list.push(await fetchCoachAyah(surah, a));
      if (runRef.current !== run) return;
      setAyahs(list);
      setIdx(0);
      setCycle(0);
      playAyah(list, 0, run);
    } catch {
      setError(t('talqin.loadFail'));
      setStatus('');
    }
  };

  const advance = () => {
    stopAudio();
    if (cycle + 1 < repeats) {
      setCycle(cycle + 1);
      playAyah(ayahs, idx, runRef.current);
    } else if (idx + 1 < ayahs.length) {
      setIdx(idx + 1);
      setCycle(0);
      playAyah(ayahs, idx + 1, runRef.current);
    } else {
      setPhase('done');
      setStatus('');
    }
  };

  const current = ayahs[idx];
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <h2 className="text-base font-bold" style={{ color: INK }}>{t('talqin.title')}</h2>
        <p className="mt-1 text-sm" style={{ color: MUTED }}>
          {t('talqin.note')}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <SurahSelect value={surah} onChange={(n) => { setSurah(n); setStart(1); }} label={t('common.surah')} />
          <label className="block text-xs font-semibold" style={{ color: MUTED }}>
            {t('talqin.startAyah')}
            <input type="number" min={1} value={start} onChange={(e) => setStart(Number(e.target.value))}
              className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }} />
          </label>
          <label className="block text-xs font-semibold" style={{ color: MUTED }}>
            {t('talqin.ayahs')}
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}
              className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }}>
              {[1, 2, 3, 4, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold" style={{ color: MUTED }}>
            {t('talqin.repeatsEach')}
            <select value={repeats} onChange={(e) => setRepeats(Number(e.target.value))}
              className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }}>
              {[1, 2, 3, 5].map((n) => <option key={n} value={n}>{n}×</option>)}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <PrimaryBtn onClick={() => void begin()}>{t('talqin.start')}</PrimaryBtn>
          {phase !== 'setup' && phase !== 'done' && (
            <GhostBtn onClick={() => { runRef.current++; stopAudio(); setPhase('setup'); setStatus(''); }}>{t('common.stop')}</GhostBtn>
          )}
        </div>
        {status && <p className="mt-3 text-sm font-semibold" style={{ color: INK }} aria-live="polite">{status}</p>}
        {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
        {phase === 'done' && (
          <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
            {(ayahs.length === 1 ? t('talqin.finished') : t('talqin.finishedMany')).replace('{n}', String(ayahs.length)).replace('{repeats}', String(repeats))}
          </p>
        )}
      </Card>
      {current && (phase === 'listening' || phase === 'repeat') && (
        <Card>
          <p className="text-xs font-bold uppercase tracking-wide" style={{ color: MUTED }}>
            {t('talqin.progress').replace('{i}', String(idx + 1)).replace('{total}', String(ayahs.length)).replace('{cycle}', String(cycle + 1)).replace('{repeats}', String(repeats))}
          </p>
          <p dir="rtl" lang="ar" className="mt-2 text-right font-arabic text-3xl leading-[2.2]" style={{ color: INK }}>
            {current.text}
          </p>
          {phase === 'listening' ? (
            <div className="mt-2 flex gap-2">
              <GhostBtn onClick={() => playAyah(ayahs, idx, runRef.current)}>{t('talqin.playAgain')}</GhostBtn>
              <PrimaryBtn onClick={() => { stopAudio(); setPhase('repeat'); setStatus(t('talqin.yourTurn')); }}>
                {t('talqin.ready')}
              </PrimaryBtn>
            </div>
          ) : (
            <RecitationCoach
              key={`${current.surah}:${current.ayah}:${cycle}`}
              surah={current.surah}
              surahName={getSurahById(current.surah)?.name ?? ''}
              ayahs={[current]}
              onNextAyah={advance}
              hasNextAyah
              nextLabel={cycle + 1 < repeats ? t('talqin.listenAgain') : idx + 1 < ayahs.length ? t('common.nextAyah') : t('common.finish')}
            />
          )}
        </Card>
      )}
    </div>
  );
}

/* ---------------- 2. Weak-word drills ---------------- */
