// app/hifz/components/HifzShared.tsx — shared components for the hub:
// surah hero. (The breadcrumb used to live here
// too; Tarteel has no breadcrumbs anywhere, so Breadcrumb now renders
// nothing — the export stays so the 18 call sites in /hifz pages keep
// compiling, and the pages themselves are untouched.)
'use client';

import type { HifzSurah } from '../surahs';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import { BISMILLAH } from '../../quran/lib';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';

/** Page-level back handler registry (2026-11-30, back-button fixes):
 *  the page-level back button lives in the server page ABOVE the
 *  client component whose deeper state (tab, phase, expanded row,
 *  open panel/modal) it must unwind — a server page cannot pass a
 *  callback down. So the client registers an unwind handler here:
 *  BackToReader calls it first; `true` = one level unwound, stay on
 *  the page; `false` = already at the main screen, go to `href`
 *  (the Dashboard). One handler at a time — each feature page has a
 *  single main client — and the owner check in the clear path means
 *  an unmounting page can never clear a newer page's handler.
 *  Handlers must be idempotent (a rapid double-tap re-runs the same
 *  unwind) and must read fresh state: register once with a stable
 *  wrapper that calls a ref updated every render (the codebase's
 *  render-time mirror pattern), never a stale closure. */
export type PageBackHandler = () => boolean;
let pageBackHandler: PageBackHandler | null = null;
let pageBackOwner: object | null = null;
const pageBackListeners = new Set<() => void>();
export function setPageBackHandler(owner: object, fn: PageBackHandler | null): void {
  if (fn === null) {
    if (pageBackOwner !== owner) return;
    pageBackHandler = null;
    pageBackOwner = null;
  } else {
    pageBackHandler = fn;
    pageBackOwner = owner;
  }
  pageBackListeners.forEach((l) => l());
}
function subscribePageBackHandler(listener: () => void): () => void {
  pageBackListeners.add(listener);
  return () => {
    pageBackListeners.delete(listener);
  };
}
export function getPageBackHandler(): PageBackHandler | null {
  return pageBackHandler;
}

/** Reader back handler (v1.6 FIX 2): the reader's own topmost-layer
 *  unwind — mistake tooltip, tafsir sheet, modes menu, open modal
 *  (dashboard / search / settings / mistakes), test-score popup.
 *  Registered by ReaderScreen; read imperatively by the global
 *  Capacitor back-button handler. Same one-handler-at-a-time rule
 *  and owner check as the page handler above. Returns true when it
 *  closed one layer, false when the reader is already at its root
 *  (nothing open) — the system back then exits the app. */
export type ReaderBackHandler = () => boolean;
let readerBackHandler: ReaderBackHandler | null = null;
let readerBackOwner: object | null = null;
export function setReaderBackHandler(owner: object, fn: ReaderBackHandler | null): void {
  if (fn === null) {
    if (readerBackOwner !== owner) return;
    readerBackHandler = null;
    readerBackOwner = null;
    return;
  }
  readerBackHandler = fn;
  readerBackOwner = owner;
}
export function getReaderBackHandler(): ReaderBackHandler | null {
  return readerBackHandler;
}

/**
 * Live-mic back handler (v1.7, C4/C10): a screen with a live take
 * registers a handler that stops (or cancels) the take FIRST and
 * returns true — Back never exits the app or navigates away with a
 * live mic and no UI. The global CapacitorBackHandler consults this
 * BEFORE the page/reader unwind handlers, and a handler that returns
 * false means "no live mic — back as normal". Same one-handler rule
 * and owner check as the handlers above. Register with a stable
 * wrapper that reads fresh refs, never a stale closure.
 */
export type MicBackHandler = () => boolean;
let micBackHandler: MicBackHandler | null = null;
let micBackOwner: object | null = null;
export function setMicBackHandler(owner: object, fn: MicBackHandler | null): void {
  if (fn === null) {
    if (micBackOwner !== owner) return;
    micBackHandler = null;
    micBackOwner = null;
    return;
  }
  micBackHandler = fn;
  micBackOwner = owner;
}
export function getMicBackHandler(): MicBackHandler | null {
  return micBackHandler;
}

/** Generic modal-stack back registry (v1.8, item 6): every open
 *  layer that system Back should close ONE level at a time —
 *  bottom sheets, Mushaf drawers, the Dashboard's account/tab/
 *  goal-modal unwind, Reader Settings sub-screens, onboarding,
 *  coach/recite picker sheets — registers here while open. The
 *  global CapacitorBackHandler consults the TOP of the stack
 *  after the mic handler and before the page/reader unwind, so
 *  Back closes the topmost layer instead of navigating away
 *  under it (or closing a whole overlay in one press).
 *  A handler returns true when it closed/unwound one level;
 *  false means "nothing of mine to unwind" and the chain falls
 *  through to the next level (e.g. the Dashboard at its root tab
 *  lets the reader close the whole overlay). Registering again
 *  with the same owner updates the handler IN PLACE, keeping its
 *  stack position — state changes must not re-stack a layer above
 *  a sheet that opened after it. Clearing is owner-checked, like
 *  the registries above. Register with a stable owner object and
 *  a handler that reads fresh state. */
export type ModalBackHandler = () => boolean;
const modalBackStack: { owner: object; fn: ModalBackHandler }[] = [];
export function setModalBackHandler(owner: object, fn: ModalBackHandler | null): void {
  const i = modalBackStack.findIndex((e) => e.owner === owner);
  if (fn === null) {
    if (i >= 0) modalBackStack.splice(i, 1);
    return;
  }
  if (i >= 0) modalBackStack[i].fn = fn;
  else modalBackStack.push({ owner, fn });
}
/** The topmost registered modal handler, if any. */
export function getModalBackHandler(): ModalBackHandler | null {
  return modalBackStack.length > 0 ? modalBackStack[modalBackStack.length - 1].fn : null;
}
/** Offer Back to the modal stack, topmost first: the first handler
 *  that unwinds one level (true) wins; handlers with nothing to
 *  unwind (false) fall through to the layer below. Returns true
 *  when a level was unwound and Back must go no further. */
/** Register a modal-stack handler while `active` (v1.8, item 6).
 *  The handler closure is refreshed in place on every render, so
 *  it always reads fresh state without losing its stack position;
 *  it is removed when inactive or unmounted. Call before any
 *  early return, like every hook. */
export function useModalBackHandler(active: boolean, fn: ModalBackHandler): void {
  const ownerRef = useRef({});
  useEffect(() => {
    const owner = ownerRef.current;
    if (!active) {
      setModalBackHandler(owner, null);
      return;
    }
    setModalBackHandler(owner, fn);
  });
  useEffect(() => {
    const owner = ownerRef.current;
    return () => setModalBackHandler(owner, null);
  }, []);
}
export function runModalBackHandlers(): boolean {
  for (let i = modalBackStack.length - 1; i >= 0; i--) {
    if (modalBackStack[i].fn()) return true;
  }
  return false;
}
/** The currently registered unwind handler, if any (null on the
 *  server and on pages whose client registered none). */
export function usePageBackHandler(): PageBackHandler | null {
  return useSyncExternalStore(subscribePageBackHandler, getPageBackHandler, () => null);
}

/** No breadcrumbs in the app (Tarteel has none). Kept as a no-op so
 *  existing call sites compile; renders nothing. */
export function Breadcrumb({ items }: { items: { label: string; href?: string }[] }) {
  void items;
  return null;
}

/** v1.14 floating back (Mehran): in feature screens, when scrolled
 *  down, only the back button should remain visible — no other
 *  chrome, nothing complex. The header back stays at rest; once the
 *  page has scrolled past it, a small floating copy of the SAME back
 *  control appears (same destination / unwind, same label). While
 *  the floating button is shown the header copy leaves the
 *  accessibility tree and tab order (aria-hidden + tabIndex -1, no
 *  label), so there is never more than one accessible back control
 *  and QA selectors cannot match two. 72px ≈ header height: a small
 *  scroll that still shows the header never duplicates it. */
export const FLOATING_BACK_THRESHOLD_PX = 72;

export function useScrolledPast(threshold: number = FLOATING_BACK_THRESHOLD_PX): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    let current = window.scrollY > threshold;
    setScrolled(current);
    const onScroll = () => {
      const next = window.scrollY > threshold;
      if (next !== current) {
        current = next;
        setScrolled(next);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [threshold]);
  return scrolled;
}

/** The floating back button itself — shared by BackToReader,
 *  Practice, Settings (sub-screens + main overlay) and My Progress
 *  so every screen floats the identical 44px chip. Render it only
 *  while scrolled; it is never in the DOM at rest. */
export function FloatingBackButton({
  label,
  href,
  onClick,
  prefetch,
}: {
  label: string;
  href?: string;
  onClick?: () => void;
  prefetch?: boolean;
}) {
  const className =
    'press feat-chip feat-emerald floating-back !h-11 !w-11 !rounded-full border border-hairline';
  const chevron = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 rtl:-scale-x-100" aria-hidden="true">
      <path d="M15.75 19.5 8.25 12l7.5-7.5" />
    </svg>
  );
  if (href && !onClick) {
    return (
      <Link href={href} prefetch={prefetch} aria-label={label} data-testid="floating-back" className={className}>
        {chevron}
      </Link>
    );
  }
  return (
    <button type="button" aria-label={label} data-testid="floating-back" onClick={onClick} className={className}>
      {chevron}
    </button>
  );
}

/** Back to the Features menu — the reader with the Dashboard overlay
 *  open. A circular back-arrow button, fixed destination
 *  "/?dashboard=1" — never router.back() (the browser history back
 *  looped Settings -> Account -> Settings). The reader opens its
 *  hamburger Dashboard when it sees ?dashboard=1 (ReaderScreen),
 *  so tapping back from any feature screen lands on the menu that
 *  lists every feature, not the bare reader home. Same style as the
 *  Search / Settings back arrows.
 *
 *  `href` overrides the destination (ayah pages go to their parent
 *  surah page; Mushaf single pages to the continuous reader).
 *  `onBack` makes the button unwind one in-page level instead of
 *  navigating — for clients that render their own BackToReader
 *  (Mistakes). Otherwise, a handler registered with
 *  setPageBackHandler (Test, Goals, Settings, Memorize — whose back
 *  button lives in the server page above them) is tried first: it
 *  unwinds one level and returns true, or returns false and the
 *  button navigates to `href`. */
export function BackToReader({ href, onBack }: { href?: string; onBack?: () => void }) {
  const t = useT();
  const router = useRouter();
  const registeredHandler = usePageBackHandler();
  const scrolled = useScrolledPast();
  const dest = href ?? '/?dashboard=1';
  const label = t('rb.search.goBack');
  const chevron = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 rtl:-scale-x-100" aria-hidden="true">
      <path d="M15.75 19.5 8.25 12l7.5-7.5" />
    </svg>
  );
  const btnClass =
    'press feat-chip feat-emerald !h-11 !w-11 !rounded-full border border-hairline';
  // One back behaviour, two renderings: header chip at rest,
  // floating chip once scrolled (v1.14). The header copy drops its
  // label/tab stop while the floating copy is shown, so exactly one
  // accessible back control exists at any scroll position.
  const handleBack = onBack
    ? onBack
    : registeredHandler
      ? () => {
          if (!registeredHandler()) router.push(dest);
        }
      : undefined;
  const headerProps = {
    'aria-label': scrolled ? undefined : label,
    'aria-hidden': scrolled || undefined,
    tabIndex: scrolled ? -1 : undefined,
    'data-testid': 'header-back',
    className: btnClass,
  } as const;
  return (
    <>
      {handleBack ? (
        <button type="button" {...headerProps} onClick={handleBack}>
          {chevron}
        </button>
      ) : (
        <Link href={dest} {...headerProps}>
          {chevron}
        </Link>
      )}
      {scrolled && (
        <FloatingBackButton
          label={label}
          href={handleBack ? undefined : dest}
          onClick={handleBack}
        />
      )}
    </>
  );
}


export function SurahHero({
  surah,
  planDays,
}: {
  surah: HifzSurah;
  planDays?: number;
}) {
  const t = useT();
  return (
    <header className="hero-card px-5 py-8 text-center text-white sm:px-8 sm:py-10">
      <p dir="rtl" lang="ar" className="font-quran text-5xl text-[#FFB800] sm:text-6xl">
        {surah.arabic}
      </p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">{t('common.surah')} {surah.name}</h1>
      <p className="mt-1 text-base text-white/80">
        {surah.meaning} · {t('common.surah')} {surah.id} {t('common.of')} 114
      </p>
      <p className="mt-2 text-sm text-white/70">
        {surah.ayahCount} {t('common.ayahs')} · {surah.revelation} · {t('shared.juz')} {surah.juz}
        {surah.juzEnd && surah.juzEnd !== surah.juz ? `–${surah.juzEnd}` : ''}
        {planDays ? ` · ${planDays}-${t('shared.dayPlanAvailable')}` : ''}
      </p>
      {surah.id !== 1 && surah.id !== 9 && (
        <p dir="rtl" lang="ar" className="font-quran mt-5 text-2xl text-white/90 sm:text-3xl">
          {BISMILLAH}
        </p>
      )}
    </header>
  );
}

/* ---------------------------------------------------------------- */
/*  v1.8 premium polish — shared icon / promo / empty patterns.      */
/*  One outline-icon style (1.8px stroke, round caps, 22px) replaces */
/*  emoji row icons; one deep-green promo pattern (modelled on the  */
/*  share card) replaces the pink/black/navy promo art; one empty   */
/*  state replaces text-only "None" cards. No new assets.           */
/* ---------------------------------------------------------------- */

const OUTLINE_PATHS: Record<string, React.ReactNode> = {
  mic: (<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>),
  pencil: (<><path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4Z" /><path d="m14.5 6.5 3 3" /></>),
  chart: (<><path d="M4 20V10M10 20V4M16 20v-8M21 20H3" /></>),
  alert: (<><path d="M12 4 2.5 20h19Z" /><path d="M12 10v4M12 17.2v.3" /></>),
  search: (<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>),
  book: (<><path d="M12 6.5C10.5 5 8.5 4.5 5 4.5v14c3.5 0 5.5.5 7 2 1.5-1.5 3.5-2 7-2v-14c-3.5 0-5.5.5-7 2Z" /><path d="M12 6.5v14" /></>),
  target: (<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>),
  calendar: (<><rect x="3.5" y="5" width="17" height="16" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  trophy: (<><path d="M7 4h10v5a5 5 0 0 1-10 0Z" /><path d="M7 5H4a3 3 0 0 0 3.2 5M17 5h3a3 3 0 0 1-3.2 5M12 14v3M8.5 20h7M12 17v3" /></>),
  bookmark: (<path d="M6.5 3.5h11V21L12 16.5 6.5 21Z" />),
  gear: (<><circle cx="12" cy="12" r="3.2" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.89a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87c.26.6.85 1 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" /></>),
  mosque: (<><path d="M12 3v2M5 21v-8a7 7 0 0 1 14 0v8" /><path d="M3 21h18M10 21v-4a2 2 0 0 1 4 0v4" /></>),
  gift: (<><rect x="4" y="10" width="16" height="10" rx="1.5" /><path d="M3 7h18v3H3zM12 7v13M12 7a3 3 0 1 1 3-3c0 2-3 3-3 3Zm0 0a3 3 0 1 0-3-3c0 2 3 3 3 3Z" /></>),
  flame: (<path d="M12 3c1 3-2 4.5-2 7a2.5 2.5 0 0 0 5 0c0-1-.5-2-1-2.5 2 1 3.5 3 3.5 5.5A5.5 5.5 0 0 1 6.5 13C6.5 8.5 11 6.5 12 3Z" />),
  check: (<path d="m5 12.5 4.5 4.5L19 7.5" />),
  chevron: (<path d="m9 5 7 7-7 7" />),
  headphones: (<><path d="M4 15v-2a8 8 0 0 1 16 0v2" /><rect x="3" y="14" width="4" height="7" rx="2" /><rect x="17" y="14" width="4" height="7" rx="2" /></>),
  eye: (<><path d="M2.5 12C5 7.5 8.5 5.5 12 5.5c3.5 0 7 2 9.5 6.5-2.5 4.5-6 6.5-9.5 6.5-3.5 0-7-2-9.5-6.5Z" /><circle cx="12" cy="12" r="3" /></>),
  clock: (<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  grid: (<><rect x="3.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.8" /></>),
};

export function OutlineIcon({ name, className }: { name: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ?? 'h-[22px] w-[22px] shrink-0'}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {OUTLINE_PATHS[name] ?? OUTLINE_PATHS.book}
    </svg>
  );
}

/** Coloured icon chip: one jewel tone per feature area, the same
 *  everywhere that feature appears (v1.9 colour system). */
export function FeatureChip({ icon, tone }: { icon: string; tone: string }) {
  return (
    <span className={`feat-chip feat-${tone}`} aria-hidden="true">
      <OutlineIcon name={icon} />
    </span>
  );
}

export function PromoCard({
  eyebrow,
  title,
  body,
  ctaLabel,
  href,
  onClick,
  testId,
}: {
  eyebrow?: string;
  title: string;
  body?: string;
  ctaLabel?: string;
  href?: string;
  onClick?: () => void;
  testId?: string;
}) {
  const cta = ctaLabel ? (
    href ? (
      <Link href={href} className="btn-p promo-cta mt-4 self-start" data-testid={testId}>{ctaLabel}</Link>
    ) : (
      <button type="button" onClick={onClick} className="btn-p promo-cta mt-4 self-start" data-testid={testId}>{ctaLabel}</button>
    )
  ) : null;
  return (
    <section className="promo-card flex flex-col" aria-label={title}>
      {eyebrow && <p className="promo-eyebrow">{eyebrow}</p>}
      <h2 className="promo-title mt-1.5">{title}</h2>
      <span className="promo-rule mt-3" aria-hidden="true" />
      {body && <p className="promo-body mt-3">{body}</p>}
      {cta}
    </section>
  );
}

export function EmptyState({
  icon = 'book',
  tone = 'emerald',
  title,
  body,
  ctaLabel,
  href,
  onClick,
}: {
  icon?: string;
  /** Jewel feature tone for the disc (v1.9 colour system). */
  tone?: string;
  title: string;
  body?: string;
  ctaLabel?: string;
  href?: string;
  onClick?: () => void;
}) {
  return (
    <div className="empty-state">
      <span className={`empty-disc feat-${tone}`} aria-hidden="true"><OutlineIcon name={icon} /></span>
      <p className="empty-title">{title}</p>
      {body && <p className="empty-body">{body}</p>}
      {ctaLabel && (href ? (
        <Link href={href} className="btn-t mt-1">{ctaLabel}</Link>
      ) : (
        <button type="button" onClick={onClick} className="btn-t mt-1">{ctaLabel}</button>
      ))}
    </div>
  );
}
