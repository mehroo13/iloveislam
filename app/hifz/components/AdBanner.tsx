'use client';

/* ------------------------------------------------------------------ */
/*  AdMob bottom banner (v1.9) — packaged app only.                   */
/*                                                                    */
/*  One small anchored adaptive banner at the very bottom. No         */
/*  interstitials, no pop-ups, no app-open ads — banner APIs only.    */
/*                                                                    */
/*  The native banner is an overlay ABOVE the WebView; it does not    */
/*  move HTML. This component reserves layout space for it via the   */
/*  --ili-ad-banner-h CSS variable (consumed in globals.css by the    */
/*  .safe-pb-* / .safe-bottom-* / .mic-dock-safe / .sheet-panel       */
/*  utilities and the reader root), seeded from                       */
/*  getAdaptiveBannerSize() BEFORE the first show and kept in step    */
/*  by the SizeChanged event. The plugin already adds the gesture-    */
/*  bar inset natively, so the CSS reserve is the banner height ON    */
/*  TOP of the existing --sab padding — no double-counting, and the   */
/*  banner never covers Quran text, the reader footer, the mic dock  */
/*  or any control.                                                   */
/*                                                                    */
/*  Hidden while reciting: driven by the MIC_LIVE_EVENT broadcast     */
/*  (lib/mic-state.ts, fed by ReaderScreen + RecitationCoach through  */
/*  isLiveMicState). The reserved height is KEPT while hidden so the  */
/*  Quran text does not jump at take start/stop.                      */
/*                                                                    */
/*  Failure behaviour: if consent/initialize fails, no space is ever  */
/*  reserved and the app works exactly as before. Once space is       */
/*  reserved it stays reserved for the session (no-fill may fill on   */
/*  the SDK's next refresh; collapsing would make text jump).         */
/*                                                                    */
/*  Web build: isCapacitorApp() is false, so this renders null,       */
/*  fetches nothing and changes no layout. The plugin itself is       */
/*  dynamically imported so it never enters the website's initial     */
/*  bundle path.                                                      */
/* ------------------------------------------------------------------ */

import { useEffect } from 'react';
import { isCapacitorApp, MIC_LIVE_EVENT } from '../lib/mic-state';
import { bannerUnitForMode, resolveAdsMode } from '../lib/ads-config';
import { IMMERSIVE_EVENT } from '../lib/immersive';

/** Module-level guard: React StrictMode double-mounts effects in dev,
 *  and the banner is a singleton native view — start it once. */
let bannerStarted = false;

function setReservedHeight(px: number): void {
  try {
    document.documentElement.style.setProperty(
      '--ili-ad-banner-h',
      `${Math.max(0, Math.round(px))}px`,
    );
  } catch {
    /* layout reserve failure must never break the app */
  }
}

export default function AdBanner() {
  useEffect(() => {
    if (bannerStarted || !isCapacitorApp()) return;
    bannerStarted = true;
    let cancelled = false;
    let hiddenForReciting = false;
    let hiddenForImmersive = false;
    let bannerShown = false;
    let lastHeight = 0;
    const cleanups: Array<() => void> = [];

    void (async () => {
      try {
        const mode = await resolveAdsMode();
        if (cancelled) return;
        const {
          AdMob,
          AdmobConsentStatus,
          BannerAdPluginEvents,
          BannerAdPosition,
          BannerAdSize,
          MaxAdContentRating,
        } = await import('@capacitor-community/admob');
        if (cancelled) return;

        /* Consent first (UMP), then initialize, then show — the
           sequence Google requires. A consent failure blocks real
           ads; test ads may still show (demo unit, no account). */
        try {
          let consent = await AdMob.requestConsentInfo();
          if (
            consent.status === AdmobConsentStatus.REQUIRED &&
            consent.isConsentFormAvailable
          ) {
            consent = await AdMob.showConsentForm();
          }
          if (!consent.canRequestAds) return;
        } catch {
          if (mode === 'real') return;
        }
        if (cancelled) return;

        await AdMob.initialize({
          // Family-safe ad content for a Quran app (13+ audience).
          maxAdContentRating: MaxAdContentRating.General,
          tagForChildDirectedTreatment: false,
          tagForUnderAgeOfConsent: false,
        });
        if (cancelled) return;

        /* Listeners before showBanner so no size event is missed. */
        const sizeHandle = await AdMob.addListener(
          BannerAdPluginEvents.SizeChanged,
          (size) => {
            if (size.height > 0) {
              lastHeight = size.height;
              setReservedHeight(size.height);
            }
            /* height 0 = hidden/removed/failed: keep the last
               reservation so layout never jumps mid-session. */
          },
        );
        cleanups.push(() => void sizeHandle.remove().catch(() => {}));

        /* Pre-seed the reserve so content does not jump when the ad
           lands; identical in test and real mode. */
        try {
          const seed = await AdMob.getAdaptiveBannerSize();
          if (seed.height > 0) {
            lastHeight = seed.height;
            setReservedHeight(seed.height);
          }
        } catch {
          /* SizeChanged will set it when the banner lands */
        }
        if (cancelled) return;

        /* Hide while reciting or in immersive reading (v1.11),
           show again after. Either one hides; both must clear
           before the banner returns. */
        const applyHidden = () => {
          if (!bannerShown) return;
          if (hiddenForReciting || hiddenForImmersive) {
            void AdMob.hideBanner().catch(() => {});
          } else {
            void AdMob.resumeBanner().catch(() => {});
            if (lastHeight > 0) setReservedHeight(lastHeight);
          }
        };
        const onMicLive = (e: Event) => {
          const live = !!(e as CustomEvent<{ live?: boolean }>).detail?.live;
          if (live === hiddenForReciting) return;
          hiddenForReciting = live;
          applyHidden();
        };
        window.addEventListener(MIC_LIVE_EVENT, onMicLive);
        cleanups.push(() => window.removeEventListener(MIC_LIVE_EVENT, onMicLive));
        const onImmersive = (e: Event) => {
          const on = !!(e as CustomEvent<{ on?: boolean }>).detail?.on;
          if (on === hiddenForImmersive) return;
          hiddenForImmersive = on;
          applyHidden();
        };
        window.addEventListener(IMMERSIVE_EVENT, onImmersive);
        cleanups.push(() => window.removeEventListener(IMMERSIVE_EVENT, onImmersive));
        hiddenForReciting = !!(
          window as unknown as { __iliMicLive?: boolean }
        ).__iliMicLive;
        hiddenForImmersive = !!(
          window as unknown as { __iliImmersive?: boolean }
        ).__iliImmersive;

        /* Rotation / width change: re-seed the reserve. */
        const onResize = () => {
          void AdMob.getAdaptiveBannerSize()
            .then((s) => {
              if (s.height > 0) {
                lastHeight = s.height;
                setReservedHeight(s.height);
              }
            })
            .catch(() => {});
        };
        window.addEventListener('resize', onResize);
        cleanups.push(() => window.removeEventListener('resize', onResize));

        await AdMob.showBanner({
          adId: bannerUnitForMode(mode),
          adSize: BannerAdSize.ADAPTIVE_BANNER,
          position: BannerAdPosition.BOTTOM_CENTER,
          margin: 0,
        });
        bannerShown = true;
        /* A take may already be live (banner finished loading
           mid-recitation): honour it immediately. */
        if (hiddenForReciting || hiddenForImmersive) {
          void AdMob.hideBanner().catch(() => {});
        }
      } catch {
        /* Plugin/SDK failure: app works exactly as before. Any
           reservation already made stays (stable layout); if none
           was made, nothing changes at all. */
      }
    })();

    return () => {
      cancelled = true;
      for (const fn of cleanups) fn();
      /* Root layout never unmounts in practice; do not removeBanner
         or clear the reserve here — a StrictMode remount must not
         tear the singleton banner down. */
    };
  }, []);

  return null;
}
