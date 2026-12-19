'use client';

import { useMemo, useState } from 'react';
import { ALL_SURAHS, getSurahById } from '../../surahs';
import { JUZ_PAGES } from '../../juz';
import { Card, GhostBtn, INK, MUTED, useProgressData } from './shared';
import { useT } from '../../lib/i18n';

/* ---------------- 9. Milestone cards ---------------- */

export default function MilestonesTool() {
  const t = useT();
  const data = useProgressData();
  const [msg, setMsg] = useState('');
  const completed = useMemo(() => {
    if (!data) return { surahs: [] as number[], juz: [] as number[], nearest: null as null | { surah: number; done: number; total: number } };
    const surahs: number[] = [];
    let nearest: { surah: number; done: number; total: number } | null = null;
    for (const s of ALL_SURAHS) {
      let done = 0;
      for (let a = 1; a <= s.ayahCount; a++) {
        if (data.progress.ayahs[`${s.id}:${a}`]?.status === 'memorised') done++;
      }
      if (done === s.ayahCount) surahs.push(s.id);
      else if (done > 0 && (!nearest || done / s.ayahCount > nearest.done / nearest.total)) {
        nearest = { surah: s.id, done, total: s.ayahCount };
      }
    }
    const juz: number[] = [];
    for (const j of JUZ_PAGES) {
      let done = 0;
      for (const seg of j.segments) {
        for (let a = seg.fromAyah; a <= seg.toAyah; a++) {
          if (data.progress.ayahs[`${seg.surahId}:${a}`]?.status === 'memorised') done++;
        }
      }
      if (done === j.totalAyahs) juz.push(j.n);
    }
    return { surahs, juz, nearest };
  }, [data]);

  const makeCard = async (title: string, subtitle: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const grad = ctx.createLinearGradient(0, 0, 1080, 1080);
    grad.addColorStop(0, '#14532D');
    grad.addColorStop(0.6, '#102E26');
    grad.addColorStop(1, '#0A2019');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1080);
    ctx.strokeStyle = '#E9C46A';
    ctx.lineWidth = 6;
    ctx.strokeRect(48, 48, 984, 984);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#E9C46A';
    ctx.font = '64px Amiri, serif';
    ctx.fillText('بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ', 540, 240);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 92px system-ui, sans-serif';
    ctx.fillText(title, 540, 470);
    ctx.font = '44px system-ui, sans-serif';
    ctx.fillStyle = '#D1FAE5';
    ctx.fillText(subtitle, 540, 560);
    ctx.font = '36px system-ui, sans-serif';
    ctx.fillStyle = '#E9C46A';
    ctx.fillText('Alhamdulillah', 540, 700);
    ctx.font = '30px system-ui, sans-serif';
    ctx.fillStyle = '#A7F3D0';
    ctx.fillText(t('mile.brand'), 540, 950);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    const file = new File([blob], 'milestone-card.png', { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title, text: t('mile.shareText').replace('{title}', title).replace('{subtitle}', subtitle) });
        setMsg(t('mile.shared'));
        return;
      }
    } catch { /* download below */ }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'milestone-card.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setMsg(t('mile.downloaded'));
  };

  return (
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('mile.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('mile.note')}
      </p>
      {data === null ? (
        <p className="mt-3 text-sm" style={{ color: MUTED }}>{t('common.loading')}</p>
      ) : completed.surahs.length === 0 && completed.juz.length === 0 ? (
        <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          {t('mile.none')}
          {completed.nearest
            ? t('mile.closest').replace('{name}', getSurahById(completed.nearest.surah)?.name ?? '').replace('{done}', String(completed.nearest.done)).replace('{total}', String(completed.nearest.total))
            : t('mile.first')}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-hairline">
          {completed.surahs.map((s) => (
            <li key={`s${s}`} className="flex items-center justify-between gap-3 py-2.5">
              <span className="text-sm font-bold" style={{ color: INK }}>
                {t('mile.surahComplete').replace('{name}', getSurahById(s)?.name ?? '')}
                <span className="block text-xs font-normal" style={{ color: MUTED }}>{t('mile.ayahsMemorised').replace('{n}', String(getSurahById(s)?.ayahCount ?? ''))}</span>
              </span>
              <GhostBtn onClick={() => void makeCard(t('mile.surahName').replace('{name}', getSurahById(s)?.name ?? ''), t('mile.ayahsMemorised').replace('{n}', String(getSurahById(s)?.ayahCount ?? '')))}>
                {t('mile.shareCard')}
              </GhostBtn>
            </li>
          ))}
          {completed.juz.map((j) => (
            <li key={`j${j}`} className="flex items-center justify-between gap-3 py-2.5">
              <span className="text-sm font-bold" style={{ color: INK }}>{t('mile.juzComplete').replace('{n}', String(j))}</span>
              <GhostBtn onClick={() => void makeCard(t('mile.juzComplete').replace('{n}', String(j)), t('mile.wholeJuz'))}>{t('mile.shareCard')}</GhostBtn>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="mt-2 text-sm font-semibold" style={{ color: INK }} aria-live="polite">{msg}</p>}
    </Card>
  );
}
