'use client';

/* Immersive reading (v1.11): page only — no header, no search bar,
 * no bottom toolbar, banner hidden. Enter from the expand button;
 * a plain tap on the page brings the controls back (swipes and
 * scrolls still turn/scroll pages and never exit). A brief hint on
 * entry says how to get out, then fades — nothing stays on screen. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { broadcastImmersive } from '../lib/immersive';
import { useT } from '../lib/i18n';

export function IconExpand({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

export function useImmersive() {
  const [immersive, setImmersive] = useState(false);
  const [hint, setHint] = useState(false);
  const tapRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const suppressClickRef = useRef(false);

  const set = useCallback((on: boolean) => {
    setImmersive(on);
    broadcastImmersive(on);
    setHint(on);
  }, []);

  // Never leave the banner hidden if the screen unmounts immersed.
  useEffect(() => () => broadcastImmersive(false), []);

  useEffect(() => {
    if (!hint) return;
    const id = window.setTimeout(() => setHint(false), 2600);
    return () => window.clearTimeout(id);
  }, [hint]);

  // Escape exits (keyboard / switch access).
  useEffect(() => {
    if (!immersive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [immersive, set]);

  /** Pointer handlers for the page area: a short, still tap exits;
   *  a drag/swipe/scroll does not. The click that follows an exit
   *  tap is swallowed so it cannot also play a word / peek. */
  const tapHandlers = {
    onPointerDownCapture: (e: React.PointerEvent) => {
      // A suppressed exit-tap click that never fired (pointer
      // cancelled) must not swallow the NEXT genuine tap's click.
      suppressClickRef.current = false;
      tapRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
    },
    onPointerUpCapture: (e: React.PointerEvent) => {
      const d = tapRef.current;
      tapRef.current = null;
      if (!immersive || !d) return;
      if ((e.target as HTMLElement).closest?.('[data-immersive-edge]')) return;
      const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
      if (moved < 12 && Date.now() - d.t < 500) {
        suppressClickRef.current = true;
        set(false);
      }
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };

  return { immersive, setImmersive: set, hint, tapHandlers };
}

export function ImmersiveHint({ show }: { show: boolean }) {
  const t = useT();
  if (!show) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4" style={{ bottom: 'calc(2.5rem + var(--sab))' }} role="status">
      <p className="rounded-full bg-[#102E26]/90 px-4 py-2 text-sm font-semibold text-white shadow-lg">
        {t('reader.immersiveHint')}
      </p>
    </div>
  );
}
