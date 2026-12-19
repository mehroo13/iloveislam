'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getSurahById } from '../../surahs';
import { seededPick } from '../../lib/practice';
import { Card, INK, MUTED, PrimaryBtn } from './shared';
import { useT } from '../../lib/i18n';

/* ---------------- 4. Mutashabihat trainer ---------------- */

interface MutashabihatData {
  byAyah: Record<string, { key: string; score: number; phrases: string[][] }[]>;
}

export default function MutashabihatTool() {
  const t = useT();
  const [data, setData] = useState<MutashabihatData | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [answered, setAnswered] = useState(0);

  useEffect(() => {
    let live = true;
    fetch('/mutashabihat.json')
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((d) => { if (live) setData(d as MutashabihatData); })
      .catch(() => { if (live) setError(t('mut.error')); });
    return () => { live = false; };
  }, [t]);

  const quiz = useMemo(() => {
    if (!data) return null;
    const keys = Object.keys(data.byAyah).filter((k) => (data.byAyah[k]?.[0]?.phrases?.length ?? 0) > 0);
    const today = new Date();
    const seed = today.getFullYear() * 372 + (today.getMonth() + 1) * 31 + today.getDate() + round * 7919;
    const [target] = seededPick(keys, seed, 1);
    const match = data.byAyah[target][0];
    const distractors = seededPick(keys.filter((k) => k !== target && k !== match.key), seed + 1, 2);
    const options = seededPick([target, match.key, ...distractors], seed + 2, 4);
    const phrase = match.phrases.reduce((a, b) => (b.length > a.length ? b : a), match.phrases[0]);
    return { target, match: match.key, phrase: phrase.join(' '), options };
  }, [data, round]);

  const label = (key: string) => {
    const [s, a] = key.split(':').map(Number);
    return `${getSurahById(s)?.name ?? 'Surah'} ${s}:${a}`;
  };

  return (
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('mut.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('mut.note')}
      </p>
      {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
      {!data && !error && <p className="mt-3 text-sm" style={{ color: MUTED }}>{t('common.loading')}</p>}
      {quiz && (
        <>
          <p dir="rtl" lang="ar" className="mt-4 rounded-2xl bg-emerald-50 p-4 text-center font-arabic text-2xl leading-[2.1] text-emerald-950">
            {quiz.phrase}
          </p>
          <p className="mt-2 text-center text-xs font-semibold" style={{ color: MUTED }}>
            {t('mut.score').replace('{score}', String(score)).replace('{answered}', String(answered))}
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2">
            {quiz.options.map((opt) => {
              const isTarget = opt === quiz.target;
              const isTwin = opt === quiz.match;
              const state = picked === null ? '' : isTarget ? 'border-emerald-600 bg-emerald-50' : opt === picked ? 'border-rose-500 bg-rose-50' : '';
              return (
                <button key={opt} type="button" disabled={picked !== null}
                  onClick={() => { setPicked(opt); setAnswered(answered + 1); if (isTarget) setScore(score + 1); }}
                  className={`press min-h-11 rounded-xl border border-hairline px-4 text-left text-sm font-semibold ${state}`}
                  style={{ color: INK }}>
                  {label(opt)}
                  {picked !== null && isTarget ? ' ✓' : ''}
                  {picked !== null && isTwin ? t('mut.twinSuffix') : ''}
                </button>
              );
            })}
          </div>
          {picked !== null && (
            <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
              <p>
                {picked === quiz.target ? t('mut.correct') : t('mut.itWas').replace('{label}', label(quiz.target))}
                {t('mut.twinNote').replace('{label}', label(quiz.match))}
              </p>
              <p className="mt-2 flex flex-wrap gap-3 font-bold">
                {[quiz.target, quiz.match].map((k) => {
                  const [s, a] = k.split(':').map(Number);
                  return (
                    <Link key={k} className="underline" href={`/hifz/recite?surah=${getSurahById(s)?.slug}&ayah=${a}`}>
                      {t('mut.recite').replace('{label}', label(k))}
                    </Link>
                  );
                })}
              </p>
              <div className="mt-3">
                <PrimaryBtn onClick={() => { setRound(round + 1); setPicked(null); }}>{t('mut.nextPair')}</PrimaryBtn>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
