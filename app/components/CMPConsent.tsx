'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useT } from '../hifz/lib/i18n';
import { isCapacitorApp } from '../hifz/lib/mic-state';

const ADS_CLIENT = 'ca-pub-2264561932019289';
const GA_MEASUREMENT_ID = 'G-4BDTXNC58M';

// Cookie / ads consent (2026-11-21 SEO + AdSense fix; flash fix 2026-11-30).
//
// The banner starts HIDDEN (showBanner starts false) and is only shown
// after hydration, when the client-side effect has read localStorage
// and found no stored choice. It must NOT be rendered in the
// server-rendered HTML: localStorage is invisible to SSR, so a banner
// rendered on the server is visible on first paint and then unmounted
// by hydration the moment a stored choice is found — that flip was the
// millisecond flash returning users saw (banner gone ~500–600ms after
// load, faster on a warm-cache phone). Starting hidden means a
// returning user never sees the banner at all, and a fresh user sees
// it a beat after hydration — and it then STAYS until they choose.
// Declining loads nothing; accepting loads the AdSense and Analytics
// scripts. The choice is stored on the device only, and the app works
// fully either way.
//
// The storage key changed in 2026-11-21 because the version before the
// banner silently wrote `ads_consent=granted` into localStorage on first
// visit and loaded ads without ever asking — that was not a real choice.
// Every stored value under the old key is ignored (and deleted), so
// every visitor is asked once, properly. That old silent grant is also
// why the banner never appeared in the live browser check: the test
// browser already held it.
const CONSENT_KEY = 'ili_ads_consent';
const LEGACY_CONSENT_KEY = 'ads_consent';

export default function CMPConsent() {
  const t = useT();
  const pathname = usePathname();
  const countedPathRef = useRef<string | null>(null);
  const [showBanner, setShowBanner] = useState(false);

  // Visitor counting (2026-12-29 stability plan): GA was loaded once
  // with the first page_path only, so every in-app (SPA) navigation
  // after that was invisible and traffic source could not be read.
  // Count each route change as a page_view — only after consent has
  // loaded GA (gtagLoaded), never before, never in the packaged app.
  // Privacy-safe: anonymised IP, no Google Signals/ad personalisation
  // from analytics, no audio, no identity, no query strings (paths
  // only, so surah/ayah params and tokens never leave the device).
  useEffect(() => {
    if (!pathname || isCapacitorApp()) return;
    const w = window as any;
    if (!w.gtagLoaded || typeof w.gtag !== 'function') return;
    if (countedPathRef.current === pathname) return;
    if (countedPathRef.current === null) {
      // First route was already counted by the GA config call.
      countedPathRef.current = pathname;
      return;
    }
    countedPathRef.current = pathname;
    w.gtag('event', 'page_view', {
      page_path: pathname,
      page_location: window.location.origin + pathname,
      page_referrer: document.referrer || undefined,
    });
  }, [pathname]);

  useEffect(() => {
    // Packaged app: never show the website cookie banner and never
    // load AdSense/GA in the WebView (AdMob + UMP there instead).
    // Website behaviour unchanged: window.Capacitor is undefined.
    if (isCapacitorApp()) return;
    try {
      // Drop the old silently-written grant: it was never a real choice.
      localStorage.removeItem(LEGACY_CONSENT_KEY);
      const v = localStorage.getItem(CONSENT_KEY);
      if (v === 'granted') {
        updateConsent(true);
        loadAds();
        loadAnalytics();
        // Stay hidden: this visitor already chose.
      } else if (v === 'denied') {
        // Stay hidden: this visitor already chose.
      } else {
        // No stored choice: show the banner (it stays until they choose).
        setShowBanner(true);
      }
    } catch {
      // Storage unavailable: fail OPEN to asking, so the visitor can
      // still choose (ads/analytics stay unloaded until they accept).
      setShowBanner(true);
    }
  }, []);

  function choose(granted: boolean) {
    try {
      localStorage.setItem(CONSENT_KEY, granted ? 'granted' : 'denied');
    } catch {}
    setShowBanner(false);
    if (granted) {
      updateConsent(true);
      loadAds();
      loadAnalytics();
    }
  }

  function updateConsent(granted: boolean) {
    const w = window as any;
    w.dataLayer = w.dataLayer || [];
    function gtag(...args: any[]) { w.dataLayer.push(args); }
    gtag('consent', 'update', {
      ad_storage: granted ? 'granted' : 'denied',
      ad_user_data: granted ? 'granted' : 'denied',
      ad_personalization: granted ? 'granted' : 'denied',
      analytics_storage: granted ? 'granted' : 'denied',
    });
  }

  function loadAds() {
    if (typeof window === 'undefined') return;
    // Never load AdSense on reader/recitation routes: Auto-ads anchor
    // overlays broke the Mushaf reader on iPhone (2026-12-20).
    if (/^\/$|^\/hifz\/mushaf|^\/hifz\/recite|^\/hifz\/test|^\/hifz\/voice-search|^\/hifz\/practice|^\/hifz\/memorize|^\/hifz\/diagnostics/.test(window.location.pathname)) return;
    if ((window as any).adsbygoogleLoaded || document.querySelector('script[src*="adsbygoogle.js"]')) return;
    const s = document.createElement('script');
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADS_CLIENT}`;
    s.async = true;
    s.crossOrigin = 'anonymous';
    document.head.appendChild(s);
    (window as any).adsbygoogleLoaded = true;
  }

  function loadAnalytics() {
    if (typeof window === 'undefined') return;
    if ((window as any).gtagLoaded) return;
    const s = document.createElement('script');
    s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
    s.async = true;
    document.head.appendChild(s);

    const inline = document.createElement('script');
    inline.innerHTML = `window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config','${GA_MEASUREMENT_ID}',{page_path: location.pathname, page_referrer: document.referrer || undefined, transport_type:'beacon', anonymize_ip:true, allow_google_signals:false, allow_ad_personalization_signals:false});`;
    document.head.appendChild(inline);
    (window as any).gtagLoaded = true;
    // The config call counts this route; SPA changes after it are
    // counted by the pathname effect above.
    countedPathRef.current = window.location.pathname;
  }

  if (!showBanner) return null;

  return (
    <div
      role="dialog"
      aria-label={t('consent.aria')}
      // z-[100]: the banner must stay visible and tappable until the
      // visitor chooses — it is the TOPMOST app layer. It used to sit
      // at z-[66], BELOW the first-visit onboarding overlay (fixed
      // inset-0 z-[70], opaque) and the reader sheets (z-[80]/z-[85]),
      // so on a fresh device it flashed on first paint and then
      // "disappeared below" behind onboarding, with Accept/Decline
      // unreachable. Only the keyboard-focus skip link (z-9999, shown
      // on focus only) sits above it.
      // paddingBottom: safe-area inset so the buttons clear the phone's
      // home indicator / browser toolbar; falls back to the py-3
      // padding when env() is unsupported. v1.12: + the AdMob banner
      // reserve — this banner is not gated out of the packaged app,
      // and the native banner overlays the WebView regardless of
      // z-index, so Accept/Decline must sit above its reserve.
      // 0px on the website: web layout unchanged.
      className="fixed inset-x-0 bottom-0 z-[100] border-t border-[#e5e0d3] bg-white/95 px-4 py-3 shadow-[0_-4px_24px_rgba(0,0,0,0.08)] backdrop-blur"
      style={{
        paddingBottom:
          'calc(0.75rem + env(safe-area-inset-bottom, 0px) + var(--ili-ad-banner-h, 0px))',
      }}
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-relaxed text-[#1C2420]">
          {t('consent.text')}{' '}
          <a href="/privacy" className="font-semibold text-[#15803D] underline">
            {t('consent.privacyPolicy')}
          </a>
        </p>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={() => choose(false)}
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#e5e0d3] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:bg-[#FFFBF2]"
          >
            {t('consent.decline')}
          </button>
          <button
            type="button"
            onClick={() => choose(true)}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
          >
            {t('consent.accept')}
          </button>
        </div>
      </div>
    </div>
  );
}
