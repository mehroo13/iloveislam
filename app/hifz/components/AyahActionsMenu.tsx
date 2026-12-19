// app/hifz/components/AyahActionsMenu.tsx — v1.7 (item 14/G11),
// v1.28 (Labs v1.27 adoption 1): native modal dialog.
//
// The accessible equivalent of the pointer/long-press Quran word
// actions. Every word is a plain <span> with pointer handlers and
// no keyboard exposure — making every word a focus stop would flood
// the focus order (6,236 ayahs × ~10 words), so instead there is ONE
// focusable control per ayah, at the ayah end next to the rosette:
// "Ayah options". It opens the same actions a sighted pointer user
// gets from tapping / pressing-and-holding words: Play this ayah,
// Hear it word by word, Tafsir, and Mistake details for any word
// the checker flagged in this ayah.
//
// v1.28: the panel is a native <dialog> portalled to document.body
// — OUTSIDE the scaled mushaf page, so zoom/Fit transforms can
// never shrink, offset or clip it. It is sized to the
// visualViewport (resize/scroll, rAF-throttled), shown with
// showModal() (open-attribute fallback), and dismisses on system
// Back (modal back registry), Escape (cancel), or backdrop tap.
// Focus moves to the Close button on open and returns to the
// trigger on close. Safe-area + ad-banner padding on every side
// (the banner never covers it), 48px targets, focus-visible
// outlines, reduced-motion-aware entry. RTL ordering is preserved:
// the trigger sits in the RTL line flow; Arabic labels inside
// carry dir="rtl" lang="ar", UI labels are the interface language,
// and the ayah number is bdi-isolated LTR.
//
// Recording states are NOT announced here: the live regions that
// report them (MicLiveFeedback role="status", the reader mic toast)
// announce state changes only — the per-word interim transcript is
// aria-hidden so TalkBack is not flooded with every recognised word
// or level update. TalkBack traversal itself still needs a real
// phone to verify (see the v1.7 report).

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../lib/i18n';
import type { ReaderMistake } from '../lib/reader-mistakes';
import { useModalBackHandler } from './HifzShared';
import WordByWord from './WordByWord';

function IconDots() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

const ROW_CLASS = 'flex items-center [overflow-wrap:anywhere]';

export default function AyahActionsMenu({
  verseKey,
  page,
  surahId,
  ayahNum,
  indopakText,
  mistakes,
  onPlayFromVerse,
  onRosetteClick,
  onMistakeWordClick,
  /** Mushaf lines: the trigger is screen-reader/focus only
   *  (sr-only until focused) so the printed-mushaf justification
   *  is untouched. Continuous layouts: a visible ⋯ button. */
  srOnlyTrigger = false,
}: {
  verseKey: string;
  page: number;
  surahId: number;
  ayahNum: number;
  /** The ayah's words (Indo-Pak text) for the word-by-word view. */
  indopakText: string;
  /** Words the checker flagged this take (engine key → mistake). */
  mistakes?: ReadonlyMap<string, ReaderMistake>;
  /** Play the recitation from this ayah. */
  onPlayFromVerse?: (verseKey: string, page: number, wordTarget?: { position: number; keys: string[] }, force?: boolean) => void;
  /** Open this ayah's tafsir sheet. */
  onRosetteClick?: (verseKey: string) => void;
  /** Open the mistake tooltip for one flagged word. */
  onMistakeWordClick?: (mistake: ReaderMistake, rect: DOMRect) => void;
  srOnlyTrigger?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [showWbw, setShowWbw] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const ayahMistakes = mistakes
    ? [...mistakes.values()].filter((m) => m.surah === surahId && m.ayah === ayahNum)
    : [];

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    setShowWbw(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  // System Back closes the dialog first (one level), like Escape.
  useModalBackHandler(open, () => {
    close();
    return true;
  });

  // Show the native modal, size it to the visualViewport, and put
  // focus on Close. The dialog lives in a portal on document.body,
  // outside the scaled page.
  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    try {
      if (!dialog.open) dialog.showModal();
    } catch {
      dialog.setAttribute('open', '');
    }
    const sizeToViewport = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      dialog.style.width = `${vv.width}px`;
      dialog.style.height = `${vv.height}px`;
      dialog.style.left = `${vv.offsetLeft}px`;
      dialog.style.top = `${vv.offsetTop}px`;
    };
    sizeToViewport();
    let raf = 0;
    const onViewportChange = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(sizeToViewport);
    };
    const vv = window.visualViewport;
    vv?.addEventListener('resize', onViewportChange);
    vv?.addEventListener('scroll', onViewportChange);
    window.addEventListener('resize', onViewportChange);
    closeRef.current?.focus();
    return () => {
      cancelAnimationFrame(raf);
      vv?.removeEventListener('resize', onViewportChange);
      vv?.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
      try {
        if (dialog.open) dialog.close();
      } catch {
        dialog.removeAttribute('open');
      }
    };
  }, [open ]);

  /* Open the mistake tooltip for one flagged word, anchored on the
     tapped row's rect (the parent positions the tooltip from it).
     Focus is not restored to the trigger — the tooltip is next. */
  const openMistake = (m: ReaderMistake, rect: DOMRect) => {
    close(false);
    onMistakeWordClick?.(m, rect);
  };

  return (
    <span className="relative inline-block align-middle">
      <button
        ref={triggerRef}
        type="button"
        aria-label={`${t('ayah.actionsTitle')} — ${surahId}:${ayahNum}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={
          srOnlyTrigger
            ? 'sr-only focus:not-sr-only focus:inline-flex focus:h-12 focus:w-12 focus:items-center focus:justify-center focus:rounded-full focus:bg-white focus:text-[#111827] focus:shadow focus:ring-2 focus:ring-[#15803D]'
            : 'hit-48 inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--reader-ink)] hover:bg-[var(--reader-chip)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]'
        }
      >
        <IconDots />
      </button>
      {open &&
        createPortal(
          <dialog
            ref={dialogRef}
            aria-label={t('ayah.actionsTitle')}
            data-testid="ayah-actions-dialog"
            className="ayah-action-dialog"
            onCancel={(e) => {
              // Escape: keep React state the single source of truth.
              e.preventDefault();
              close();
            }}
            onClick={(e) => {
              // Backdrop tap: the dialog element itself is the
              // backdrop area around the card.
              if (e.target === dialogRef.current) close();
              e.stopPropagation();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
          >
            <div className="ayah-action-card">
              <div className="ayah-action-head">
                <strong className="text-xs font-bold uppercase tracking-wide">
                  <bdi dir="ltr">
                    {surahId}:{ayahNum}
                  </bdi>
                </strong>
                <button
                  ref={closeRef}
                  type="button"
                  aria-label={t('common.close')}
                  onClick={() => close()}
                  className="flex shrink-0 items-center justify-center font-bold"
                >
                  ×
                </button>
              </div>
              <div className="ayah-action-list">
              {onPlayFromVerse && (
                <button
                  type="button"
                  onClick={() => {
                    close(false);
                    onPlayFromVerse(verseKey, page, undefined, true);
                  }}
                  className={ROW_CLASS}
                >
                  {t('ayah.playAyah')}
                </button>
              )}
              <button
                type="button"
                aria-expanded={showWbw}
                onClick={() => setShowWbw((v) => !v)}
                className={ROW_CLASS}
              >
                {t('ayah.hearWordByWord')}
              </button>
              {showWbw && (
                <div className="border-t border-[#E5E7EB] px-3 py-2">
                  <p className="text-xs text-[#6B7280]">{t('ayah.wordByWordHint')}</p>
                  <WordByWord surahId={surahId} ayah={ayahNum} indopakText={indopakText} />
                </div>
              )}
              {onRosetteClick && (
                <button
                  type="button"
                  onClick={() => {
                    close(false);
                    onRosetteClick(verseKey);
                  }}
                  className={ROW_CLASS}
                >
                  {t('ayah.tafsir')}
                </button>
              )}
              {onMistakeWordClick &&
                (ayahMistakes.length > 0 ? (
                  ayahMistakes.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={(e) =>
                        openMistake(m, (e.currentTarget as HTMLElement).getBoundingClientRect())
                      }
                      className={ROW_CLASS}
                    >
                      {t('ayah.mistakeDetails')}:{' '}
                      <span dir="rtl" lang="ar" className="font-quran">
                        {m.display}
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="px-3 py-2 text-sm text-[#6B7280]">{t('ayah.noMistakes')}</p>
                ))}
              <button
                type="button"
                onClick={() => close()}
                className={`${ROW_CLASS} text-[#6B7280]`}
              >
                {t('common.close')}
              </button>
              </div>
            </div>
          </dialog>,
          document.body,
        )}
    </span>
  );
}
