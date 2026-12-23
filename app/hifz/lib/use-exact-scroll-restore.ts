'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * Exact scroll-position restore for an inner scroller (v1.13).
 *
 * The old one-shot restore could land short when the returning
 * screen had not reached its full height yet; the resulting clamped
 * scroll event then overwrote the saved position with the short
 * value, so the next return was wrong too. This hook:
 * - never saves while a restore is in flight;
 * - reapplies the saved position as layout/content height settles;
 * - stops as soon as the user deliberately scrolls/touches;
 * - saves the exact position on every ordinary scroll and on demand
 *   (feature taps call `save` before navigating away).
 */
export function useExactScrollRestore(storageKey: string, active: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const restoringRef = useRef(false);

  const save = useCallback(() => {
    if (restoringRef.current) return;
    try {
      const el = ref.current;
      if (el) {
        window.sessionStorage.setItem(storageKey, String(Math.round(el.scrollTop)));
      }
    } catch {
      /* storage unavailable — the list starts at the top next time */
    }
  }, [storageKey]);

  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    let target = 0;
    try {
      target = Number(window.sessionStorage.getItem(storageKey) ?? '0');
    } catch {
      return;
    }
    if (!Number.isFinite(target) || target <= 0) {
      el.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    restoringRef.current = true;
    let cancelled = false;
    let stable = 0;
    const timers: number[] = [];
    let observer: ResizeObserver | null = null;

    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      restoringRef.current = false;
      observer?.disconnect();
      for (const timer of timers) window.clearTimeout(timer);
      el.removeEventListener('pointerdown', userTakeover);
      el.removeEventListener('wheel', userTakeover);
      el.removeEventListener('touchstart', userTakeover);
    };
    const userTakeover = () => {
      finish();
      // The user's own position from here is the one to remember.
      window.setTimeout(save, 0);
    };
    const apply = () => {
      if (cancelled || !el.isConnected) return;
      el.scrollTo({ top: target, behavior: 'instant' });
      if (Math.abs(el.scrollTop - target) <= 1) {
        stable += 1;
        if (stable >= 3) finish();
      } else {
        stable = 0;
      }
    };

    el.addEventListener('pointerdown', userTakeover, { passive: true });
    el.addEventListener('wheel', userTakeover, { passive: true });
    el.addEventListener('touchstart', userTakeover, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(apply);
      observer.observe(el);
      if (el.firstElementChild) observer.observe(el.firstElementChild);
    }
    apply();
    for (const delay of [16, 50, 120, 250, 500, 900, 1400]) {
      timers.push(window.setTimeout(apply, delay));
    }
    timers.push(window.setTimeout(finish, 1600));
    return finish;
  }, [active, save, storageKey]);

  // Scrolling a feature list should not synchronously write storage on
  // every event. Navigation still calls save() directly before leaving.
  const pending = useRef<number | null>(null);
  const onScroll = useCallback(() => {
    if (restoringRef.current || !active) return;
    if (pending.current !== null) clearTimeout(pending.current);
    pending.current = window.setTimeout(() => { pending.current = null; save(); }, 100);
  }, [save, active]);
  useEffect(() => {
    if (!active) return;
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      if (pending.current !== null) { clearTimeout(pending.current); pending.current = null; save(); }
    };
  }, [active, save]);
  return { ref, onScroll, save };
}
