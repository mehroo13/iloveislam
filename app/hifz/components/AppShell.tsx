// app/hifz/components/AppShell.tsx — the app shell for /hifz/* (spec §22,
// screenshot rebuild 2026-11-21).
//
// No bottom tab bar: no Tarteel screenshot has one, so the tabs are gone
// (SiteChrome no longer renders them). The destinations the tabs used to
// carry are reachable from the reader's hamburger drawer instead — the
// drawer worker (W4) added the nav link row there (Home, My Progress,
// Bookmarks, Goals, Challenges, Settings); this file owns no nav data. Plus: 4-step skippable
// onboarding (light screens in the reference style, our own wording —
// no copied logo, name or text; step 4 is Book Settings), theme
// application (light/dark/sepia), and the IndexedDB mirror migration
// (localStorage data is never lost).
'use client';

import { useEffect, useState } from 'react';
import { migrateToIdb } from '../lib/store';
import { useSyncUiPrefs, useT } from '../lib/i18n';
import { applyDisplayFromStorage } from '../lib/display-apply';
import BookSettings from './BookSettings';
import { useModalBackHandler } from './HifzShared';


/** Apply the saved theme (light/dark/sepia) + language (lang/dir) to
 *  <html>. The store (lib/i18n) is the live source: it reads
 *  `ili_hifz_settings_v1` after mount, applies it, and re-renders every
 *  subscriber when Settings changes it — no reload needed. */
export function ThemeApplier() {
  useSyncUiPrefs();
  useEffect(() => { applyDisplayFromStorage(); }, []);
  useEffect(() => {
    // One-time migration of existing localStorage progress into IndexedDB.
    void migrateToIdb();
  }, []);
  return null;
}

const ONBOARD_KEY = 'ili_onboarded_v1';

/** Onboarding — 4 steps, skippable, never asks for email/password.
 * Light screens in the reference style (light grey background, white card, dark
 * text, green accents) in our own words and our own eight-point-star
 * mark — no copied logo, name or wording. Steps 1–3 introduce the
 * coach; step 4 is Book Settings (mushaf edition + tajweed colours),
 * whose Continue finishes onboarding. Shown once; "Skip" is always
 * visible. */
export function Onboarding() {
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState(0);
  const t = useT();

  useEffect(() => {
    try {
      if (!localStorage.getItem(ONBOARD_KEY)) setVisible(true);
    } catch {
      /* storage unavailable — don't block the app */
    }
  }, []);

  const done = () => {
    try {
      localStorage.setItem(ONBOARD_KEY, '1');
    } catch {
      /* ignore */
    }
    setVisible(false);
  };

  // v1.8 (item 6): system Back steps back through onboarding
  // (first step = skip/close) instead of leaving the page under it.
  useModalBackHandler(visible, () => {
    if (step > 0) setStep(step - 1);
    else done();
    return true;
  });

  if (!visible) return null;

  const screens = [
    {
      title: t('ob.s1.title'),
      body: t('ob.s1.body'),
      bubbles: [
        { text: 'قُلْ هُوَ اللَّهُ أَحَدٌ', kind: 'correct' },
        { text: 'اللَّهُ الصَّمَدُ', kind: 'correct' },
      ],
    },
    {
      title: t('ob.s2.title'),
      body: t('ob.s2.body'),
      bubbles: [
        { text: 'قُلْ هُوَ اللَّهُ أَحَدٌ', kind: 'correct' },
        { text: 'لَمْ يَلِدْ وَلَمْ يُولَدْ', kind: 'mistake' },
      ],
    },
    {
      title: t('ob.s3.title'),
      body: t('ob.s3.body'),
      bubbles: [{ text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ', kind: 'correct' }],
    },
  ];
  const s = screens[Math.min(step, 2)];
  const isBookStep = step === 3;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('rb.shell.onboardingLabel')}
      className="fixed inset-0 z-[70] flex flex-col bg-page text-ink"
    >
      <div className="safe-pt-5 safe-px-5 flex items-center justify-between px-5">
        <p className="flex items-center gap-2 text-sm font-semibold tracking-wide">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" width={28} height={28} className="h-7 w-7" aria-hidden="true" />
          I LOVE ISLAM <span style={{ color: 'var(--t-accent-text)' }}>· HIFZ</span>
        </p>
        <button
          type="button"
          onClick={done}
          className="dash-chip-btn min-h-11 px-4 py-1.5 text-sm"
        >
          {t('ob.skip')}
        </button>
      </div>
      {isBookStep ? (
        <div className="safe-pb-8 flex-1 overflow-y-auto px-5 pt-4">
          <div className="mb-5 flex gap-2" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="h-1.5 flex-1 rounded-full" style={{ backgroundColor: i === step ? 'var(--t-accent)' : 'var(--t-chip-bg)' }} />
            ))}
          </div>
          <BookSettings onContinue={done} />
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-6 py-4">
            <div className="space-y-3">
              {s.bubbles.map((b, i) => (
                <p
                  key={i}
                  dir="rtl"
                  lang="ar"
                  className={`font-quran w-fit max-w-full rounded-2xl px-5 py-3 text-2xl leading-relaxed ${
                    b.kind === 'mistake'
                      ? 'text-white'
                      : 'dash-card'
                  }`}
                  style={b.kind === 'mistake' ? { backgroundColor: 'var(--reader-danger)' } : { color: 'var(--reader-ink)' }}
                >
                  {b.text}
                </p>
              ))}
            </div>
            <h2 className="mt-8 text-3xl font-bold leading-tight" style={{ color: 'var(--reader-ink)' }}>{s.title}</h2>
            <p className="mt-3 max-w-md text-base leading-relaxed" style={{ color: 'var(--reader-muted)' }}>{s.body}</p>
          </div>
          <div className="safe-pb-8 px-6">
            <div className="mb-4 flex gap-2" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className="h-1.5 flex-1 rounded-full" style={{ backgroundColor: i === step ? 'var(--t-accent)' : 'var(--t-chip-bg)' }} />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setStep(step + 1)}
              className="dash-press min-h-[52px] w-full rounded-full py-3.5 text-base font-bold" style={{ backgroundColor: 'var(--t-accent)', color: '#102E26' }}
            >
              {t('ob.next')}
            </button>
            <p className="mt-3 text-center text-xs" style={{ color: 'var(--reader-muted)' }}>
              {t('ob.freeNote')}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
