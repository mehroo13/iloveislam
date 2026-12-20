'use client';

// Reserved header/footer AdSense slots (2026-12-20, Mehran).
// Arrangement: fixed-height responsive container in normal document
// flow — below the page header / above the page footer, never an
// overlay, never over content or tools. Height is reserved up front
// (no layout shift when an ad fills); the slot collapses entirely
// until AdSense is approved, a slot ID is configured, consent is
// granted, and an ad actually fills (data-ad-status="filled").
// Excluded routes: Mushaf reader, recite/mic, test, voice search and
// the home reader — ads never appear on recitation screens.
// Manual units need slot IDs from AdSense > Ads > By ad unit:
// set NEXT_PUBLIC_ADSENSE_SLOT_HEADER / _FOOTER in Vercel env.
// Until then Auto ads (script in layout head) is the serving path,
// with page exclusions configured in the AdSense console.

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { isCapacitorApp } from '../hifz/lib/mic-state';

const ADS_CLIENT = 'ca-pub-2264561932019289';
const SLOTS = {
  header: process.env.NEXT_PUBLIC_ADSENSE_SLOT_HEADER || '',
  footer: process.env.NEXT_PUBLIC_ADSENSE_SLOT_FOOTER || '',
} as const;

const EXCLUDED = [
  /^\/$/,
  /^\/hifz\/mushaf/,
  /^\/hifz\/recite/,
  /^\/hifz\/test/,
  /^\/hifz\/voice-search/,
  /^\/hifz\/practice/,
  /^\/hifz\/memorize/,
  /^\/hifz\/diagnostics/,
];

export default function AdSlot({ position }: { position: 'header' | 'footer' }) {
  const pathname = usePathname() || '';
  const slot = SLOTS[position];
  const insRef = useRef<HTMLModElement>(null);
  const [filled, setFilled] = useState(false);
  const [consented, setConsented] = useState(false);

  const excluded = EXCLUDED.some((re) => re.test(pathname));

  useEffect(() => {
    if (isCapacitorApp()) return;
    try {
      setConsented(localStorage.getItem('ili_ads_consent') === 'granted');
    } catch {}
  }, [pathname]);

  useEffect(() => {
    if (!slot || excluded || !consented || isCapacitorApp()) return;
    const ins = insRef.current;
    if (!ins) return;
    try {
      ((window as any).adsbygoogle = (window as any).adsbygoogle || []).push({});
    } catch {}
    const check = () => setFilled(ins.getAttribute('data-ad-status') === 'filled');
    const mo = new MutationObserver(check);
    mo.observe(ins, { attributes: true, attributeFilter: ['data-ad-status'] });
    const t = setTimeout(check, 4000);
    return () => { mo.disconnect(); clearTimeout(t); };
  }, [slot, excluded, consented, pathname]);

  if (excluded) return null;

  // Collapsed until configured + consented + filled: no empty gap,
  // no shift. Once filled, reserved height already held the space.
  const active = Boolean(slot && consented);
  return (
    <div
      aria-label="Advertisement"
      data-ad-position={position}
      className="mx-auto w-full max-w-3xl px-4"
      style={{
        display: active ? 'block' : 'none',
        minHeight: filled ? undefined : 90,
        maxHeight: 250,
        overflow: 'hidden',
        marginTop: position === 'header' ? 8 : 16,
        marginBottom: position === 'header' ? 16 : 8,
      }}
    >
      {active && (
        <ins
          ref={insRef}
          className="adsbygoogle"
          style={{ display: 'block' }}
          data-ad-client={ADS_CLIENT}
          data-ad-slot={slot}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      )}
    </div>
  );
}

// Reader slot (Mehran correction 2026-12-20): most people use the
// Mushaf reader, so ads show there too — in the reserved bottom
// strip the reader already keeps clear via --ili-ad-banner-h (same
// mechanism as the app AdMob banner). Fixed at the very bottom,
// height reserved before fill, Quran words/controls/mic pill sit
// above the reserve and are never covered. Hidden while reciting
// or immersive (reserve kept, no jump). Collapsed entirely until
// slot ID configured + consent granted. Website only.
import { MIC_LIVE_EVENT } from '../hifz/lib/mic-state';
import { IMMERSIVE_EVENT } from '../hifz/lib/immersive';

const READER_SLOT = process.env.NEXT_PUBLIC_ADSENSE_SLOT_READER || '';
const READER_H = 90;

export function ReaderAdSlot() {
  const pathname = usePathname() || '';
  const insRef = useRef<HTMLModElement>(null);
  const [consented, setConsented] = useState(false);
  const [hidden, setHidden] = useState(false);
  const onReader = pathname === '/' || /^\/hifz\/mushaf/.test(pathname);
  const active = Boolean(READER_SLOT && consented && onReader);

  useEffect(() => {
    if (isCapacitorApp()) return;
    try { setConsented(localStorage.getItem('ili_ads_consent') === 'granted'); } catch {}
  }, [pathname]);

  useEffect(() => {
    if (!active || isCapacitorApp()) return;
    document.documentElement.style.setProperty('--ili-ad-banner-h', `${READER_H}px`);
    try { ((window as any).adsbygoogle = (window as any).adsbygoogle || []).push({}); } catch {}
    const mic = (e: Event) => setHidden(Boolean((e as CustomEvent).detail?.live));
    const imm = (e: Event) => setHidden(Boolean((e as CustomEvent).detail?.on));
    window.addEventListener(MIC_LIVE_EVENT, mic);
    window.addEventListener(IMMERSIVE_EVENT, imm);
    return () => {
      window.removeEventListener(MIC_LIVE_EVENT, mic);
      window.removeEventListener(IMMERSIVE_EVENT, imm);
      document.documentElement.style.setProperty('--ili-ad-banner-h', '0px');
    };
  }, [active, pathname]);

  if (!active) return null;
  return (
    <div
      aria-label="Advertisement"
      data-ad-position="reader"
      style={{
        position: 'fixed', left: 0, right: 0, bottom: 0, height: READER_H,
        zIndex: 30, overflow: 'hidden', visibility: hidden ? 'hidden' : 'visible',
        background: 'var(--t-page, #fff)',
      }}
    >
      <ins ref={insRef} className="adsbygoogle" style={{ display: 'block', height: READER_H }}
        data-ad-client={ADS_CLIENT} data-ad-slot={READER_SLOT}
        data-ad-format="horizontal" data-full-width-responsive="true" />
    </div>
  );
}
