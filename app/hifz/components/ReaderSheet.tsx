'use client';

/* ReaderSheet + PracticeModeList — split out of MushafReader
 * (v1.12 smoothness): ReaderScreen imports only these two, and
 * importing them from MushafReader pulled the whole 604-page
 * mushaf reader (plus SurahList/MushafPageFrame) into the home
 * route's first-load JS. MushafReader re-exports both, so existing
 * imports (MushafPageView) keep working unchanged. */
import { useEffect, useState } from 'react';
import { useT } from '../lib/i18n';
import { MODE_EVENT, loadMode, type HifzMode } from '../lib/mode';
import { OutlineIcon, useModalBackHandler } from './HifzShared';

function IconClose({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/** Slide-over sheet (left = chapter list, right = reader settings).
 *  `dragHandle` replaces the big title bar with a small centred
 *  drag-handle pill + close button, like Tarteel's bottom sheet — used
 *  by the juz / surah lists drawer, whose first content is Recently
 *  Read, not a title. */
export function ReaderSheet({
  open,
  onClose,
  side,
  title,
  dragHandle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  side: 'left' | 'right';
  title: string;
  dragHandle?: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  // v1.8 (item 6): system Back closes the drawer, one level.
  useModalBackHandler(open, () => {
    onClose();
    return true;
  });
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-label={title} aria-modal="true">
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-black/40"
      />
      <div
        className={`absolute inset-y-0 flex w-full max-w-sm flex-col bg-white shadow-xl ${
          side === 'left' ? 'left-0' : 'right-0'
        }`}
      >
        {dragHandle ? (
          <div className="safe-pt-3 safe-px-4 flex items-center justify-between px-4 pb-1">
            <span className="w-11 shrink-0" aria-hidden="true" />
            <span aria-hidden="true" className="h-1.5 w-10 rounded-full bg-[#D1D5DB]" />
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
            >
              <IconClose className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <div className="safe-pt-3 safe-px-4 flex items-center justify-between gap-2 border-b border-[#E8EAED] px-4 pb-3">
            <h2 className="min-w-0 truncate text-base font-bold text-[#111827]">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
            >
              <IconClose className="h-5 w-5" />
            </button>
          </div>
        )}
        <div className="safe-pb-8 min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
      </div>
    </div>
  );
}

const PRACTICE_MODES: HifzMode[] = ['reading', 'recite', 'listen', 'memorise', 'test'];
const MODE_LABEL_KEYS: Record<HifzMode, string> = {
  reading: 'mode.reading',
  recite: 'mode.recite',
  listen: 'mode.listen',
  memorise: 'mode.memorise',
  test: 'mode.test',
};
const MODE_DESC_KEYS: Record<HifzMode, string> = {
  reading: 'mode.descReading',
  recite: 'mode.descRecite',
  listen: 'mode.descListen',
  memorise: 'mode.descMemorise',
  test: 'mode.descTest',
};
const MODE_ICONS: Record<HifzMode, string> = {
  reading: 'book',
  recite: 'mic',
  listen: 'headphones',
  memorise: 'eye',
  test: 'pencil',
};

/** All five practice modes as a list — the reader's replacement for the
 *  hidden global ModeSwitcher pill (see ModeSwitcher.tsx). The caller
 *  applies the mode in place when it can, else navigates. */
export function PracticeModeList({ onSelect }: { onSelect: (m: HifzMode) => void }) {
  const t = useT();
  const [current, setCurrent] = useState<HifzMode>('reading');
  useEffect(() => {
    setCurrent(loadMode());
    const onMode = (e: Event) => {
      const m = (e as CustomEvent<{ mode: HifzMode }>).detail?.mode;
      if (m) setCurrent(m);
    };
    window.addEventListener(MODE_EVENT, onMode);
    return () => window.removeEventListener(MODE_EVENT, onMode);
  }, []);
  return (
    <ul className="space-y-1">
      {PRACTICE_MODES.map((m) => (
        <li key={m}>
          <button
            type="button"
            onClick={() => onSelect(m)}
            aria-current={current === m}
            className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[#F3F4F6] ${
              current === m ? 'bg-[#E4FFF2]' : ''
            }`}
          >
            <span aria-hidden="true" className="mt-0.5 text-ink">
              <OutlineIcon name={MODE_ICONS[m]} />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-sm font-bold text-[#111827]">
                {t(MODE_LABEL_KEYS[m])}
                {current === m && (
                  <span className="rounded-full bg-[#15803D] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                    {t('mode.current')}
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-xs leading-snug text-[#6B7280]">
                {t(MODE_DESC_KEYS[m])}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
