// app/hifz/components/ReaderGift.tsx — the "Welcome / Gift"
// full-screen overlay. Opens from the gift icon in the reader's top
// bar. Copy is ours. v1.14 premium pass (Mehran: "it should be one
// of the best as well"): emerald/teal/gold family matching the
// Dashboard premium pass — layered mint/teal/gold washes, gift hero
// on a soft disc with a gold ring, refined type hierarchy, premium
// feature card, emerald/teal phone previews (the old orange/red
// clash is gone), gold-gradient CTA. Visual-only: same copy, same
// structure, banner reserve untouched. X and the CTA close the
// overlay and return to the reader exactly as it was (page and
// position preserved — see ReaderScreen). Never auto-shows.

'use client';

import { afterPaint } from '../lib/after-paint';
import { useEffect, useState } from 'react';
import { loadProgress } from '../progress';
import { ALL_SURAHS } from '../surahs';
import { useT } from '../lib/i18n';

const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';

/* ---------------------------------------------------------------- */
/*  Icons (inline SVG, our own).                                     */
/* ---------------------------------------------------------------- */

function IconClose() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" style={{ stroke: INK }} strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

// 3D-style green and blue gift box — our own drawing.
function IconGiftLarge() {
  return (
    <svg viewBox="0 0 180 140" className="h-[112px] w-[148px]" aria-hidden="true">
      <defs>
        <linearGradient id="giftBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#34D399" />
          <stop offset="0.5" stopColor="#0B6B3A" />
          <stop offset="1" stopColor="#0B5F57" />
        </linearGradient>
        <linearGradient id="giftLid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7BE3A8" />
          <stop offset="1" stopColor="#34D399" />
        </linearGradient>
        <linearGradient id="giftRibbon" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FCD34D" />
          <stop offset="1" stopColor="#E8B33C" />
        </linearGradient>
      </defs>
      {/* Bow */}
      <path d="M90 48 C72 22 44 20 47 38 C49 53 72 51 90 48 Z" fill="#0B6B3A" />
      <path d="M90 48 C108 22 136 20 133 38 C131 53 108 51 90 48 Z" fill="#0B5F57" />
      <circle cx="90" cy="48" r="8" fill="#E8B33C" />
      {/* Lid */}
      <rect x="38" y="54" width="104" height="22" rx="5" fill="url(#giftLid)" />
      {/* Body */}
      <rect x="46" y="76" width="88" height="58" rx="5" fill="url(#giftBody)" />
      {/* Ribbon down the front */}
      <rect x="82" y="54" width="16" height="80" fill="url(#giftRibbon)" />
      {/* Sheen */}
      <ellipse cx="66" cy="92" rx="12" ry="18" fill="#FFFFFF" opacity="0.22" />
    </svg>
  );
}

// Green and gold badge / medal with a white checkmark — our own.
function IconBadge() {
  return (
    <svg viewBox="0 0 56 56" className="h-[52px] w-[52px] shrink-0" aria-hidden="true">
      <path d="M19 40 L14 54 L22 47 L27 54 L27 40 Z" fill="#E8B33C" />
      <path d="M37 40 L42 54 L34 47 L29 54 L29 40 Z" fill="#D97706" />
      <circle cx="28" cy="22" r="19" fill="#FCD34D" />
      <circle cx="28" cy="22" r="14.5" fill="#0B6B3A" />
      <path d="M21 22.5l4.8 4.8L35.5 17" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ---------------------------------------------------------------- */
/*  Placeholder phone images (our own simple designs).               */
/* ---------------------------------------------------------------- */

// Mini phone showing mushaf-like lines with a couple of coloured
// words — suggests mistake detection on the page.
function PhoneMistake() {
  const t = useT();
  return (
    <div
      className="relative flex h-[120px] items-center justify-center overflow-hidden"
      style={{ background: 'radial-gradient(120% 120% at 85% -10%, rgba(252,211,77,0.35) 0%, rgba(252,211,77,0) 55%), linear-gradient(135deg, #0B6B3A 0%, #0B5F57 100%)' }}
    >
      <div className="relative h-[102px] w-[80px] rounded-[10px] border-2 border-[#1F2937] bg-white shadow-lg">
        <div className="border-b border-[#E5E7EB] px-1.5 py-1 text-center text-[6px] font-bold tracking-wide text-[#6B7280]">
          {t('gift.phoneChapter')}
        </div>
        <div dir="rtl" lang="ar" className="font-quran px-1.5 pt-1 text-center text-[8px] leading-[1.9] text-[#111827]">
          بِسْمِ اللَّهِ <span className="text-[#DC2626]">الرَّحْمَٰنِ</span>
          <br />
          الرَّحِيمِ الْحَمْدُ <span className="text-[#15803D]">لِلَّهِ</span>
          <br />
          رَبِّ الْعَالَمِينَ
        </div>
        <div className="mt-1 flex justify-center gap-2">
          <span className="flex h-3 w-3 items-center justify-center rounded-full border border-[#9CA3AF] text-[6px] text-[#6B7280]">١</span>
          <span className="flex h-3 w-3 items-center justify-center rounded-full border border-[#9CA3AF] text-[6px] text-[#6B7280]">٢</span>
        </div>
      </div>
    </div>
  );
}

// Mini phone showing a memorization plan list — rows with the user's
// REAL progress (audit C5: the old hardcoded 100/42/18/0% rows showed
// fabricated progress on a fresh profile with zero activity). The rows
// are passed in by ReaderGift, which reads them from local progress.
function PhonePlan({ rows }: { rows: { label: string; pct: number }[] }) {
  const t = useT();
  return (
    <div
      className="relative flex h-[120px] items-center justify-center overflow-hidden"
      style={{ background: 'radial-gradient(120% 120% at 15% -10%, rgba(123,227,168,0.4) 0%, rgba(123,227,168,0) 55%), linear-gradient(135deg, #0B5F57 0%, #0B6B3A 100%)' }}
    >
      <div className="relative h-[102px] w-[80px] rounded-[10px] border-2 border-[#1F2937] bg-white shadow-lg">
        <div className="border-b border-[#E5E7EB] px-2 py-1 text-[6px] font-bold tracking-wide text-[#6B7280]">
          {t('gift.phoneMemorization')}
        </div>
        <div className="space-y-1.5 px-2 pt-1.5">
          {rows.map((r) => (
            <div key={r.label}>
              <div className="flex items-center gap-1">
                <span className="h-2 w-2 shrink-0 rounded-[2px] bg-[#0B6B3A]" />
                <span className="truncate text-[7px] font-semibold text-[#111827]">{r.label}</span>
                <span className="ml-auto text-[6px] text-[#9CA3AF]">{r.pct}%</span>
              </div>
              <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-[#E5E7EB]">
                <div className="h-full rounded-full bg-[#34D399]" style={{ width: `${Math.max(r.pct, 4)}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* The app's real features, in our own words — shown by "View full
 * feature list". Every item is a feature that actually works. */
const FEATURES: { nameKey: string; descKey: string }[] = [
  { nameKey: 'gift.feat.coach.name', descKey: 'gift.feat.coach.desc' },
  { nameKey: 'gift.feat.mistake.name', descKey: 'gift.feat.mistake.desc' },
  { nameKey: 'gift.feat.hide.name', descKey: 'gift.feat.hide.desc' },
  { nameKey: 'gift.feat.testing.name', descKey: 'gift.feat.testing.desc' },
  { nameKey: 'gift.feat.history.name', descKey: 'gift.feat.history.desc' },
  { nameKey: 'gift.feat.frequency.name', descKey: 'gift.feat.frequency.desc' },
  { nameKey: 'gift.feat.planning.name', descKey: 'gift.feat.planning.desc' },
  { nameKey: 'gift.feat.listen.name', descKey: 'gift.feat.listen.desc' },
  { nameKey: 'gift.feat.goals.name', descKey: 'gift.feat.goals.desc' },
  { nameKey: 'gift.feat.progress.name', descKey: 'gift.feat.progress.desc' },
  { nameKey: 'gift.feat.leaderboard.name', descKey: 'gift.feat.leaderboard.desc' },
  { nameKey: 'gift.feat.groups.name', descKey: 'gift.feat.groups.desc' },
  { nameKey: 'gift.feat.mushaf.name', descKey: 'gift.feat.mushaf.desc' },
];

/* ---------------------------------------------------------------- */
/*  Overlay                                                            */
/* ---------------------------------------------------------------- */

// The four surahs the plan preview shows, with their real
// memorisation progress: share of ayahs marked memorised. Fresh
// profiles honestly show 0% everywhere — never sample numbers.
const PLAN_PREVIEW_SURAHS = [1, 2, 3, 4];
function realPlanRows(): { label: string; pct: number }[] {
  try {
    const progress = loadProgress();
    return PLAN_PREVIEW_SURAHS.map((id) => {
      const surah = ALL_SURAHS.find((s) => s.id === id);
      if (!surah) return { label: '', pct: 0 };
      let done = 0;
      for (let ayah = 1; ayah <= surah.ayahCount; ayah++) {
        if (progress.ayahs[`${id}:${ayah}`]?.status === 'memorised') done++;
      }
      return {
        label: surah.name,
        pct: surah.ayahCount > 0 ? Math.round((done / surah.ayahCount) * 100) : 0,
      };
    });
  } catch {
    return PLAN_PREVIEW_SURAHS.map((id) => ({
      label: ALL_SURAHS.find((s) => s.id === id)?.name ?? '',
      pct: 0,
    }));
  }
}

export default function ReaderGift({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);
  const [planRows, setPlanRows] = useState<{ label: string; pct: number }[]>(() =>
    PLAN_PREVIEW_SURAHS.map((id) => ({
      label: ALL_SURAHS.find((s) => s.id === id)?.name ?? '',
      pct: 0,
    })),
  );
  // Alive pass: "View full feature list" expands the real feature
  // list below (the app's actual features, in our own words).
  const [showFullList, setShowFullList] = useState(false);

  // Mount / fade lifecycle: mount, then fade in; on close, fade out
  // and unmount after the transition.
  useEffect(() => {
    if (open) {
      // Read the user's real progress each time the overlay opens, so
      // the plan preview never shows stale or invented numbers (C5).
      setPlanRows(realPlanRows());
      setRendered(true);
      return afterPaint(() => setShown(true));
    }
    setShown(false);
    const timer = window.setTimeout(() => setRendered(false), 200);
    return () => window.clearTimeout(timer);
  }, [open ]);

  if (!rendered) return null;

  return (
    <div
      role="dialog"
      aria-label={t('gift.welcomeAria')}
      className="absolute inset-0 z-[70] flex flex-col transition-opacity duration-200"
      style={{
        background:
          'radial-gradient(120% 60% at 85% -8%, rgba(252,211,77,0.20) 0%, rgba(252,211,77,0) 55%), radial-gradient(120% 70% at 8% -12%, rgba(52,211,153,0.22) 0%, rgba(52,211,153,0) 60%), linear-gradient(180deg, var(--reader-mint) 0, var(--reader-bg) 320px)',
        opacity: shown ? 1 : 0,
      }}
    >
      {/* Scrollable content: header, hero, feature card. Bottom
          padding clears the fixed action area below (button + note
          + its padding); the banner reserve is added on top so the
          last card still clears the CTA once the CTA is raised
          above the native banner (v1.12). 0 on the website. */}
      <div
        className="min-h-0 flex-1 overflow-y-auto px-5"
        style={{ paddingBottom: 'calc(150px + var(--ili-ad-banner-h, 0px))' }}
      >
        {/* Header: logo left, close right. */}
        <header className="safe-pt-5 flex items-center justify-between">
          {/* Our own mark (public/logo.svg). Never the reference's
              two-diamond mark. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="I Love Islam" width={28} height={28} className="h-7 w-7" />
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            style={{ backgroundColor: 'var(--reader-card)', borderColor: 'var(--reader-hairline)' }}
            className="press flex h-9 w-9 items-center justify-center rounded-full border shadow-sm"
          >
            <IconClose />
          </button>
        </header>

        {/* Hero: gift on a soft emerald disc with a gold ring,
            title, gold rule, subtitle, signature. */}
        <div className="mt-4 flex justify-center">
          <div
            className="flex h-[152px] w-[152px] items-center justify-center rounded-full"
            style={{
              background:
                'radial-gradient(circle at 50% 38%, rgba(201,247,212,0.95) 0%, var(--mint-wash) 58%, rgba(215,242,238,0.65) 100%)',
              boxShadow:
                'inset 0 0 0 1px var(--gold-line), inset 0 1px 0 rgba(255,255,255,0.65), 0 14px 34px rgba(11,107,58,0.18)',
            }}
          >
            <IconGiftLarge />
          </div>
        </div>
        <h1 className="mt-5 text-center text-[25px] font-extrabold leading-tight tracking-tight" style={{ color: INK }}>
          {t('gift.title')}
        </h1>
        <div className="mx-auto mt-3 h-[3px] w-12 rounded-full" style={{ background: 'var(--gold-grad)' }} aria-hidden="true" />
        <p className="mx-auto mt-3 max-w-[320px] text-center text-[15px] leading-[1.6]" style={{ color: MUTED }}>
          {t('gift.subtitle')}
        </p>
        <p className="mt-3 text-center text-[13.5px] font-medium" style={{ color: MUTED }}>
          {t('gift.signature')}
        </p>

        {/* Feature showcase card. */}
        <section className="mt-6 overflow-hidden rounded-[20px] border bg-white shadow-[0_16px_40px_rgba(11,60,40,0.12),0_2px_8px_rgba(11,60,40,0.06)]" style={{ borderColor: 'var(--reader-hairline)' }}>
          <div className="flex items-center justify-between px-5 pt-4">
            <p className="text-[19px] font-extrabold leading-tight tracking-tight" style={{ color: INK }}>
              {t('gift.experience')}
              <span className="block">{t('gift.allFeatures')}</span>
            </p>
            <IconBadge />
          </div>

          {/* Horizontal scroll: two feature cards, swipeable. */}
          <div className="mt-3 flex snap-x gap-3 overflow-x-auto px-5 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <article className="flex w-[228px] min-w-[228px] snap-start flex-col overflow-hidden rounded-2xl border bg-white shadow-[0_8px_22px_rgba(11,60,40,0.10)]" style={{ borderColor: 'var(--reader-hairline)' }}>
              <p className="px-4 pt-4 text-[16px] font-extrabold tracking-tight" style={{ color: INK }}>
                {t('gift.mistakeDetection')}
              </p>
              <p className="px-4 pt-1 text-[13px] leading-snug" style={{ color: MUTED }}>
                {t('gift.mistakeDetectionDesc')}
              </p>
              <div className="mt-3">
                <PhoneMistake />
              </div>
            </article>
            <article className="flex w-[228px] min-w-[228px] snap-start flex-col overflow-hidden rounded-2xl border bg-white shadow-[0_8px_22px_rgba(11,60,40,0.10)]" style={{ borderColor: 'var(--reader-hairline)' }}>
              <p className="px-4 pt-4 text-[16px] font-extrabold tracking-tight" style={{ color: INK }}>
                {t('gift.planTitle')}
              </p>
              <div className="mt-3">
                <PhonePlan rows={planRows} />
              </div>
            </article>
          </div>

          <button
            type="button"
            onClick={() => setShowFullList((v) => !v)}
            aria-expanded={showFullList}
            className="press w-full border-t py-3 text-center text-[14px] font-bold"
            style={{ color: 'var(--tone-emerald-ink)', borderColor: 'var(--reader-hairline)' }}
          >
            {showFullList ? t('gift.hideList') : t('gift.viewList')}
          </button>
          {showFullList && (
            <ul className="border-t px-5 py-3" style={{ borderColor: 'var(--reader-hairline)' }}>
              {FEATURES.map((f) => (
                <li key={f.nameKey} className="flex gap-2 py-1.5 text-[13.5px] leading-snug">
                  <span aria-hidden="true" style={{ color: 'var(--tone-emerald-ink)' }}>
                    ✓
                  </span>
                  <span>
                    <span className="font-bold" style={{ color: INK }}>
                      {t(f.nameKey)}
                    </span>{' '}
                    <span style={{ color: MUTED }}>— {t(f.descKey)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Bottom action area: fixed to the bottom. paddingBottom
          clears the gesture bar AND the native AdMob banner reserve
          (v1.12: without the reserve the button/note sat under the
          test banner on Mehran's phone). The reserve var is seeded
          before the banner shows and kept while it is hidden, so
          the CTA does not jump when the banner loads/hides; it is
          0px on the website, so the web layout is unchanged. The
          background paints through the reserve strip behind the
          banner. */}
      <div
        className="fixed inset-x-0 bottom-0 z-[70] px-5"
        style={{
          backgroundColor: 'var(--reader-bg)',
          paddingBottom:
            'calc(14px + env(safe-area-inset-bottom, 0px) + var(--ili-ad-banner-h, 0px))',
        }}
      >
        <button
          type="button"
          onClick={onClose}
          className="press h-[54px] w-full rounded-full text-[16px] font-extrabold tracking-wide"
          style={{
            color: '#102E26',
            background: 'var(--gold-grad)',
            boxShadow: '0 12px 28px rgba(245,158,11,0.35), inset 0 1px 0 rgba(255,255,255,0.55)',
          }}
        >
          {t('gift.startNow')}
        </button>
      </div>
    </div>
  );
}
