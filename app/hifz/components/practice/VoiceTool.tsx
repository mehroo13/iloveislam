'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { getSurahById } from '../../surahs';
import { Card, INK, MUTED, PrimaryBtn } from './shared';
import { useT } from '../../lib/i18n';

interface VoiceCandidate {
  surah: number; ayah: number; word: number;
  startSurah: number; startAyah: number; confidence: number; state: string;
}

export default function VoiceTool() {
  const t = useT();
  const [phase, setPhase] = useState<'idle' | 'loading' | 'listening' | 'done' | 'error'>('idle');
  const [candidates, setCandidates] = useState<VoiceCandidate[]>([]);
  const [msg, setMsg] = useState('');
  const sessionRef = useRef<{ stop: () => Promise<VoiceCandidate[]>; dispose: () => void } | null>(null);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      sessionRef.current?.dispose();
    };
  }, []);

  const start = async () => {
    setMsg('');
    setCandidates([]);
    setPhase('loading');
    try {
      const [{ loadEngine }, { readEngineTierChoice }] = await Promise.all([
        import('../../lib/tilawa'),
        import('../../lib/engine-tier'),
      ]);
      // Lite by default (bundled, offline); full only if chosen in
      // Settings — same resolution as coach/reader (Mehran 2026-12-14).
      const engine = await loadEngine({ tier: readEngineTierChoice() });
      // Left the tool while the engine loaded: never open the mic
      // into a screen that is no longer there (v1.12 bug sweep).
      if (!aliveRef.current) return;
      // prepareMicrophone must run inside the tap for the permission
      // prompt; loadEngine may have taken a while, so prepare now and
      // hand the prepared capture to the session.
      let prepared;
      try {
        prepared = engine.prepareMicrophone();
      } catch {
        prepared = undefined;
      }
      const session = engine.startFreeSearch();
      sessionRef.current = session;
      session.onCandidates((list) => setCandidates(list.slice(0, 5)));
      await session.startMic(prepared);
      setPhase('listening');
      setMsg(t('voice.listening'));
    } catch {
      setPhase('error');
      setMsg(t('voice.startFail'));
    }
  };

  const stop = async () => {
    const session = sessionRef.current;
    if (!session) { setPhase('idle'); return; }
    try {
      const final = await session.stop();
      if (final.length > 0) setCandidates(final.slice(0, 5));
    } catch { /* keep live candidates */ }
    sessionRef.current = null;
    setPhase('done');
    setMsg('');
  };

  const best = candidates[0];
  return (
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('voice.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('voice.note')}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {phase !== 'listening' ? (
          <PrimaryBtn onClick={() => void start()} disabled={phase === 'loading'}>
            {phase === 'loading' ? t('voice.preparing') : t('voice.reciteSearch')}
          </PrimaryBtn>
        ) : (
          <PrimaryBtn onClick={() => void stop()}>{t('common.stop')}</PrimaryBtn>
        )}
      </div>
      {msg && <p className="mt-2 text-sm font-semibold" style={{ color: INK }} aria-live="polite">{msg}</p>}
      {phase === 'listening' && best && (
        <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950">
          {t('voice.hearingNear').replace('{name}', getSurahById(best.startSurah)?.name ?? '').replace('{ref}', `${best.startSurah}:${best.startAyah}`)}
        </p>
      )}
      {phase === 'done' && candidates.length === 0 && (
        <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          {t('voice.noMatch')}
        </p>
      )}
      {phase === 'done' && candidates.length > 0 && (
        <ul className="mt-3 divide-y divide-hairline">
          {candidates.map((c, i) => (
            <li key={`${c.startSurah}:${c.startAyah}:${i}`} className="flex items-center justify-between gap-3 py-2.5">
              <span className="text-sm" style={{ color: INK }}>
                <strong>{getSurahById(c.startSurah)?.name} {c.startSurah}:{c.startAyah}</strong>
                <span className="block text-xs" style={{ color: MUTED }}>
                  {t('voice.confidence').replace('{label}', i === 0 ? t('voice.best') : t('voice.also')).replace('{n}', String(Math.round(c.confidence * 100)))}
                </span>
              </span>
              <Link href={`/hifz/recite?surah=${getSurahById(c.startSurah)?.slug}&ayah=${c.startAyah}`}
                className="shrink-0 text-sm font-bold text-emerald-700">{t('common.open')}</Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* ---------------- shell ---------------- */
