'use client';
// app/hifz/components/DisplaySheet.tsx — v1.31 Display & performance
// sheet (candidate #ili33-display design): performance mode, 8 skins,
// reduce motion, back-button hand. All changes paint live via
// display-apply (data-ili-skin/perf/hand/reduce on <html>).
import { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import { readDisplayPrefs, saveDisplayPrefs } from '../lib/display-apply';
import { SKIN_NAMES, type DisplayPrefs, type PerfMode, type SkinName } from '../lib/v130-core';
import { setModalBackHandler } from './HifzShared';

export function DisplaySheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [prefs, setPrefs] = useState<DisplayPrefs>(() => readDisplayPrefs());
  const dialogRef = useRef<HTMLDialogElement>(null);
  const ownerRef = useRef<object>({});

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    setModalBackHandler(ownerRef.current, () => { onClose(); return true; });
    return () => setModalBackHandler(ownerRef.current, null);
  }, [onClose]);

  const update = (patch: Partial<DisplayPrefs>) => setPrefs(saveDisplayPrefs(patch));

  return (
    <dialog
      ref={dialogRef}
      className="ili-display"
      aria-label={t('studio.displayPerf')}
      data-testid="display-sheet"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === dialogRef.current) onClose(); }}
    >
      <h2>{t('studio.displayPerf')}</h2>
      <label>
        {t('display.performance')}
        <select
          value={prefs.perf}
          data-testid="display-perf"
          onChange={(e) => update({ perf: e.target.value as PerfMode })}
        >
          {(['auto', 'smooth', 'battery', 'light'] as PerfMode[]).map((m) => (
            <option key={m} value={m}>{t(`perf.${m}`)}</option>
          ))}
        </select>
      </label>
      <label>
        {t('display.themeLabel')}
        <select
          value={prefs.theme}
          data-testid="display-theme"
          onChange={(e) => update({ theme: e.target.value as SkinName })}
        >
          {SKIN_NAMES.map((name) => (
            <option key={name} value={name}>{t(`skin.${name}`)}</option>
          ))}
        </select>
      </label>
      <label>
        {t('studio.hand')}
        <select
          value={prefs.hand}
          data-testid="display-hand"
          onChange={(e) => update({ hand: e.target.value as DisplayPrefs['hand'] })}
        >
          <option value="default">{t('display.handDefault')}</option>
          <option value="left">{t('display.handLeft')}</option>
          <option value="right">{t('display.handRight')}</option>
        </select>
      </label>
      <label className="check">
        <span>{t('studio.reduceMotion')}</span>
        <input
          type="checkbox"
          checked={prefs.reduceMotion}
          data-testid="display-reduce"
          onChange={(e) => update({ reduceMotion: e.target.checked })}
        />
      </label>
      <button type="button" className="done" onClick={onClose}>{t('display.done')}</button>
    </dialog>
  );
}

export function DisplayButton({ className }: { className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-testid="display-open"
        onClick={() => setOpen(true)}
        className={className ?? 'ili-vault-primary'}
      >
        {t('studio.displayPerf')} ›
      </button>
      {open && <DisplaySheet onClose={() => setOpen(false)} />}
    </>
  );
}
