'use client';

// app/components/OpeningScreen.tsx — v1.12 Bismillah opening screen.
//
// v1.11 bug (Mehran's phone): tapping Back from ANY feature landed on
// the Bismillah screen and it STUCK — the app had to be closed. Root
// cause: the old screen was a server-rendered <div> plus an external
// <script src="/opening.js"> that hid it. On a soft (client-side)
// navigation back home (feature back links are href="/?dashboard=1"),
// React re-rendered the div visible, but React 19 hoists/dedupes
// <script src> resources, so opening.js never re-executed and nothing
// ever hid the div again.
//
// This component owns the screen end to end, with three independent
// dismissal layers so it can never stick:
//   1. A tiny parser-blocking inline script right after the div hides
//      it before first paint on the website / when already seen
//      (pre-hydration only — it is NOT the mechanism of record).
//   2. useLayoutEffect runs on EVERY mount, including soft-nav
//      remounts, before paint: it shows the screen only for a genuine
//      cold launch of the packaged app and removes it immediately in
//      every other case. Timers fade + unmount it after the hold.
//   3. A CSS animation fallback (.ili-opening in globals.css) fades
//      it to opacity 0 / visibility hidden / pointer-events none on
//      its own, even if JS timers never fire or hydration fails.
// A tap also dismisses it instantly.
//
// Shown ONLY when every gate passes (fail closed — any doubt hides):
//   - packaged app (window.Capacitor present; never the website),
//   - not seen this launch (module flag — survives soft navigation),
//   - not seen this session (sessionStorage — survives a reload),
// (No history.length gate: some WebViews start on about:blank, so a
// genuine cold launch can have history.length 2 and the greeting
// would never show. Module + session flags already guarantee
// once-only; a deep-link-then-back first home mount greeting once
// and fading is the acceptable trade.)
//
// Hydration: the first client render is byte-identical to the server
// render (visible div, no style), so there is no mismatch. The inline
// script may add style="display:none" before hydration — exactly what
// opening.js did in v1.11 — and suppressHydrationWarning covers that
// one attribute; the layout effect then aligns React state before
// paint. Home route only: root-layout markup repeats in ~7,000 static
// pages and blew the 150 MB cap in v1.11.

import { useLayoutEffect, useEffect, useRef, useState } from 'react';

const SEEN_KEY = 'ili_opening_seen';
// v1.14 (Mehran: opening took too long): hold+fade 600ms total,
// well under the old 1100+400ms. Cream design, once-only gates,
// tap-dismiss and the CSS fallback are unchanged.
const HOLD_MS = 350;
const FADE_MS = 250;

// Module-level: one JS realm per app launch, so this survives every
// soft navigation and is the primary "once per launch" record.
let seenThisLaunch = false;

// useLayoutEffect warns when it runs during SSR (static export);
// on the server it is a no-op effect, on the client the real thing.
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

type Phase = 'show' | 'fade' | 'gone';

function markSeen() {
  seenThisLaunch = true;
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage unavailable (private mode etc.) — the module flag and
    // the CSS fallback still guarantee once-only / never-stick.
  }
}

function shouldShowOnColdLaunch(): boolean {
  try {
    if (seenThisLaunch) return false;
    if (typeof (window as unknown as { Capacitor?: unknown }).Capacitor === 'undefined') {
      return false; // website — never show
    }
    if (sessionStorage.getItem(SEEN_KEY) === '1') return false;
    return true;
  } catch {
    return false; // any doubt: hide
  }
}

export default function OpeningScreen() {
  const [phase, setPhase] = useState<Phase>('show');
  const startedRef = useRef(false);

  useIsomorphicLayoutEffect(() => {
    // StrictMode double-invokes effects on the same instance in dev:
    // startedRef distinguishes that (reschedule the timers) from a
    // genuine remount after soft navigation (new ref, module flag
    // set -> hide before paint).
    if (!startedRef.current) {
      startedRef.current = true;
      if (!shouldShowOnColdLaunch()) {
        markSeen();
        setPhase('gone');
        return;
      }
      markSeen();
    }
    const fade = setTimeout(() => setPhase('fade'), HOLD_MS);
    const gone = setTimeout(() => setPhase('gone'), HOLD_MS + FADE_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(gone);
    };
  }, []);

  if (phase === 'gone') return null;

  return (
    <>
      <div
        id="ili-opening"
        className={phase === 'fade' ? 'ili-opening ili-opening-hide' : 'ili-opening'}
        aria-hidden="true"
        suppressHydrationWarning
        onClick={() => setPhase('gone')}
      >
        بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
      </div>
      {/* Pre-hydration guard only: hides the server-rendered div
          before first paint on the website / when already seen, so
          there is no cream flash while JS loads. It deliberately
          does NOT set the seen flag — the component above is the
          mechanism of record on every mount, soft nav included. */}
      <script
        dangerouslySetInnerHTML={{
          __html:
            "(function(){var el=document.getElementById('ili-opening');if(!el)return;var seen=false;try{seen=sessionStorage.getItem('ili_opening_seen')==='1'}catch(e){}if(typeof window.Capacitor==='undefined'||seen){el.style.display='none'}})();",
        }}
      />
    </>
  );
}
