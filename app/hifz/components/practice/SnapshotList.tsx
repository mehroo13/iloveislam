'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { decodeShareCode, encodeShareCode, type ShareSnapshot } from '../../lib/practice';
import { Card, GhostBtn, INK, MUTED, PrimaryBtn, mySnapshot, shareText } from './shared';
import { useT } from '../../lib/i18n';

/* ---------------- 8 + 12. Family mode & friend leagues ---------------- */

export default function SnapshotList({
  title,
  intro,
  kind,
  storageKey,
  needsLeague,
}: {
  title: string;
  intro: string;
  kind: 'family' | 'league';
  storageKey: string;
  needsLeague?: boolean;
}) {
  const t = useT();
  const params = useSearchParams();
  const [name, setName] = useState('');
  const [league, setLeague] = useState('');
  const [myCode, setMyCode] = useState('');
  const [paste, setPaste] = useState('');
  const [members, setMembers] = useState<ShareSnapshot[]>([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) setMembers(JSON.parse(raw) as ShareSnapshot[]);
      setName(localStorage.getItem('ili_practice_name') ?? '');
    } catch { /* empty */ }
    const code = params.get('code');
    if (code) setPaste(code);
    const lg = params.get('league');
    if (lg) setLeague(lg);
  }, [storageKey, params]);

  const persist = (list: ShareSnapshot[]) => {
    setMembers(list);
    try { localStorage.setItem(storageKey, JSON.stringify(list)); } catch { /* ignore */ }
  };

  const makeCode = () => {
    if (!name.trim()) { setMsg(t('snap.writeName')); return; }
    if (needsLeague && !league.trim()) { setMsg(t('snap.writeLeague')); return; }
    try { localStorage.setItem('ili_practice_name', name.trim()); } catch { /* ignore */ }
    const snap = mySnapshot(kind, name, needsLeague ? league.trim() : undefined);
    if (!snap) { setMsg(t('snap.readFail')); return; }
    setMyCode(encodeShareCode(snap));
    setMsg('');
  };

  const addMember = () => {
    const snap = decodeShareCode(paste);
    if (!snap || snap.kind !== kind) {
      setMsg(t('snap.badCode'));
      return;
    }
    const rest = members.filter((m) => m.name.toLowerCase() !== snap.name.toLowerCase());
    persist([...rest, snap].sort((a, b) => b.points - a.points));
    setPaste('');
    setMsg(t('snap.added').replace('{name}', snap.name));
  };

  const inviteLink = myCode
    ? `https://www.iloveislam.life/hifz/practice?tool=${kind === 'family' ? 'family' : 'leagues'}&code=${encodeURIComponent(myCode)}${needsLeague && league.trim() ? `&league=${encodeURIComponent(league.trim())}` : ''}`
    : '';

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <h2 className="text-base font-bold" style={{ color: INK }}>{title}</h2>
        <p className="mt-1 text-sm" style={{ color: MUTED }}>{intro}</p>
        <div className="mt-3 grid grid-cols-1 gap-3">
          <label className="block text-xs font-semibold" style={{ color: MUTED }}>
            {t('snap.firstName')}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('snap.namePlaceholder')} maxLength={40}
              className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }} />
          </label>
          {needsLeague && (
            <label className="block text-xs font-semibold" style={{ color: MUTED }}>
              {t('snap.leagueName')}
              <input value={league} onChange={(e) => setLeague(e.target.value)} placeholder={t('snap.leaguePlaceholder')} maxLength={40}
                className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }} />
            </label>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <PrimaryBtn onClick={makeCode}>{t('snap.makeCode')}</PrimaryBtn>
          {myCode && (
            <GhostBtn onClick={() => void shareText(title, inviteLink).then(setMsg)}>{t('snap.shareLink')}</GhostBtn>
          )}
        </div>
        {myCode && (
          <p className="mt-3 break-all rounded-xl bg-emerald-50 p-3 text-xs text-emerald-950" aria-label={t('snap.codeAria')}>
            {myCode}
          </p>
        )}
        <p className="mt-2 text-[11px] leading-relaxed" style={{ color: MUTED }}>
          {t('snap.codeNote')}
        </p>
      </Card>
      <Card>
        <h3 className="text-sm font-bold" style={{ color: INK }}>
          {kind === 'family' ? t('snap.students') : t('snap.leagueTable')}
        </h3>
        <label className="mt-2 block text-xs font-semibold" style={{ color: MUTED }}>
          {t('snap.pasteLabel')}
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={2}
            className="mt-1 w-full rounded-xl border border-hairline bg-card px-3 py-2 text-sm" style={{ color: INK }} />
        </label>
        <div className="mt-2">
          <PrimaryBtn onClick={addMember}>{t('common.add')}</PrimaryBtn>
        </div>
        {msg && <p className="mt-2 text-sm font-semibold" style={{ color: INK }} aria-live="polite">{msg}</p>}
        {members.length === 0 ? (
          <p className="mt-3 text-sm" style={{ color: MUTED }}>
            {t('snap.nobody')}{kind === 'family' ? t('snap.askStudent') : t('snap.askFriends')}
          </p>
        ) : (
          <ol className="mt-3 divide-y divide-hairline">
            {members.map((m, i) => (
              <li key={m.name} className="flex items-center gap-3 py-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-sm font-extrabold text-amber-900">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold" style={{ color: INK }}>
                    {m.name}{m.league ? ` · ${m.league}` : ''}
                  </span>
                  <span className="block text-xs" style={{ color: MUTED }}>
                    {t('snap.meta').replace('{mem}', String(m.memorised)).replace('{learning}', String(m.learning)).replace('{mistakes}', String(m.mistakes)).replace('{streak}', String(m.streak)).replace('{date}', m.date)}
                  </span>
                </span>
                <span className="text-sm font-extrabold text-emerald-700">{t('snap.pts').replace('{n}', String(m.points))}</span>
                <button type="button" aria-label={t('snap.remove').replace('{name}', m.name)}
                  onClick={() => persist(members.filter((x) => x.name !== m.name))}
                  className="press min-h-11 px-2 text-sm font-bold text-rose-600">✕</button>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
