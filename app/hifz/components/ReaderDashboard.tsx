// app/hifz/components/ReaderDashboard.tsx — Steps 6 + 7 of the
// step-by-step Tarteel match: the "Dashboard" screen. Opens from the
// hamburger in the reader's top bar (replacing the Step 1 chapter
// drawer; chapter navigation stays available via the central top-bar
// pill). Vertically scrollable: top bar (back, I Love Islam logo,
// profile, gear), tabs (Dashboard / Goals / Memorization / Activity /
// Community) that dynamically swap the content below, and the tab
// views. Step 6 built the Dashboard tab; Step 7 made all four other
// tabs functional. The gear opens the Step 5 Settings screen; the
// profile icon opens the account card (real sign-in state + sign out).
// No "Tarteel" / "Premium" wording anywhere — the promo button says
// "Discover All Features" and opens the real feature list.
//
// Phase 4 (live wiring): the streak ring, the goals and the session
// history are REAL, read from localStorage — sessions from
// `ili_coach_sessions_v1` (coach + reader takes), goals from
// `ili_goals_v1` (shared with the old hub), streak from session
// dates. "Start a New Goal" opens a modal that saves a goal. No
// sessions yet → an honest empty state, never mock rows.
//
// Alive pass (2026-11-25, Mehran's order: "it should be ours not
// the tarteel"): every tab is driven by the user's OWN data and every
// visible control works. The Community leaderboard reads the real
// `global_leaderboard` RPC (opted-in members only; empty until
// someone opts in — never the screenshot's names). Archived goals
// are only goals the user actually archived. Surah Progress reads
// the real memorised store. The Activity charts plot the user's real
// sessions (Pages = distinct mushaf pages per day, from sessions
// that recorded a page; Engagement = minutes per day), with a real
// 3/7/30-day range. The Activity Tracker heatmap is the real session
// days. Achievements are the real badge results. My Groups are the
// real local groups (create / join / leave work). Dead controls are
// gone; nothing here is copied from a screenshot or invented.
//
// v1.6 FIX 4: this screen never called useT() — it rendered hardcoded
// English while the locale store only flipped `dir`. It is now wired to
// the i18n store like the other screens: the Dashboard tab, the tab bar,
// the account card and the goal modal translate; the Goals /
// Memorization / Activity / Community tab BODIES are still English
// (their strings have no dictionary keys yet) — see the report.
// Greeting (correction 2026-11-24): NEVER a hardcoded name. A
// signed-in user sees "Salam {profile display_name}!" (email local
// part when no display name is set); a guest sees "Salam!" or their
// stored guest display name from the local settings store.

'use client';

import { afterPaint } from '../lib/after-paint';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { formatDate, formatNumber, formatPercent, formatTime, tPlural, useT, useUiLocale } from '../lib/i18n';
import { useExactScrollRestore } from '../lib/use-exact-scroll-restore';
import { nextTabIndex } from '../lib/dashboard-tabs';
import { isRtlLocale } from '../lib/i18n';
import { FeatureChip, OutlineIcon, PromoCard, useModalBackHandler } from './HifzShared';
import Link from 'next/link';
import { loadMistakes, loadProgress, loadSettings, localDateString, surahStrength } from '../progress';
import { ALL_SURAHS } from '../surahs';
import { getSupabase, signOut } from '../lib/supabase';
// Phase 4: sessions + streak + goals, all from localStorage.
import {
  formatSessionDuration,
  formatSessionWhen,
  listReaderSessions,
  streakFromSessions,
  type CoachSessionRecord,
  type StreakInfo,
} from '../lib/reader-sessions';
import {
  GOALS_KEY,
  activeGoals,
  createSimpleGoal,
  loadGoals,
  saveGoals,
  type Goal,
  type GoalAction,
} from '../lib/goals';
import { mirrorKeyToIdb } from '../lib/store';
import { readReaderSavedPos } from '../lib/reader-position';
import { mushafEditionById } from '../lib/mushaf-edition';
// Alive pass: real badges, real groups, real global leaderboard.
import { TOTAL_AYAHS, buildBadgeSnapshot, evaluateBadges, loadBestTestPct } from '../badges';
import {
  createChallenge,
  daysLeft,
  groupProgress,
  loadChallenges,
  saveChallenges,
  shareLink,
  type GroupChallenge,
} from '../lib/challenges';

/* Today's Hifz (Sabaq/Sabqi/Manzil, v1.12) — lazy chunk so the
 * reader bundle does not carry the SSM queue/page-range code until
 * the Dashboard tab actually renders the card. */
const SsmDashboardCard = dynamic(() => import('./SsmDashboardCard'), { ssr: false });
const PlannerLaunch = dynamic(() => import('./RecitationStudio').then((m) => m.PlannerLaunch), { ssr: false });
const StudioButton = dynamic(() => import('./RecitationStudio').then((m) => m.StudioButton), { ssr: false });
const RevisionLaunch = dynamic(() => import('./RecitationStudio').then((m) => m.RevisionLaunch), { ssr: false });

const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';
const GREEN = 'var(--t-accent-text)';
const ACTION = 'var(--t-accent-text)';

/* Features-list scroll position (2026-12-10, v1.5 FIX 4): the
 * Dashboard's feature list scrolls inside its own div (not the
 * window), so the app-wide ScrollRestorer never sees it — tapping a
 * feature and coming back always landed at the top. The position is
 * saved to sessionStorage (survives the return navigation to
 * /?dashboard=1) and restored when the overlay mounts. */
const DASHBOARD_SCROLL_KEY = 'ili_dashboard_features_scroll_v1';

/* ---------------------------------------------------------------- */
/*  Icons (inline SVG, our own).                                     */
/* ---------------------------------------------------------------- */

function IconChevronLeft() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" style={{ stroke: INK }} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}
function IconChevronRight({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-5 w-5'} fill="none" style={{ stroke: INK }} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}
function IconGear() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" style={{ stroke: INK }} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.89a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87c.26.6.85 1 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
    </svg>
  );
}
function IconProfile() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" style={{ stroke: INK }} strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="9.5" r="3" />
      <path d="M5.8 18.5c1.4-2.6 3.6-3.9 6.2-3.9s4.8 1.3 6.2 3.9" />
    </svg>
  );
}
function IconPlusCircle() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}
function IconPlusGreen() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#57D798" />
      <path d="M12 8v8M8 12h8" fill="none" stroke="#102E26" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function IconCheckGrey() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" style={{ fill: 'var(--t-chip-bg)' }} />
      <path d="M8 12.5l2.7 2.7L16.5 9" fill="none" style={{ stroke: 'var(--reader-muted)' }} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
/* Network / node symbol for the My Groups card — three nodes joined
 * by lines, grey, our own drawing. */
function IconNetwork() {
  return (
    <svg viewBox="0 0 48 48" className="h-12 w-12" fill="none" style={{ stroke: 'var(--reader-muted)' }} strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="24" cy="12" r="5" style={{ fill: 'var(--t-chip-bg)' }} stroke="none" />
      <circle cx="12" cy="34" r="5" style={{ fill: 'var(--t-chip-bg)' }} stroke="none" />
      <circle cx="36" cy="34" r="5" style={{ fill: 'var(--t-chip-bg)' }} stroke="none" />
      <path d="M24 17v6m0 0l-9 7m9-7l9 7" />
    </svg>
  );
}

/* Golden lantern — our own drawing: dome + crescent on a rehal
 * stand, gold gradients. */
function IconLantern() {
  return (
    <svg viewBox="0 0 64 64" className="h-11 w-11" aria-hidden="true">
      <defs>
        <linearGradient id="lanternGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FDE68A" />
          <stop offset="0.5" stopColor="#F59E0B" />
          <stop offset="1" stopColor="#B45309" />
        </linearGradient>
      </defs>
      {/* Crescent above the dome. */}
      <path d="M38 4a7 7 0 1 0 4 12.6A8.5 8.5 0 0 1 38 4Z" fill="#F59E0B" />
      {/* Dome. */}
      <path d="M32 12c-8 0-13 5.5-13 12h26c0-6.5-5-12-13-12Z" fill="url(#lanternGold)" />
      {/* Body: arched window with bars. */}
      <rect x="20" y="25" width="24" height="20" rx="3" fill="url(#lanternGold)" />
      <path d="M26 28v14M32 28v14M38 28v14" stroke="#92400E" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M23 32h18" stroke="#92400E" strokeWidth="1.4" />
      {/* Rehal stand (crossed bars) + base. */}
      <path d="M18 50l28-8M46 50L18 42" stroke="#B45309" strokeWidth="3.4" strokeLinecap="round" />
      <rect x="16" y="50" width="32" height="3.4" rx="1.7" fill="#92400E" />
    </svg>
  );
}

/* Streak ring: grey track + an orange arc at the top, flame centre.
 * `fraction` is how much of this week has a session (0..1) — the arc
 * grows as the week fills in. */
function StreakRing({ fraction }: { fraction: number }) {
  const arc = Math.max(0, Math.min(1, fraction)) * 163.36;
  return (
    <svg viewBox="0 0 64 64" className="h-[72px] w-[72px]" aria-hidden="true">
      <defs>
        <linearGradient id="fireGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FBBF24" />
          <stop offset="1" stopColor="#F97316" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="26" fill="none" stroke="var(--t-chip-bg)" strokeWidth="5.5" />
      <circle
        cx="32"
        cy="32"
        r="26"
        fill="none"
        stroke="url(#fireGrad)"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeDasharray={`${arc.toFixed(1)} 163.36`}
        transform="rotate(-90 32 32)"
      />
      {/* Flame (Material "whatshot" shape). */}
      <path
        fill="url(#fireGrad)"
        d="M33.5 20.7s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C25.21 27.51 24 30.62 24 34c0 4.42 3.58 8 8 8s8-3.58 8-8c0-5.39-2.59-10.2-6.5-13.3ZM31.71 39c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8Z"
        transform="translate(-8 -8) scale(1.33)"
      />
    </svg>
  );
}

/* ---------------------------------------------------------------- */
/*  Streak week (shared by the Dashboard and Activity tabs)          */
/*  Phase 4: live — a day is checked when a session was saved on     */
/*  that local date; the count is the consecutive-day streak.        */
/* ---------------------------------------------------------------- */

function DayPill({ day, done }: { day: string; done: boolean }) {
  return (
    <div
      className="flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-[10px] px-0.5 py-2"
      style={done ? { backgroundColor: 'var(--reader-mint)' } : undefined}
    >
      <span
        className={`w-full truncate text-center text-[10px] leading-tight ${done ? 'font-bold' : 'font-medium'}`}
        style={{ color: done ? GREEN : MUTED }}
      >
        {day}
      </span>
      {done ? (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#57D798] text-[#102E26]">
          <OutlineIcon name="check" className="h-4 w-4" />
        </span>
      ) : (
        <span className="h-6 w-6 rounded-full border border-hairline" style={{ backgroundColor: 'var(--t-chip-bg)' }} />
      )}
    </div>
  );
}

/* The streak card, identical on the Dashboard and Activity tabs. */
function StreakCard({ streak, onNewGoal }: { streak: StreakInfo; onNewGoal: () => void }) {
  const t = useT();
  const locale = useUiLocale();
  const doneCount = streak.week.filter((d) => d.done).length;
  const dayWord = streak.count === 1 ? t('rb.dash.dayWord') : t('dash.days');
  const longestWord = streak.longest === 1 ? t('rb.dash.dayWord') : t('dash.days');
  return (
    <section className="dash-streak mt-3 flex items-stretch gap-2.5 p-3.5">
      {/* Ring + count. */}
      <div className="flex w-[72px] shrink-0 flex-col items-center justify-center gap-1.5">
        <StreakRing fraction={doneCount / 7} />
        <p className="text-[15px] font-bold leading-none tabular-nums" style={{ color: INK }}>
          {formatNumber(streak.count, locale)} {dayWord}
        </p>
      </div>
      {/* Week panel. */}
      <div className="dash-week flex min-w-0 flex-1 flex-col justify-center px-2 py-2.5">
        <div className="flex gap-0.5">
          {streak.week.map((d) => (
            <DayPill
              key={d.dateStr}
              day={formatDate(new Date(`${d.dateStr}T12:00:00`), { weekday: 'short' }, locale)}
              done={d.done}
            />
          ))}
        </div>
        <p className="mt-2 pl-1 text-[12px] font-medium leading-none tabular-nums" style={{ color: 'var(--gold-text)' }}>
          {t('rb.dash.longestStreak')} <span className="font-bold">{formatNumber(streak.longest, locale)} {longestWord}</span>
        </p>
      </div>
      {/* Add: a real button — opens the new-goal modal. The bell
          is gone: it had no reminders screen behind it, so it was
          a dead control. */}
      <div className="flex w-9 shrink-0 flex-col items-center justify-center">
        <button
          type="button"
          aria-label={t('dash.startGoal')}
          onClick={onNewGoal}
          className="dash-press hit-48-36 flex h-9 w-9 items-center justify-center rounded-full border border-hairline bg-card shadow-card"
        >
          <IconPlusCircle />
        </button>
      </div>
    </section>
  );
}

/* Full-width white "START A NEW GOAL" button, as on the Dashboard's
 * Today's Goals section and at the top of the Goals tab. Phase 4:
 * opens the new-goal modal. */
function StartGoalButton({ onNewGoal }: { onNewGoal: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onNewGoal}
      className="btn-s dash-start-goal mt-3 w-full"
    >
      {t('rb.dash.startNewGoal')}
      <IconPlusGreen />
    </button>
  );
}

/* A saved goal as a white card — used in the Dashboard's Today's
 * Goals and the Goals tab's Active section (Phase 4). When the
 * Goals tab passes `onArchive` / `onDelete`, the card shows the two
 * real actions: Archive moves the goal to Archived (the model has
 * `archived`), Delete removes it for good. */

/* Stored goal fields are English enum-like strings; display them
 * through localization (unknown/user text passes through). */
function goalFieldLabel(t: (k: string) => string, v: string): string {
  const map: Record<string, string> = {
    Memorize: 'goal.memorize', Review: 'dash.goalReview', Recite: 'common.recite',
    '1 page a day': 'goal.pageADay', 'Every day': 'goal.everyDay',
    'Whole Quran (114 surahs)': 'goal.wholeQuran',
  };
  return map[v] ? t(map[v]) : v;
}

function GoalCard({
  goal,
  onArchive,
  onDelete,
 }: {
  goal: Goal;
  onArchive?: () => void;
  onDelete?: () => void;
}) {
  const t = useT();
  return (
    <div className="dash-card dash-goal py-3.5 pe-4 ps-5">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold leading-snug" style={{ color: INK }}>
            {goal.name}
          </span>
          <span className="mt-0.5 block text-[12px] leading-snug" style={{ color: MUTED }}>
            {goalFieldLabel(t, goal.action)} · {goalFieldLabel(t, goal.portion)} · {goalFieldLabel(t, goal.schedule)}
          </span>
        </span>
      </div>
      {(onArchive || onDelete) && (
        <div className="mt-3 flex gap-2 border-t border-hairline pt-3">
          {onArchive && (
            <button
              type="button"
              onClick={onArchive}
              className="dash-chip-btn"
            >
              {t('dash.archive')}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="dash-chip-btn dash-chip-btn-danger"
            >
              {t('dash.delete')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* "Start a New Goal" modal (Phase 4): a name + an action
 * (Memorize / Review). Saving creates a goal in the shared
 * `ili_goals_v1` store. Alive pass: the action choice, so the
 * Memorization tab's {t('dash.reviewGoal')} row can open it as a Review goal. */
function GoalModal({
  open,
  onClose,
  onSave,
  initialAction = 'Memorize',
}: {
  open: boolean;
  onClose: () => void;
  onSave: (name: string, action: GoalAction) => void;
  initialAction?: GoalAction;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [action, setAction] = useState<GoalAction>('Memorize');
  // A fresh, empty input (and the preset action) every time the
  // modal opens.
  useEffect(() => {
    if (open) {
      setName('');
      setAction(initialAction);
    }
  }, [open, initialAction ]);
  // v1.8 (item 6): system Back closes this modal first, not the
  // whole Dashboard under it.
  useModalBackHandler(open, () => {
    onClose();
    return true;
  });
  if (!open) return null;
  const trimmed = name.trim();
  return (
    <div
      className="absolute inset-0 z-[80] flex items-end justify-center bg-black/40"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="dash-sheet safe-pb-8 w-full p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={t('dash.startGoal')}
      >
        <span className="mx-auto mb-4 block h-1 w-10 rounded-full" style={{ backgroundColor: 'var(--t-card-border)' }} aria-hidden="true" />
        <h2 className="text-[18px] font-bold leading-tight tracking-[-0.015em]" style={{ color: INK }}>
          {t('dash.startGoal')}
        </h2>
        <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: MUTED }}>
          {t('dash.goalNameHint')}
        </p>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && trimmed) onSave(trimmed, action);
          }}
          placeholder={t('dash.goalName')}
          aria-label={t('dash.goalName')}
          className="dash-input mt-4 h-[52px] w-full px-4 text-[15px] outline-none"
        />
        <div className="dash-segment mt-3" role="group" aria-label={t('dash.goalActionAria')}>
          {(['Memorize', 'Review'] as const).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={action === a}
              onClick={() => setAction(a)}
              className="dash-press"
            >
              {a === 'Memorize' ? t('goal.memorize') : t('dash.goalReview')}
            </button>
          ))}
        </div>
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="dash-press h-12 flex-1 rounded-full border border-hairline bg-card text-[15px] font-semibold"
            style={{ color: INK }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={!trimmed}
            onClick={() => onSave(trimmed, action)}
            className="dash-press h-12 flex-1 rounded-full bg-[#15803D] text-[15px] font-bold text-white disabled:opacity-40"
          >
            {t('dash.saveGoal')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/*  Tab views                                                          */
/* ---------------------------------------------------------------- */

/* Dashboard tab — the Step 6 content. Alive pass: the Highlights card
 * opens Testing Mode, and "See All" jumps to the Goals tab.
 *
 * Features list (2026-11-26, Mehran: "list ALL the features in the
 * Dashboard"): every user-facing feature, one tap to its own screen.
 * It lives inside the "Discover All Features" banner (the ONE
 * features home — no separate Features section). The Gift overlay is
 * not opened from here; it stays reachable from the gift icon in the
 * reader's top bar. Mushaf Reader is the reader underneath this
 * overlay, so its row just closes the Dashboard instead of
 * navigating. */
// v1.6 FIX 4: feature labels are i18n keys, not hardcoded English —
// `nav.*` / `mistakes.title` / `rb.dash.tabGoals` are reused where the
// wording matches exactly; the rest are `dash.feat.*` keys.
type DashGroup = 'read' | 'memorize' | 'revise' | 'test' | 'progress';
const DASHBOARD_FEATURES: { key: string; href: string; icon: string; tone: string; group: DashGroup }[] = [
  { key: 'dash.feat.daily', href: '/hifz/practice?tool=daily', icon: 'calendar', tone: 'emerald', group: 'revise' },
  { key: 'dash.feat.recite', href: '/hifz/recite', icon: 'mic', tone: 'emerald', group: 'memorize' },
  { key: 'dash.feat.test', href: '/hifz/test', icon: 'pencil', tone: 'violet', group: 'test' },
  { key: 'dash.feat.progress', href: '/hifz/my-progress', icon: 'chart', tone: 'teal', group: 'progress' },
  { key: 'mistakes.title', href: '/hifz/mistakes', icon: 'alert', tone: 'rose', group: 'revise' },
  { key: 'nav.search', href: '/hifz/search', icon: 'search', tone: 'sapphire', group: 'read' },
  { key: 'nav.memorize', href: '/hifz/memorize', icon: 'book', tone: 'teal', group: 'memorize' },
  { key: 'rb.dash.tabGoals', href: '/hifz/goals', icon: 'target', tone: 'gold', group: 'progress' },
  { key: 'dash.feat.plans', href: '/hifz/plans', icon: 'calendar', tone: 'sapphire', group: 'progress' },
  { key: 'dash.feat.challenges', href: '/hifz/challenges', icon: 'trophy', tone: 'rose', group: 'progress' },
  { key: 'dash.feat.bookmarks', href: '/hifz/bookmarks', icon: 'bookmark', tone: 'violet', group: 'read' },
  { key: 'dash.feat.juzAmma', href: '/hifz/juz-amma', icon: 'book', tone: 'turquoise', group: 'memorize' },
  { key: 'dash.feat.talqin', href: '/hifz/practice?tool=talqin', icon: 'mic', tone: 'emerald', group: 'memorize' },
  { key: 'dash.feat.weak', href: '/hifz/practice?tool=weak', icon: 'alert', tone: 'rose', group: 'revise' },
  { key: 'dash.feat.map', href: '/hifz/practice?tool=map', icon: 'chart', tone: 'teal', group: 'revise' },
  { key: 'dash.feat.mutashabihat', href: '/hifz/practice?tool=mutashabihat', icon: 'book', tone: 'violet', group: 'revise' },
  { key: 'dash.feat.reminders', href: '/hifz/practice?tool=reminders', icon: 'calendar', tone: 'gold', group: 'revise' },
  { key: 'dash.feat.ramadan', href: '/hifz/practice?tool=ramadan', icon: 'calendar', tone: 'emerald', group: 'read' },
  { key: 'dash.feat.meanings', href: '/hifz/practice?tool=meanings', icon: 'search', tone: 'sapphire', group: 'read' },
  { key: 'dash.feat.family', href: '/hifz/practice?tool=family', icon: 'trophy', tone: 'teal', group: 'progress' },
  { key: 'dash.feat.milestones', href: '/hifz/practice?tool=milestones', icon: 'trophy', tone: 'gold', group: 'progress' },
  { key: 'dash.feat.audio', href: '/hifz/practice?tool=audio', icon: 'book', tone: 'turquoise', group: 'read' },
  { key: 'dash.feat.voice', href: '/hifz/practice?tool=voice', icon: 'mic', tone: 'sapphire', group: 'read' },
  { key: 'dash.feat.leagues', href: '/hifz/practice?tool=leagues', icon: 'trophy', tone: 'rose', group: 'progress' },
  { key: 'dash.feat.settings', href: '/hifz/settings', icon: 'gear', tone: 'emerald', group: 'progress' },
];
const DASH_GROUPS: { id: DashGroup; key: string }[] = [
  { id: 'read', key: 'dash.groupRead' },
  { id: 'memorize', key: 'dash.groupMemorize' },
  { id: 'revise', key: 'dash.groupRevise' },
  { id: 'test', key: 'dash.groupTest' },
  { id: 'progress', key: 'dash.groupProgress' },
];

function DashboardTab({
  displayName,
  goals,
  streak,
  sessions,
  mistakeSummary,
  onNewGoal,
  onTestYourself,
  onGoToTab,
  onClose,
  onFeatureTap,
}: {
  displayName: string | null;
  goals: Goal[];
  streak: StreakInfo;
  sessions: CoachSessionRecord[];
  mistakeSummary: { total: number; uncorrected: number } | null;
  onNewGoal: () => void;
  onTestYourself: () => void;
  onGoToTab: (tab: string) => void;
  onClose: () => void;
  onFeatureTap: () => void;
}) {
  const t = useT();
  const locale = useUiLocale();
  /* v1.24 Phase 2 overview priority: resume exact position first,
   * then today's hifz, streak, real progress snapshot, goals,
   * mistakes, and every feature grouped READ/MEMORIZE/REVISE/TEST/
   * PROGRESS. Every number is the user's own stored data. */
  const pos = readReaderSavedPos(847);
  const editionName = mushafEditionById(pos?.edition).name;
  const posSurah = pos?.ayah ? ALL_SURAHS.find((x) => x.id === Number(pos.ayah!.split(':')[0])) : undefined;
  const strengths = surahStrength(loadProgress(), ALL_SURAHS);
  const memorisedTotal = strengths.reduce((n, x) => n + x.memorised, 0);
  const learningTotal = strengths.reduce((n, x) => n + x.learning, 0);
  const todayStr = localDateString();
  const todaySessions = sessions.filter((x) => localDateString(new Date(x.date)) === todayStr);
  const todayMinutes = todaySessions.reduce((n, x) => n + x.durationSec, 0) / 60;
  const isNew = !pos && memorisedTotal === 0 && sessions.length === 0;
  return (
    <>
      <h1 className="mt-4 text-[22px] font-bold leading-[1.2] tracking-[-0.02em]" style={{ color: INK }}>
        {displayName ? t('dash.salamName').replace('{name}', displayName) : t('rb.dash.salam')}
      </h1>

      {/* Resume reading — actual last position + edition; closing the
          overlay returns to the reader underneath at that exact spot
          (never the surah start). No position yet = honest start. */}
      <button
        type="button"
        onClick={onClose}
        className="dash-hero dash-press mt-4 flex w-full items-center gap-4 px-5 py-4 text-left"
      >
        <span className="dash-medallion" style={{ width: 52, height: 52 }}>
          <IconLantern />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-bold leading-snug text-white">
            {pos ? t('dash.resumeReading') : t('rb.dash.continueReading')}
          </span>
          <span className="mt-0.5 block text-[13px] leading-relaxed text-white/85">
            {pos
              ? posSurah && pos.ayah
                ? t('dash.resumeDetail')
                    .replace('{surah}', posSurah.name)
                    .replace('{ref}', pos.ayah)
                    .replace('{page}', formatNumber(pos.page, locale))
                    .replace('{edition}', editionName)
                : t('dash.resumePageOnly')
                    .replace('{page}', formatNumber(pos.page, locale))
                    .replace('{edition}', editionName)
              : t('dash.startReadingHint')}
          </span>
        </span>
        <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white">
          <OutlineIcon name="chevron" className="h-[18px] w-[18px]" />
        </span>
      </button>

      <PlannerLaunch />
      <RevisionLaunch />
      <div className="mt-3" data-testid="dashboard-studio-home"><StudioButton /></div>
      <div className="mt-2"><StudioButton initialTab="lessons" label={t('lesson.title')+' ›'}/></div>

      {/* Today's Hifz — Sabaq/Sabqi/Manzil (today's revision+practice). */}
      <SsmDashboardCard onFeatureTap={onFeatureTap} />

      <StreakCard streak={streak} onNewGoal={onNewGoal} />
      <p className="mt-1.5 px-1 text-[12px] leading-relaxed" style={{ color: MUTED }}>
        {t('dash.practiceStreakNote')}
      </p>

      {/* Real progress snapshot + today. Zeros are shown as zeros for
          a new user (never fictional progress); a hafiz sees the same
          real totals with memorised share of the whole Quran. */}
      <section className="dash-stat mt-4 px-5 py-4" aria-label={t('rb.dash.glanceHeading')}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <span className="dash-eyebrow block">{t('dash.memorizationCompletion')}</span>
            <span className="mt-1 block text-[28px] font-bold leading-none tabular-nums" style={{ color: ACTION }}>
              {formatPercent(memorisedTotal / TOTAL_AYAHS, locale)}
            </span>
            <span className="mt-1.5 block text-[13px] leading-snug tabular-nums" style={{ color: MUTED }}>
              {t('dash.ayahsMemorisedOf').replace('{n}', formatNumber(memorisedTotal, locale)).replace('{total}', formatNumber(TOTAL_AYAHS, locale))}
              {learningTotal > 0 ? ` · ${t('dash.learningCount').replace('{n}', formatNumber(learningTotal, locale))}` : ''}
            </span>
          </div>
          <div className="shrink-0 text-right">
            <span className="dash-eyebrow block">{t('dash.todayPractice')}</span>
            <span className="mt-1 block text-[15px] font-bold leading-snug tabular-nums" style={{ color: INK }}>
              {todaySessions.length === 0
                ? t('dash.noPracticeToday')
                : `${tPlural('dash.sessionsToday', todaySessions.length, locale)} · ${formatNumber(Math.round(todayMinutes * 10) / 10, locale)} ${t('common.minutes')}`}
            </span>
          </div>
        </div>
        <span className="mt-3 block h-2 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--t-chip-bg)' }} aria-hidden="true">
          <span className="block h-full rounded-full" style={{ width: `${Math.min(100, (memorisedTotal / TOTAL_AYAHS) * 100)}%`, backgroundImage: 'var(--cta-grad)' }} />
        </span>
      </section>

      {/* Continue goal. */}
      <section className="mt-6">
        <div className="flex items-center justify-between">
          <h2 className="dash-h2">{t('dash.todaysGoals')}</h2>
          <button type="button" onClick={() => onGoToTab('Goals')} className="dash-press -me-2 flex min-h-[44px] items-center rounded-full px-2 text-[13px] font-semibold" style={{ color: 'var(--t-accent-text)' }}>
            {t('rb.dash.seeAll')}
          </button>
        </div>
        {goals.length > 0 ? (
          <div className="mt-3 flex flex-col gap-2">
            {goals.slice(0, 3).map((g) => (
              <GoalCard key={g.id} goal={g} />
            ))}
          </div>
        ) : (
          <StartGoalButton onNewGoal={onNewGoal} />
        )}
      </section>

      {/* Mistakes — only promoted when there is something to fix, or
          for a returning user; a brand-new user meets it in Revise. */}
      {(!isNew || (mistakeSummary?.uncorrected ?? 0) > 0) && (
        <section className="mt-4">
          <Link href="/hifz/mistakes" prefetch={false} onClick={onFeatureTap} className="rose-tint dash-press block p-[18px] shadow-card" style={{ borderRadius: 20 }}>
            <span className="flex items-center justify-between gap-3">
              <span className="text-[16px] font-bold leading-snug tracking-[-0.01em]" style={{ color: INK }}>{t('mistakes.title')}</span>
              <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card text-[15px] font-semibold shadow-card" style={{ color: 'var(--t-accent-text)' }}>→</span>
            </span>
            <span className="mt-1.5 block text-[13px] leading-relaxed" style={{ color: MUTED }}>
              {mistakeSummary === null
                ? t('dash.mistakesHint')
                : mistakeSummary.total === 0
                  ? t('dash.mistakesNone')
                  : t('mistakes.stillToFix').replace('{n}', formatNumber(mistakeSummary.uncorrected, locale))}
            </span>
            <span className="mt-2.5 block text-[13px] font-bold" style={{ color: 'var(--t-accent-text)' }}>
              {t('mistakes.viewOverview')}
            </span>
          </Link>
        </section>
      )}

      <section className="mt-6">
        <h2 className="dash-h2">{t('rb.dash.highlights')}</h2>
        <div className="mt-3">
          <PromoCard
            eyebrow={t('rb.dash.testingModeLabel')}
            title={t('rb.dash.newFeature')}
            body={t('rb.dash.testRandom')}
            ctaLabel={t('rb.dash.testYourselfNow')}
            onClick={onTestYourself}
          />
        </div>
      </section>

      {/* Every feature, grouped — nothing removed, no oversized hero. */}
      <section className="mt-7" aria-label={t('dash.discoverFeatures')}>
        <h2 className="dash-h2">{t('dash.discoverFeatures')}</h2>
        <p className="mt-1 text-[13px] leading-relaxed" style={{ color: MUTED }}>{t('rb.dash.memBetter')}</p>
        {DASH_GROUPS.map((g) => (
          <div key={g.id} className="mt-5">
            <h3 className="dash-eyebrow">{t(g.key)}</h3>
            <div className="dash-card mt-2 overflow-hidden" style={{ borderRadius: 20 }}>
              {g.id === 'read' && (
                <button
                  type="button"
                  onClick={onClose}
                  className="dash-row flex min-h-[58px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left"
                >
                  <span className="flex min-w-0 items-center gap-3.5" style={{ color: INK }}>
                    <FeatureChip icon="mosque" tone="emerald" />
                    <span className="text-[15px] font-medium leading-snug tracking-[-0.01em]">{t('dash.feat.mushaf')}</span>
                  </span>
                  <OutlineIcon name="chevron" className="h-[18px] w-[18px] shrink-0 text-muted opacity-70" />
                </button>
              )}
              {DASHBOARD_FEATURES.filter((f) => f.group === g.id).map((f, i, arr) => (
                <Link
                  key={f.href}
                  href={f.href}
                  prefetch={false}
                  onClick={onFeatureTap}
                  className={`dash-row flex min-h-[58px] items-center justify-between gap-3 px-4 py-2.5 ${i === arr.length - 1 ? 'dash-row-last' : ''}`}
                >
                  <span className="flex min-w-0 items-center gap-3.5" style={{ color: INK }}>
                    <FeatureChip icon={f.icon} tone={f.tone} />
                    <span className="text-[15px] font-medium leading-snug tracking-[-0.01em]">{t(f.key)}</span>
                  </span>
                  <OutlineIcon name="chevron" className="h-[18px] w-[18px] shrink-0 text-muted opacity-70" />
                </Link>
              ))}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}

/* Goals tab — alive pass: Archived is ONLY goals the user actually
 * archived (the `archived` flag on the goal model); an empty state
 * when there are none. Active goal cards carry real Archive /
 * Delete actions; archived rows carry Restore / Delete. */
function GoalsTab({
  goals,
  onNewGoal,
  onArchiveGoal,
  onDeleteGoal,
  onRestoreGoal,
}: {
  /** ALL goals (active + archived) — the tab splits them. */
  goals: Goal[];
  onNewGoal: () => void;
  onArchiveGoal: (id: string) => void;
  onDeleteGoal: (id: string) => void;
  onRestoreGoal: (id: string) => void;
}) {
  const t = useT();
  const active = activeGoals(goals);
  const archived = goals.filter((g) => g.archived);
  return (
    <>
      <StartGoalButton onNewGoal={onNewGoal} />

      {/* Full Goals page — the tab is the cut-down view; the page has
          templates, the custom form and suggestions. */}
      <p className="mt-2">
        <Link href="/hifz/goals" className="dash-press -ms-2 inline-flex min-h-[44px] items-center rounded-full px-2 text-[14px] font-bold" style={{ color: 'var(--t-accent-text)' }}>
          {t('dash.openFullGoals')}
        </Link>
      </p>

      {/* Active — Phase 4: the saved goals as white cards. Copy matches
          the /hifz/goals page (rb.dash.activeDesc). */}
      <section className="mt-4">
        <h2 className="dash-h2">
          {t('rb.goals.active')}
        </h2>
        <p className="mt-1.5 max-w-[62ch] text-[13px] leading-relaxed" style={{ color: MUTED }}>
          {t('dash.activeGoalsDesc')}
        </p>
        {active.length > 0 && (
          <div className="mt-3 flex flex-col gap-2">
            {active.map((g) => (
              <GoalCard
                key={g.id}
                goal={g}
                onArchive={() => onArchiveGoal(g.id)}
                onDelete={() => onDeleteGoal(g.id)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Archived — only goals the user actually archived. */}
      <section className="mt-7">
        <h2 className="dash-h2">
          {t('rb.goals.archived')}
        </h2>
        <p className="mt-1.5 max-w-[62ch] text-[13px] leading-relaxed" style={{ color: MUTED }}>
          {t('dash.archivedGoalsDesc')}
        </p>
        {archived.length === 0 ? (
          <p className="dash-empty mt-3 px-4 py-4 text-[14px] leading-relaxed" style={{ color: MUTED }}>
            {t('dash.noArchivedGoals')}
          </p>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            {archived.map((g) => (
              <div
                key={g.id}
                className="dash-card px-4 py-3.5"
              >
                <div className="flex items-center gap-3">
                  <IconCheckGrey />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium leading-snug line-through" style={{ color: MUTED }}>
                      {g.name}
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug" style={{ color: MUTED }}>
                      {goalFieldLabel(t, g.action)} · {goalFieldLabel(t, g.portion)} · {goalFieldLabel(t, g.schedule)}
                    </span>
                  </span>
                </div>
                <div className="mt-3 flex gap-2 border-t border-hairline pt-3">
                  <button
                    type="button"
                    onClick={() => onRestoreGoal(g.id)}
                    className="dash-chip-btn"
                  >
                    {t('common.restore')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteGoal(g.id)}
                    className="dash-chip-btn dash-chip-btn-danger"
                  >
                    {t('dash.delete')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/* Memorization tab — alive pass: everything here reads the REAL
 * memorised store (`ili_hifz_v1`). Surah Progress lists every surah
 * with any practice (memorised + learning), sorted by strength;
 * Completion is the real share of the Quran's 6,236 ayahs memorised;
 * the two goal rows show the newest active goal of that action, or
 * "Not Set" — tapping one opens the new-goal modal preset to that
 * action. Nothing practised yet → an honest empty state. */
function MemorizationTab({
  goals,
  onNewGoal,
}: {
  goals: Goal[];
  onNewGoal: (action: GoalAction) => void;
}) {
  const t = useT();
  const locale = useUiLocale();
  const strengths = surahStrength(loadProgress(), ALL_SURAHS);
  const memorisedTotal = strengths.reduce((sum, s) => sum + s.memorised, 0);
  const completionPct = Math.round((memorisedTotal / TOTAL_AYAHS) * 100);
  const memGoal = goals.find((g) => g.action === 'Memorize') ?? null;
  const revGoal = goals.find((g) => g.action === 'Review') ?? null;
  return (
    <>
      {/* Memorization Completion — a display card, not a button: it
          has no destination of its own. */}
      <div className="dash-stat mt-3 w-full px-5 py-5">
        <span className="dash-eyebrow block">{t('dash.memorizationCompletion')}</span>
        <span className="mt-2 block text-[36px] font-bold leading-none tracking-[-0.02em] tabular-nums" style={{ color: ACTION }}>
          {formatPercent(memorisedTotal / TOTAL_AYAHS, locale)}
        </span>
        <span className="mt-2 block text-[13px] leading-snug tabular-nums" style={{ color: MUTED }}>
          {t('dash.ayahsMemorisedOf').replace('{n}', formatNumber(memorisedTotal, locale)).replace('{total}', formatNumber(TOTAL_AYAHS, locale))}
        </span>
        <span className="mt-4 block h-2 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--t-chip-bg)' }} aria-hidden="true">
          <span
            className="block h-full rounded-full"
            style={{ width: `${Math.min(100, completionPct)}%`, backgroundImage: 'var(--cta-grad)' }}
          />
        </span>
      </div>

      {/* Goals. */}
      <section className="mt-7">
        <h2 className="dash-h2">
          {t('rb.dash.tabGoals')}
        </h2>

        <h3 className="mt-4 text-[15px] font-bold tracking-[-0.01em]" style={{ color: INK }}>
          {t('rb.dash.tabMemorization')}
        </h3>
        <button
          type="button"
          onClick={() => onNewGoal('Memorize')}
          className="dash-card dash-press mt-2 flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
        >
          <span className="min-w-0">
            <span className="block text-[13px] font-medium leading-snug" style={{ color: MUTED }}>
              {t('dash.memorizationGoal')}
            </span>
            <span className="mt-0.5 block truncate text-[17px] font-bold leading-snug tracking-[-0.01em]" style={{ color: ACTION }}>
              {memGoal ? memGoal.name : t('dash.notSet')}
            </span>
          </span>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--reader-mint)' }} aria-hidden="true"><IconChevronRight className="h-4 w-4" /></span>
        </button>

        <h3 className="mt-5 text-[15px] font-bold tracking-[-0.01em]" style={{ color: INK }}>
          {t('common.review')}
        </h3>
        <button
          type="button"
          onClick={() => onNewGoal('Review')}
          className="dash-card dash-press mt-2 flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
        >
          <span className="min-w-0">
            <span className="block text-[13px] font-medium leading-snug" style={{ color: MUTED }}>
              {t('dash.reviewGoal')}
            </span>
            <span className="mt-0.5 block truncate text-[17px] font-bold leading-snug tracking-[-0.01em]" style={{ color: ACTION }}>
              {revGoal ? revGoal.name : t('dash.notSet')}
            </span>
          </span>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--reader-mint)' }} aria-hidden="true"><IconChevronRight className="h-4 w-4" /></span>
        </button>
      </section>

      {/* Surah Progress — real, from the memorised store. */}
      <section className="mt-7">
        <h2 className="dash-h2">
          {t('dash.surahProgress')}
        </h2>
        {strengths.length === 0 ? (
          <p className="dash-empty mt-3 px-4 py-4 text-[14px] leading-relaxed" style={{ color: MUTED }}>
            {t('dash.noSurahsPractised')}
          </p>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            {strengths.map((s) => (
              <div
                key={s.surah}
                className="dash-card flex items-center gap-3 px-4 py-3.5"
              >
                <span className="w-[78px] shrink-0 truncate text-[14px] font-semibold leading-snug" style={{ color: INK }}>
                  {s.name}
                </span>
                <span className="h-2 min-w-[36px] flex-1 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--t-chip-bg)' }}>
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${s.strengthPct}%`, backgroundImage: 'var(--cta-grad)' }}
                  />
                </span>
                <span className="shrink-0 whitespace-nowrap text-right text-[12px] tabular-nums" style={{ color: MUTED }}>
                  {t('dash.versesCount').replace('{n}', formatNumber(s.memorised, locale)).replace('{total}', formatNumber(s.ayahCount, locale))}
                  {s.learning > 0 ? ` · ${t('dash.learningCount').replace('{n}', formatNumber(s.learning, locale))}` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/* A small bar chart from real per-day values. `values` are the
 * counts, `labels` the short day labels shown under every Nth bar.
 * When every value is zero the caller shows an honest empty state
 * instead of this chart. */
function BarChart({ values, labels, unit }: { values: number[]; labels: string[]; unit: string }) {
  const t = useT();
  const locale = useUiLocale();
  const fmt = (v: number) => formatNumber(Math.round(v * 10) / 10, locale);
  const max = Math.max(1, ...values);
  const W = 340;
  const H = 150;
  const left = 30;
  const bottom = 122;
  const top = 18;
  const showValues = values.length <= 7;
  const slot = (W - left - 6) / values.length;
  const barW = Math.min(28, slot * 0.55);
  const labelEvery = values.length > 10 ? 5 : values.length > 7 ? 2 : 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" aria-label={t('dash.perDay').replace('{unit}', unit)}>
      <defs>
        <linearGradient id="dashBarGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2DD4BF" />
          <stop offset="1" stopColor="#0B6B3A" />
        </linearGradient>
      </defs>
      <line x1={left} y1={top} x2={W - 4} y2={top} stroke="var(--reader-hairline)" strokeWidth="1" strokeDasharray="4 4" />
      <line x1={left} y1={(top + bottom) / 2} x2={W - 4} y2={(top + bottom) / 2} stroke="var(--reader-hairline)" strokeWidth="1" strokeDasharray="4 4" opacity="0.6" />
      <line x1={left} y1={bottom} x2={W - 4} y2={bottom} stroke="var(--t-card-border)" strokeWidth="1.5" />
      <text x={left - 8} y={top + 4} textAnchor="end" fontSize="11" fontWeight="600" fill="var(--t-accent-text)">
        {fmt(max)}
      </text>
      <text x={left - 8} y={bottom + 4} textAnchor="end" fontSize="11" fill="var(--reader-muted)">
        0
      </text>
      {values.map((v, i) => {
        const h = (v / max) * (bottom - top);
        const x = left + i * slot + (slot - barW) / 2;
        return (
          <g key={i}>
            <rect
              x={x}
              y={bottom - h}
              width={barW}
              height={v > 0 ? Math.max(h, 3) : 0}
              rx="4"
              fill="url(#dashBarGrad)"
            />
            {showValues && v > 0 && (
              <text x={x + barW / 2} y={bottom - h - 5} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--reader-ink)">
                {fmt(v)}
              </text>
            )}
          </g>
        );
      })}
      {labels.map((d, i) =>
        i % labelEvery === 0 ? (
          <text
            key={`${d}-${i}`}
            x={left + i * slot + slot / 2}
            y={bottom + 18}
            textAnchor={i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'}
            fontSize="10"
            fill="var(--reader-muted)"
          >
            {d}
          </text>
        ) : null,
      )}
    </svg>
  );
}

/* Activity tab — Phase 4: Session History + Recent Sessions read the
 * saved sessions from localStorage (coach + reader takes, newest
 * first). Alive pass: the charts plot the user's REAL sessions
 * (Pages = distinct mushaf pages per day, from takes that recorded
 * a page; Engagement = minutes per day), the range selector really
 * filters (Last 3 / 7 / 30 Days), the Activity Tracker is a real
 * 12-week heatmap of session days, and Achievements are the real
 * badge results. No sessions yet → an honest empty state, never
 * mock rows. */
function ActivityTab({
  sessions,
  streak,
  onNewGoal,
  showAllBadges,
  onToggleBadges,
}: {
  sessions: CoachSessionRecord[];
  streak: StreakInfo;
  onNewGoal: () => void;
  /** Lifted to ReaderDashboard (2026-11-30): the header back button
   *  must unwind the expanded badge list, and it lives in the parent. */
  showAllBadges: boolean;
  onToggleBadges: () => void;
}) {
  const t = useT();
  const locale = useUiLocale();
  const [rangeDays, setRangeDays] = useState<3 | 7 | 30>(3);
  const recentRef = useRef<HTMLElement | null>(null);
  const recent = useMemo(() => [...sessions].reverse(), [sessions]);
  // v1.24: long histories render in batches of 20 (smoothness) —
  // the full list is one tap away, nothing is hidden permanently.
  const [visibleSessions, setVisibleSessions] = useState(20);

  // The days in the selected range (local dates, oldest first).
  const days = useMemo(() => {
    const out: string[] = [];
    const now = new Date();
    for (let i = rangeDays - 1; i >= 0; i--) {
      out.push(localDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
    }
    return out;
  }, [rangeDays]);
  const dayLabels = useMemo(
    () =>
      days.map((d) => {
        const [y, m, day] = d.split('-').map(Number);
        return formatDate(new Date(y, m - 1, day), { month: 'short', day: 'numeric' }, locale);
      }),
    [days, locale],
  );

  // Per-day aggregates from the real sessions: minutes, distinct
  // mushaf pages (only takes that recorded a page), session count.
  const byDay = useMemo(() => {
    const map = new Map<string, { minutes: number; pages: Set<string> }>();
    for (const s of sessions) {
      const day = localDateString(new Date(s.date));
      const e = map.get(day) ?? { minutes: 0, pages: new Set<string>() };
      e.minutes += s.durationSec / 60;
      // Edition identity (v1.24 Phase 2): page 42 Madani and page 42
      // Indo-Pak are different text — key on edition+page. Older
      // records without an edition keep their own legacy bucket.
      if (typeof s.page === 'number') e.pages.add(`${s.edition ?? 'legacy'}:${s.page}`);
      map.set(day, e);
    }
    return map;
  }, [sessions]);
  const pagesData = days.map((d) => byDay.get(d)?.pages.size ?? 0);
  // Fractional minutes: rounding made a real 20-second take read as
  // 0 minutes / no data (v1.24 Phase 2).
  const minutesData = days.map((d) => Math.round((byDay.get(d)?.minutes ?? 0) * 10) / 10);
  const hasPagesData = pagesData.some((v) => v > 0);
  const hasMinutesData = minutesData.some((v) => v > 0);

  // Heatmap: the last 12 weeks, weeks running Fri–Thu like the
  // streak. A cell is green on a day a session was saved.
  const sessionDays = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) set.add(localDateString(new Date(s.date)));
    return set;
  }, [sessions]);
  const heatWeeks = useMemo(() => {
    const today = new Date();
    const todayStr = localDateString(today);
    // Friday = 5; step back to this week's Friday.
    const offsetToFriday = (today.getDay() - 5 + 7) % 7;
    const thisFriday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offsetToFriday);
    const weeks: string[][] = [];
    for (let w = 11; w >= 0; w--) {
      const fri = new Date(thisFriday.getFullYear(), thisFriday.getMonth(), thisFriday.getDate() - w * 7);
      const ds: string[] = [];
      for (let i = 0; i < 7; i++) ds.push(localDateString(new Date(fri.getFullYear(), fri.getMonth(), fri.getDate() + i)));
      weeks.push(ds);
    }
    return { weeks, todayStr };
  }, []);

  // Achievements — the real badge results from the progress store.
  const heatSessionDays = useMemo(() => {
    const inWindow = new Set(heatWeeks.weeks.flat().filter((d) => d <= heatWeeks.todayStr));
    return [...sessionDays].filter((d) => inWindow.has(d)).length;
  }, [heatWeeks, sessionDays]);
  const badgeResults = useMemo(
    () => evaluateBadges(buildBadgeSnapshot(loadProgress(), { bestTestPct: loadBestTestPct() })),
    [],
  );
  const earnedBadges = badgeResults.filter((r) => r.earned);

  return (
    <>
      <StreakCard streak={streak} onNewGoal={onNewGoal} />

      {/* Session History — jumps to the Recent Sessions list below. */}
      <button
        type="button"
        onClick={() => recentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        className="dash-card dash-press mt-3 flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
      >
        <span className="min-w-0">
          <span className="block text-[13px] font-medium leading-snug" style={{ color: MUTED }}>
            {t('set.sessionHistory')}
          </span>
          <span className="mt-0.5 block text-[22px] font-bold leading-none tabular-nums" style={{ color: ACTION }}>
            {formatNumber(sessions.length, locale)}
          </span>
        </span>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--reader-mint)' }} aria-hidden="true"><IconChevronRight className="h-4 w-4" /></span>
      </button>

      {/* Achievements — the real badge results from the progress
          store. "See All" expands the full list of 20 badges with
          their progress; earned ones are marked. */}
      <section className="mt-7">
        <div className="flex items-center justify-between">
          <h2 className="dash-h2">
            {t('rb.dash.achievements')}
          </h2>
          <button
            type="button"
            onClick={onToggleBadges}
            aria-expanded={showAllBadges}
            className="dash-press -me-2 flex min-h-[44px] items-center rounded-full px-2 text-[13px] font-semibold"
            style={{ color: 'var(--t-accent-text)' }}
          >
            {showAllBadges ? t('common.seeLess') : t('rb.dash.seeAll')}
          </button>
        </div>
        <p className="mt-1.5 text-[14px] leading-relaxed" style={{ color: MUTED }}>
          {earnedBadges.length === 0
            ? t('dash.noBadgesEarned')
            : t('dash.badgesEarnedOf').replace('{n}', formatNumber(earnedBadges.length, locale)).replace('{total}', formatNumber(badgeResults.length, locale)).replace('{names}', earnedBadges.map((r) => t(r.badge.nameKey)).join(', '))}
        </p>
        {showAllBadges && (
          <div className="mt-2 flex flex-col gap-2">
            {badgeResults.map((r) => (
              <div
                key={r.badge.id}
                className="dash-card flex items-center gap-3.5 px-4 py-3.5"
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-bold"
                  style={{
                    backgroundColor: r.earned ? 'var(--reader-mint)' : 'var(--t-chip-bg)',
                    color: r.earned ? 'var(--t-accent-text)' : 'var(--reader-muted)',
                  }}
                  aria-hidden="true"
                >
                  {r.earned ? '✓' : '○'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-snug" style={{ color: INK }}>
                    {t(r.badge.nameKey)}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-relaxed" style={{ color: MUTED }}>
                    {t(r.badge.descKey).replace('{n}', formatNumber(r.badge.id === 'mem-half' ? 3118 : 6236, locale))}
                  </span>
                  {!r.earned && (
                    <span className="mt-0.5 block text-[12px] font-medium tabular-nums" style={{ color: MUTED }}>
                      {r.current} / {r.target}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Activity Tracker — a real 12-week heatmap: one cell per
          day (weeks run Fri–Thu, like the streak); a green cell is
          a day a session was saved. */}
      <section className="mt-7">
        <h2 className="dash-h2">
          {t('rb.dash.activityTracker')}
        </h2>
        <div className="dash-card mt-3 p-4">
          <div className="flex gap-[3px]" role="img" aria-label={t('dash.activity12Weeks').replace('{n}', formatNumber(heatSessionDays, locale))}>
            {heatWeeks.weeks.map((week, wi) => (
              <div key={wi} className="flex flex-1 flex-col gap-[3px]">
                {week.map((d) => {
                  const future = d > heatWeeks.todayStr;
                  const done = sessionDays.has(d);
                  return (
                    <span
                      key={d}
                      title={d}
                      className="aspect-square w-full rounded-[4px]"
                      style={{
                        backgroundColor: future ? 'transparent' : 'var(--t-chip-bg)',
                        backgroundImage: done ? 'var(--cta-grad)' : 'none',
                        border: future ? '1px solid var(--t-card-border)' : 'none',
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          <p className="mt-3 text-[12px] leading-snug" style={{ color: MUTED }}>
            {heatSessionDays === 0
              ? t('dash.noSessions12Weeks')
              : tPlural('dash.sessionDays12Weeks', heatSessionDays, locale)}
          </p>
        </div>
      </section>

      {/* Pages chart — real: distinct mushaf pages practised per
          day, from takes that recorded a page. Takes saved before
          the page was recorded (or coach sessions) carry no page
          and are honestly left out. */}
      <section className="mt-7">
        <div className="flex items-center justify-between gap-3">
          <h2 className="dash-h2">
            {t('rb.dash.pagesChart')}
          </h2>
          <select
            value={rangeDays}
            onChange={(e) => setRangeDays(Number(e.target.value) as 3 | 7 | 30)}
            aria-label={t('dash.pagesChartRange')}
            className="min-h-[44px] rounded-full border border-hairline bg-card px-3 text-[13px] font-semibold outline-none"
            style={{ color: INK }}
          >
            <option value={3}>{t('rb.dash.last3Days')}</option>
            <option value={7}>{t('rb.dash.last7Days')}</option>
            <option value={30}>{t('dash.last30Days')}</option>
          </select>
        </div>
        <div className="dash-card mt-3 p-3">
          {hasPagesData ? (
            <BarChart values={pagesData} labels={dayLabels} unit={t('rb.dash.pagesChart')} />
          ) : (
            <p className="px-2 py-6 text-center text-[14px] leading-relaxed" style={{ color: MUTED }}>
              {t('dash.noPagesRange')}
            </p>
          )}
        </div>
      </section>

      {/* Engagement chart — real: minutes practised per day. */}
      <section className="mt-7">
        <div className="flex items-center justify-between gap-3">
          <h2 className="dash-h2">
            {t('dash.engagement')}
          </h2>
          <select
            value={rangeDays}
            onChange={(e) => setRangeDays(Number(e.target.value) as 3 | 7 | 30)}
            aria-label={t('dash.engagementChartRange')}
            className="min-h-[44px] rounded-full border border-hairline bg-card px-3 text-[13px] font-semibold outline-none"
            style={{ color: INK }}
          >
            <option value={3}>{t('rb.dash.last3Days')}</option>
            <option value={7}>{t('rb.dash.last7Days')}</option>
            <option value={30}>{t('dash.last30Days')}</option>
          </select>
        </div>
        <div className="dash-card mt-3 p-3">
          {hasMinutesData ? (
            <BarChart values={minutesData} labels={dayLabels} unit={t('common.minutesTitle')} />
          ) : (
            <p className="px-2 py-6 text-center text-[14px] leading-relaxed" style={{ color: MUTED }}>
              {t('dash.noMinutesRange')}
            </p>
          )}
        </div>
      </section>

      {/* Recent Sessions — Phase 4: the saved sessions, newest first.
          The Session History button above scrolls here. */}
      <section ref={recentRef} className="mt-7 scroll-mt-2">
        <h2 className="dash-h2">
          {t('dash.recentSessions')}
        </h2>
        {recent.length === 0 ? (
          <p className="dash-empty mt-3 px-4 py-4 text-[14px] leading-relaxed" style={{ color: MUTED }}>
            {t('dash.noSessionsYet')}
          </p>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            {recent.slice(0, visibleSessions).map((s) => (
              <div
                key={s.id}
                className="dash-card px-4 py-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 text-[14px] font-semibold leading-snug" style={{ color: INK }}>
                    {formatSessionWhen(s.date, locale)}
                  </span>
                  <span className="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold tabular-nums" style={{ backgroundColor: 'var(--reader-mint)', color: 'var(--t-accent-text)' }}>
                    {t('dash.accuracyPct').replace('{n}', formatNumber(Math.round(s.accuracy), locale))}
                  </span>
                </div>
                <p className="mt-1 text-[13px] leading-snug tabular-nums" style={{ color: MUTED }}>
                  {s.range} · {formatSessionDuration(s.durationSec, locale)}
                  {s.complete === false && typeof s.reachedWords === 'number' && typeof s.totalWords === 'number'
                    ? ` · ${t('dash.partialTake').replace('{reached}', formatNumber(s.reachedWords, locale)).replace('{total}', formatNumber(s.totalWords, locale))}`
                    : ''}
                </p>
              </div>
            ))}
            {recent.length > visibleSessions && (
              <button
                type="button"
                onClick={() => setVisibleSessions((n) => n + 20)}
                className="dash-press min-h-[48px] rounded-full border border-hairline bg-card px-4 text-[14px] font-semibold"
                style={{ color: INK }}
              >
                {t('rb.dash.showMoreN').replace('{n}', formatNumber(recent.length - visibleSessions, locale))}
              </button>
            )}
          </div>
        )}
      </section>
    </>
  );
}

/* Community tab — alive pass: the Global Group Leaderboard reads
 * the REAL `global_leaderboard` RPC (migration 0002, applied live
 * 2026-11-25): only members who opted in appear, with their display
 * name, memorised ayahs and streaks. Until anyone opts in the board
 * is honestly empty — never the screenshot's names, never invented
 * rows. The month buttons are gone (the RPC has no month dimension —
 * monthly data is not faked). Engagement sorts by current streak,
 * Completions by memorised ayahs. "View Full Leaderboard" shows all
 * 50 rows the RPC returns. My Groups are the real local groups
 * (same store as /hifz/challenges): CREATE makes a group that
 * appears here with its code + share link; JOIN takes a pasted code
 * and stores the membership on this device, with a clear note that
 * groups are device-local. */
type GlobalRow = {
  displayName: string;
  memorisedAyahs: number;
  currentStreak: number;
  longestStreak: number;
};

/* Create / Join group modal — a small bottom sheet over the
 * dashboard. Create: a name + your name (Al-Fatihah, 7 ayahs, 7
 * days — the same defaults as the challenges page). Join: a pasted
 * code + your name. */
function GroupModal({
  mode,
  onClose,
  onCreate,
  onJoin,
}: {
  mode: 'create' | 'join';
  onClose: () => void;
  onCreate: (name: string, myName: string) => void;
  onJoin: (code: string, myName: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [myName, setMyName] = useState('');
  const primary = mode === 'create' ? name.trim() : code.trim();
  const save = () => {
    if (!primary) return;
    if (mode === 'create') onCreate(name.trim(), myName.trim());
    else onJoin(code.trim(), myName.trim());
  };
  // v1.8 (item 6): mounted only while open — Back closes it first.
  useModalBackHandler(true, () => {
    onClose();
    return true;
  });
  return (
    <div
      className="absolute inset-0 z-[85] flex items-end justify-center bg-black/40"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="dash-sheet safe-pb-8 w-full p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={mode === 'create' ? t('dash.createGroup') : t('dash.joinGroup')}
      >
        <span className="mx-auto mb-4 block h-1 w-10 rounded-full" style={{ backgroundColor: 'var(--t-card-border)' }} aria-hidden="true" />
        <h2 className="text-[18px] font-bold leading-tight tracking-[-0.015em]" style={{ color: INK }}>
          {mode === 'create' ? t('dash.createGroup') : t('dash.joinGroup')}
        </h2>
        <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: MUTED }}>
          {mode === 'create'
            ? t('dash.createGroupNote')
            : t('dash.joinGroupNote')}
        </p>
        {mode === 'create' ? (
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
            }}
            placeholder={t('dash.groupName')}
            aria-label={t('dash.groupName')}
            className="dash-input mt-4 h-[52px] w-full px-4 text-[15px] outline-none"
          />
        ) : (
          <input
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
            }}
            placeholder={t('dash.groupCodePlaceholder')}
            aria-label={t('dash.groupCode')}
            className="dash-input mt-4 h-[52px] w-full px-4 text-[15px] outline-none"
          />
        )}
        <input
          value={myName}
          onChange={(e) => setMyName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
          placeholder={t('dash.yourNameInGroup')}
          aria-label={t('dash.yourNameInGroup')}
          className="dash-input mt-2.5 h-[52px] w-full px-4 text-[15px] outline-none"
        />
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="dash-press h-12 flex-1 rounded-full border border-hairline bg-card text-[15px] font-semibold"
            style={{ color: INK }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={!primary}
            onClick={save}
            className="dash-press h-12 flex-1 rounded-full bg-[#15803D] text-[15px] font-bold text-white disabled:opacity-40"
          >
            {mode === 'create' ? t('dash.createGroupBtn') : t('dash.joinGroupBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}

function CommunityTab() {
  const t = useT();
  const locale = useUiLocale();
  const [mode, setMode] = useState<'Engagement' | 'Completions'>('Engagement');
  const [rows, setRows] = useState<GlobalRow[]>([]);
  const [boardState, setBoardState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [groups, setGroups] = useState<GroupChallenge[]>(() => loadChallenges());
  const [groupModal, setGroupModal] = useState<'create' | 'join' | null>(null);
  const [groupMsg, setGroupMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [boardAttempt, setBoardAttempt] = useState(0);

  // The real global board, fetched when the tab renders (and on Retry).
  useEffect(() => {
    setBoardState('loading');
    let alive = true;
    (async () => {
      try {
        const sb = getSupabase();
        if (!sb) {
          if (alive) setBoardState('unavailable');
          return;
        }
        const { data, error } = await sb.rpc('global_leaderboard', { p_limit: 50 });
        if (!alive) return;
        if (error || !Array.isArray(data)) {
          setBoardState('unavailable');
          return;
        }
        const parsed: GlobalRow[] = [];
        for (const r of data as unknown[]) {
          if (typeof r !== 'object' || r === null) continue;
          const rec = r as Record<string, unknown>;
          if (typeof rec.display_name !== 'string' || !rec.display_name.trim()) continue;
          parsed.push({
            displayName: rec.display_name.trim().slice(0, 40),
            memorisedAyahs: typeof rec.memorised_ayahs === 'number' ? rec.memorised_ayahs : 0,
            currentStreak: typeof rec.current_streak === 'number' ? rec.current_streak : 0,
            longestStreak: typeof rec.longest_streak === 'number' ? rec.longest_streak : 0,
          });
        }
        setRows(parsed);
        setUpdatedAt(new Date());
        setBoardState('ready');
      } catch {
        /* offline — explained in the UI, never fake rows */
        if (alive) setBoardState('unavailable');
      }
    })();
    return () => {
      alive = false;
    };
  }, [boardAttempt]);

  // Engagement = current streak; Completions = memorised ayahs.
  const sorted = [...rows].sort((a, b) =>
    mode === 'Engagement' ? b.currentStreak - a.currentStreak : b.memorisedAyahs - a.memorisedAyahs,
  );
  const shown = showAll ? sorted : sorted.slice(0, 10);

  const persistGroups = (next: GroupChallenge[]) => {
    saveChallenges(next);
    setGroups(next);
  };
  const createGroup = (name: string, myName: string) => {
    const c = createChallenge({ name, surah: ALL_SURAHS[0], targetAyahs: ALL_SURAHS[0].ayahCount, days: 7, myName });
    persistGroups([c, ...groups]);
    setGroupModal(null);
    setGroupMsg(t('dash.groupCreatedMsg').replace('{code}', c.code));
  };
  const joinGroup = (code: string, myName: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    if (groups.some((g) => g.code === clean)) {
      setGroupMsg(t('dash.groupAlreadyMsg').replace('{code}', clean));
      setGroupModal(null);
      return;
    }
    const now = new Date();
    const c: GroupChallenge = {
      id: `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      code: clean,
      name: t('dash.challengeNameOf').replace('{name}', ALL_SURAHS[0].name),
      surahId: ALL_SURAHS[0].id,
      surahName: ALL_SURAHS[0].name,
      targetAyahs: ALL_SURAHS[0].ayahCount,
      days: 7,
      createdAt: now.toISOString(),
      endsAt: new Date(now.getTime() + 7 * 86400000).toISOString(),
      members: [{ name: myName.trim() || t('common.me'), ayahs: 0, updatedAt: now.toISOString(), mine: true }],
    };
    persistGroups([c, ...groups]);
    setGroupModal(null);
    setGroupMsg(t('dash.joinedGroupMsg').replace('{code}', clean));
  };
  const leaveGroup = (id: string) => {
    persistGroups(groups.filter((g) => g.id !== id));
    setGroupMsg(t('dash.leftGroupMsg'));
  };
  const copyShareLink = async (c: GroupChallenge) => {
    const link = shareLink(c, window.location.origin);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedCode(c.code);
      window.setTimeout(() => setCopiedCode((v) => (v === c.code ? null : v)), 2000);
    } catch {
      setGroupMsg(t('dash.shareLinkMsg').replace('{link}', link));
    }
  };

  return (
    <>
      {/* My Groups — the real local groups. */}
      <h2 className="dash-h2 mt-4">
        {t('rb.dash.myGroups')}
      </h2>
      <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: MUTED }}>
        {t('dash.communityKindsNote')}
      </p>
      {groupMsg && (
        <p role="status" className="dash-card mt-3 px-4 py-3.5 text-[14px] font-semibold leading-relaxed" style={{ color: 'var(--t-accent-text)' }}>
          {groupMsg}
        </p>
      )}
      <section className="dash-card mt-3 flex flex-col items-center px-5 py-6 text-center" style={{ borderRadius: 20 }}>
        <IconNetwork />
        <p dir="rtl" lang="ar" className="font-quran mt-4 text-[17px] leading-[1.9]" style={{ color: INK }}>
          وَفِي ذَٰلِكَ فَلْيَتَنَافَسِ الْمُتَنَافِسُونَ (سورة المطففين: ٢٦)
        </p>
        <p className="mt-2 max-w-[42ch] text-[15px] font-medium leading-relaxed" style={{ color: INK }}>
          {t('dash.competitorsQuote')}
        </p>
        <p className="mt-3 max-w-[52ch] text-[13px] leading-[1.65]" style={{ color: MUTED }}>
          {t('dash.groupsIntro')}
        </p>
        <button
          type="button"
          onClick={() => setGroupModal('join')}
          className="dash-press mt-5 min-h-[48px] w-full max-w-[260px] rounded-full border border-hairline bg-card px-5 text-[14px] font-bold tracking-[0.04em]"
          style={{ color: INK }}
        >
          {t('dash.joinAGroup')}
        </button>
        <button
          type="button"
          onClick={() => setGroupModal('create')}
          className="dash-press mt-2.5 min-h-[48px] w-full max-w-[260px] rounded-full bg-[#15803D] px-5 text-[14px] font-bold tracking-[0.04em] text-white"
        >
          {t('dash.createAGroup')}
        </button>
      </section>

      {groups.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {groups.map((g) => {
            const p = groupProgress(g);
            return (
              <div
                key={g.id}
                className="dash-card px-4 py-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-snug" style={{ color: INK }}>
                    {g.name}
                  </span>
                  <span className="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold tracking-[0.04em]" style={{ backgroundColor: 'var(--gold-wash)', color: 'var(--gold-text)' }}>
                    {g.code}
                  </span>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed tabular-nums" style={{ color: MUTED }}>
                  {t('dash.groupMeta')
                    .replace('{surah}', g.surahName)
                    .replace('{target}', formatNumber(g.targetAyahs, locale))
                    .replace('{days}', formatNumber(daysLeft(g), locale))
                    .replace('{members}', tPlural('dash.memberCount', g.members.length, locale))
                    .replace('{done}', formatNumber(p.done, locale))
                    .replace('{goal}', formatNumber(p.goal, locale))
                    .replace('{pct}', formatNumber(p.pct, locale))}
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void copyShareLink(g)}
                    className="dash-chip-btn"
                  >
                    {copiedCode === g.code ? t('dash.linkCopied') : t('chal.copyLink')}
                  </button>
                  <button
                    type="button"
                    onClick={() => leaveGroup(g.id)}
                    className="dash-chip-btn dash-chip-btn-danger"
                  >
                    {t('chal.leaveYes')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Global Group Leaderboard — the real opted-in members. */}
      <section className="mt-7">
        <h2 className="dash-h2">
          {t('dash.globalLeaderboard')}
        </h2>
        <p className="mt-1.5 text-[12px] leading-relaxed" style={{ color: MUTED }}>
          <span className="font-bold" style={{ color: INK }}>
            {t('dash.lastUpdated')}
          </span>{' '}
          {updatedAt
            ? t('dash.localTime')
                .replace('{date}', formatDate(updatedAt, { weekday: 'long', month: 'long', day: 'numeric' }, locale))
                .replace('{time}', formatTime(updatedAt, { hour: 'numeric', minute: '2-digit' }, locale))
            : t('dash.notLoadedYet')}
        </p>

        {/* Engagement / Completions toggle — a real sort: streak
            vs memorised ayahs. */}
        <div className="dash-segment mt-4" role="tablist" aria-label={t('dash.leaderboardMetric')}>
          {(['Engagement', 'Completions'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className="dash-press"
            >
              {m === 'Engagement' ? t('dash.engagement') : t('dash.completions')}
            </button>
          ))}
        </div>

        {boardState === 'loading' ? (
          <p role="status" className="dash-empty mt-3 px-4 py-4 text-[14px] leading-relaxed" style={{ color: MUTED }}>
            {t('dash.boardLoading')}
          </p>
        ) : boardState === 'unavailable' ? (
          <div className="dash-empty mt-3 px-4 py-4">
            <p role="status" className="text-[14px] leading-relaxed" style={{ color: MUTED }}>
              {t('dash.boardUnavailable')}
            </p>
            <button
              type="button"
              onClick={() => setBoardAttempt((n) => n + 1)}
              className="dash-press mt-3 min-h-[48px] rounded-full border border-hairline bg-card px-5 text-[14px] font-semibold"
              style={{ color: INK }}
            >
              {t('common.retry')}
            </button>
          </div>
        ) : rows.length === 0 ? (
          <p className="dash-empty mt-3 px-4 py-4 text-[14px] leading-relaxed" style={{ color: MUTED }}>
            {t('dash.noOneOnBoard')}
          </p>
        ) : (
          <>
            <div className="mt-3">
              <div className="flex items-center border-b border-hairline pb-2 text-[11px] font-bold uppercase tracking-[0.06em]" style={{ color: MUTED }}>
                <span className="w-8 shrink-0 text-center">{t('dash.pos')}</span>
                <span className="min-w-0 flex-1">{t('common.name')}</span>
                <span className="w-[80px] shrink-0 text-right">
                  {mode === 'Engagement' ? t('dash.streak') : t('dash.memorised')}
                </span>
              </div>
              {shown.map((r, i) => (
                <div key={`${r.displayName}-${i}`} className="flex min-h-[52px] items-center border-b border-hairline py-2">
                  <span className="w-8 shrink-0 text-center text-[15px]" style={{ color: INK }}>
                    <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-bold tabular-nums ${i < 3 ? 'bg-[#FFB800] text-[#102E26]' : 'bg-chip text-muted'}`}>{formatNumber(i + 1, locale)}</span>
                  </span>
                  {/* dir="ltr" keeps Arabic names left-aligned at the
                      start of the Name column. */}
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium" style={{ color: INK }} dir="ltr">
                    {r.displayName}
                  </span>
                  <span className="w-[80px] shrink-0 text-right text-[15px] font-semibold tabular-nums" style={{ color: INK }}>
                    {formatNumber(mode === 'Engagement' ? r.currentStreak : r.memorisedAyahs, locale)}{' '}
                    <span className="text-[10px]" style={{ color: MUTED }}>
                      {mode === 'Engagement' ? t('dash.daysCaps') : t('dash.ayahsCaps')}
                    </span>
                  </span>
                </div>
              ))}
            </div>

            {sorted.length > 10 && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="dash-card dash-press mt-4 flex min-h-[48px] w-full items-center justify-center px-4 text-[13px] font-bold tracking-[0.04em]"
                style={{ color: INK }}
              >
                {showAll ? t('dash.showLess') : t('dash.viewFullLeaderboard').replace('{n}', formatNumber(sorted.length, locale))}
              </button>
            )}
          </>
        )}
      </section>

      {groupModal && (
        <GroupModal
          mode={groupModal}
          onClose={() => setGroupModal(null)}
          onCreate={createGroup}
          onJoin={joinGroup}
        />
      )}
    </>
  );
}

/* ---------------------------------------------------------------- */
/*  Overlay                                                            */
/* ---------------------------------------------------------------- */

const TABS: { id: string; key: string }[] = [
  { id: 'Dashboard', key: 'rb.dash.tabDashboard' },
  { id: 'Goals', key: 'rb.dash.tabGoals' },
  { id: 'Memorization', key: 'rb.dash.tabMemorization' },
  { id: 'Activity', key: 'rb.dash.tabActivity' },
  { id: 'Community', key: 'rb.dash.tabCommunity' },
];

export default function ReaderDashboard({
  open,
  onClose,
  onOpenSettings,
  onTestYourself,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  /** Alive pass: the Highlights card opens Testing Mode. */
  onTestYourself: () => void;
}) {
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);
  const [tab, setTab] = useState<string>('Dashboard');
  // Badges "See All" expansion, lifted from ActivityTab (2026-11-30):
  // the header back button unwinds it, and it lives up here.
  const [showAllBadges, setShowAllBadges] = useState(false);
  // Greeting name: null = guest with no name stored ("Salam!").
  const [displayName, setDisplayName] = useState<string | null>(null);
  // Alive pass: the profile icon opens a real account card.
  const [accountOpen, setAccountOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  // Phase 4: sessions + goals + streak, read from localStorage.
  const [sessions, setSessions] = useState<CoachSessionRecord[]>(() => listReaderSessions());
  const [goals, setGoals] = useState<Goal[]>(() => loadGoals());
  const [streak, setStreak] = useState<StreakInfo>(() => streakFromSessions(listReaderSessions()));
  // Mistakes overview card: live counts from the on-device mistake log
  // (null until the Dashboard opens and reads it).
  const [mistakeSummary, setMistakeSummary] = useState<{ total: number; uncorrected: number } | null>(null);
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [goalModalAction, setGoalModalAction] = useState<GoalAction>('Memorize');
  const t = useT();
  const uiLocale = useUiLocale();
  const tabTopsRef = useRef<Record<string, number>>({});

  // Phase 4: reload sessions/goals/streak whenever the Dashboard
  // opens, so a session or goal saved since the last visit shows up
  // (the reader saves sessions while the Dashboard is closed).
  useEffect(() => {
    if (!open) return;
    const s = listReaderSessions();
    setSessions(s);
    setGoals(loadGoals());
    setStreak(streakFromSessions(s));
    const ms = loadMistakes();
    setMistakeSummary({
      total: ms.reduce((n, m) => n + m.attempts, 0),
      uncorrected: ms.reduce((n, m) => n + (m.corrected ? 0 : m.attempts), 0),
    });
  }, [open ]);

  // Phase 4: save a goal from the modal into the shared store.
  // Alive pass: archive / restore / delete, and the modal's action.
  const updateGoals = useCallback((next: Goal[]) => {
    saveGoals(next);
    setGoals(next);
    mirrorKeyToIdb(GOALS_KEY);
  }, []);
  const saveNewGoal = useCallback(
    (name: string, action: GoalAction) => {
      const goal = createSimpleGoal(name, action);
      updateGoals([goal, ...goals]);
      setGoalModalOpen(false);
    },
    [goals, updateGoals],
  );
  const openGoalModal = useCallback((action: GoalAction = 'Memorize') => {
    setGoalModalAction(action);
    setGoalModalOpen(true);
  }, []);
  const archiveGoal = useCallback(
    (id: string) => updateGoals(goals.map((g) => (g.id === id ? { ...g, archived: true } : g))),
    [goals, updateGoals],
  );
  const restoreGoal = useCallback(
    (id: string) => updateGoals(goals.map((g) => (g.id === id ? { ...g, archived: false } : g))),
    [goals, updateGoals],
  );
  const deleteGoal = useCallback(
    (id: string) => updateGoals(goals.filter((g) => g.id !== id)),
    [goals, updateGoals],
  );

  // Mount / fade lifecycle: mount, then fade in; on close, fade out
  // and unmount after the transition.
  useEffect(() => {
    if (open) {
      setRendered(true);
      setTab('Dashboard');
      setShowAllBadges(false);
      return afterPaint(() => setShown(true));
    }
    setShown(false);
    const timer = window.setTimeout(() => setRendered(false), 200);
    return () => window.clearTimeout(timer);
  }, [open ]);

  // Leaving the Activity tab collapses the badge list — the old
  // local state was lost on unmount when the tab switched, and the
  // lifted state must behave the same (otherwise Back on the
  // Dashboard tab would spend a press collapsing an invisible list).
  useEffect(() => {
    if (tab !== 'Activity') setShowAllBadges(false);
    // Keep the active tab fully visible in the scrolling tab bar
    // (Community was clipped at phone width, v1.24 Phase 2).
    document
      .querySelector(`[data-dash-tab="${tab}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  // Exact features-list position (v1.13): save on scroll/feature tap,
  // restore the same pixel position on return, retrying while layout
  // settles and never letting a clamped restore overwrite the save.
  const {
    ref: scrollerRef,
    onScroll: saveDashboardScroll,
    save: saveDashboardScrollNow,
  } = useExactScrollRestore(DASHBOARD_SCROLL_KEY, rendered && tab === 'Dashboard');

  // Per-tab scroll memory (v1.28 adoption 9): each tab remembers
  // its own position; Dashboard keeps its exact-scroll-restore
  // through the hook above. Switching saves the outgoing tab's
  // top first, so no tab resets another.
  const selectTab = useCallback(
    (next: string) => {
      if (scrollerRef.current) tabTopsRef.current[tab] = scrollerRef.current.scrollTop;
      setTab(next);
    },
    [tab],
  );
  useEffect(() => {
    if (tab !== 'Dashboard') {
      const top = tabTopsRef.current[tab] ?? 0;
      requestAnimationFrame(() => {
        scrollerRef.current?.scrollTo({ top, behavior: 'instant' });
      });
    }
  }, [tab, scrollerRef]);
  const onTabKeyDown = (e: React.KeyboardEvent) => {
    const current = TABS.findIndex((tb) => tb.id === tab);
    const next = nextTabIndex(e.key, current, TABS.length, isRtlLocale(uiLocale));
    if (next === null) return;
    e.preventDefault();
    selectTab(TABS[next].id);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-dash-tab="${TABS[next].id}"]`)?.focus();
    });
  };

  // Greeting name, resolved whenever the Dashboard opens. Signed-in:
  // the Supabase profile display_name, else the email's local part.
  // Guest: the stored guest display name from the local settings
  // store, else null ("Salam!"). Never a hardcoded name.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    let guestName: string | null = null;
    try {
      guestName = loadSettings().displayName?.trim() || null;
    } catch {
      /* no stored settings — plain "Salam!" */
    }
    const sb = getSupabase();
    if (!sb) {
      setDisplayName(guestName);
      setSignedIn(false);
      return;
    }
    void sb.auth
      .getSession()
      .then(async ({ data: { session } }) => {
      if (!alive) return;
      const user = session?.user;
      if (!user) {
        setDisplayName(guestName);
        setSignedIn(false);
        return;
      }
      setSignedIn(true);
      const fallback = user.email?.split('@')[0]?.trim() || guestName;
      try {
        const { data } = await sb
          .from('profiles')
          .select('display_name')
          .eq('id', user.id)
          .maybeSingle();
        const profileName = (data as { display_name?: string | null } | null)?.display_name?.trim();
        if (alive) setDisplayName(profileName || fallback);
      } catch {
        if (alive) setDisplayName(fallback);
      }
      })
      .catch(() => {
        // Session-load failure falls back to guest display
        // instead of hanging (v1.28 adoption 9).
        if (!alive) return;
        setSignedIn(false);
        setDisplayName(guestName);
      });
    return () => {
      alive = false;
    };
  }, [open ]);

  // v1.8 (item 6): system Back unwinds ONE level, mirroring the
  // on-screen back — account card, then badges/tab, then (false)
  // the reader closes the whole overlay. The goal/community
  // modals register above this and close before it is consulted.
  useModalBackHandler(open, () => {
    if (accountOpen) {
      setAccountOpen(false);
      return true;
    }
    if (showAllBadges || tab !== 'Dashboard') {
      setShowAllBadges(false);
      setTab('Dashboard');
      return true;
    }
    return false;
  });

  if (!rendered) return null;

  return (
    <div
      role="dialog"
      aria-label={t('rb.dash.tabDashboard')}
      className="dash-root absolute inset-0 z-[70] flex flex-col transition-opacity duration-200"
      style={{ opacity: shown ? 1 : 0 }}
    >
      {/* Header: back button left, logo centre, profile + gear right.
          Stays fixed while the content below scrolls. Back unwinds
          one level (2026-11-30): close the account card, else
          collapse the expanded badge list and return to the Dashboard
          tab, else close the overlay to the reader. (The new-goal
          modal and the Community create/join sheet cover this button
          when open, so they are not unwindable from here — their own
          Cancel closes them.) */}
      <header className="safe-pt-4 safe-px-4 flex shrink-0 items-center justify-between px-4 pb-2">
        <button
          type="button"
          aria-label={t('rb.search.goBack')}
          onClick={() => {
            if (accountOpen) {
              setAccountOpen(false);
              return;
            }
            if (showAllBadges || tab !== 'Dashboard') {
              setShowAllBadges(false);
              setTab('Dashboard');
              return;
            }
            onClose();
          }}
          className="dash-press hit-48-36 flex h-9 w-9 items-center justify-center rounded-full border border-hairline bg-card shadow-card"
        >
          <IconChevronLeft />
        </button>
        {/* Our own mark (public/logo.svg — gradient heart with الله
            and a heartbeat pulse line). Never the reference's
            two-diamond mark. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="I Love Islam" width={28} height={28} className="h-7 w-7" />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={t('dash.account')}
            aria-expanded={accountOpen}
            onClick={() => setAccountOpen((v) => !v)}
            className="dash-press hit-48-36 flex h-9 w-9 items-center justify-center rounded-full"
          >
            <IconProfile />
          </button>
          <button type="button" aria-label={t('dash.feat.settings')} onClick={onOpenSettings} className="dash-press hit-48-36 flex h-9 w-9 items-center justify-center rounded-full">
            <IconGear />
          </button>
        </div>
      </header>

      {/* Account card — the profile icon's real destination: the
          signed-in state (or guest), a link to Account & backup,
          and sign out when signed in. */}
      {accountOpen && (
        <div className="dash-account-pane ili-account-pane shrink-0 border-b border-hairline bg-card px-4 py-3.5">
          <p className="text-[15px] font-bold leading-snug" style={{ color: INK }}>
            {signedIn ? t('dash.signedInAs').replace('{name}', displayName ?? t('dash.account')) : t('dash.guest')}
          </p>
          <p className="mt-1 text-[13px] leading-relaxed" style={{ color: MUTED }}>
            {signedIn ? t('dash.backupAccount') : t('dash.backupDevice')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href="/hifz/settings/account"
              className="dash-chip-btn"
            >
              {t('dash.accountBackup')}
            </Link>
            {signedIn && (
              <button
                type="button"
                onClick={() => {
                  void signOut().then(() => {
                    setSignedIn(false);
                    setDisplayName(null);
                    setAccountOpen(false);
                  });
                }}
                className="dash-chip-btn dash-chip-btn-danger"
              >
                {t('dash.signOut')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Tabs: the active one is bold black with a black underline,
          the rest grey. Horizontal scroll if they overflow. Tapping
          a tab swaps the content below. */}
      <nav className="shrink-0 border-b border-hairline px-4" aria-label={t('dash.sectionsAria')}>
        <div role="tablist" aria-label={t('dash.sectionsAria')} onKeyDown={onTabKeyDown} className="dash-tablist mx-auto flex w-full max-w-2xl gap-6 overflow-x-auto pe-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {TABS.map((tb) => (
            <button
              key={tb.id}
              type="button"
              role="tab"
              id={`dash-tab-${tb.id}`}
              data-dash-tab={tb.id}
              aria-selected={tab === tb.id}
              aria-controls={`dash-panel-${tb.id}`}
              tabIndex={tab === tb.id ? 0 : -1}
              onClick={() => selectTab(tb.id)}
              className="dash-tab flex min-h-[48px] shrink-0 items-center whitespace-nowrap px-0.5"
            >
              {t(tb.key)}
            </button>
          ))}
        </div>
      </nav>

      {/* Scrollable content — the active tab's view. */}
      <div
        ref={scrollerRef}
        onScroll={(e) => {
          tabTopsRef.current[tab] = e.currentTarget.scrollTop;
          if (tab === 'Dashboard') saveDashboardScroll();
        }}
        className="safe-pb-8 min-h-0 flex-1 overflow-y-auto px-4"
      >
        <div className="mx-auto w-full max-w-2xl">
        {tab === 'Dashboard' && (
          <div className="dash-tabpanel" role="tabpanel" id="dash-panel-Dashboard" aria-labelledby="dash-tab-Dashboard">
          <DashboardTab
            displayName={displayName}
            goals={activeGoals(goals)}
            streak={streak}
            sessions={sessions}
            mistakeSummary={mistakeSummary}
            onNewGoal={() => openGoalModal('Memorize')}
            onTestYourself={onTestYourself}
            onGoToTab={selectTab}
            onClose={onClose}
            onFeatureTap={saveDashboardScrollNow}
          />
          </div>
        )}
        {tab === 'Goals' && (
          <div className="dash-tabpanel" role="tabpanel" id="dash-panel-Goals" aria-labelledby="dash-tab-Goals">
          <GoalsTab
            goals={goals}
            onNewGoal={() => openGoalModal('Memorize')}
            onArchiveGoal={archiveGoal}
            onDeleteGoal={deleteGoal}
            onRestoreGoal={restoreGoal}
          />
          </div>
        )}
        {tab === 'Memorization' && (
          <div className="dash-tabpanel" role="tabpanel" id="dash-panel-Memorization" aria-labelledby="dash-tab-Memorization"><MemorizationTab goals={activeGoals(goals)} onNewGoal={openGoalModal} /></div>
        )}
        {tab === 'Activity' && (
          <div className="dash-tabpanel" role="tabpanel" id="dash-panel-Activity" aria-labelledby="dash-tab-Activity">
          <ActivityTab
            sessions={sessions}
            streak={streak}
            onNewGoal={() => openGoalModal('Memorize')}
            showAllBadges={showAllBadges}
            onToggleBadges={() => setShowAllBadges((v) => !v)}
          />
          </div>
        )}
        {tab === 'Community' && (
          <div className="dash-tabpanel" role="tabpanel" id="dash-panel-Community" aria-labelledby="dash-tab-Community"><CommunityTab /></div>
        )}
        </div>
      </div>

      {/* New-goal modal (Phase 4). */}
      <GoalModal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        onSave={saveNewGoal}
        initialAction={goalModalAction}
      />
    </div>
  );
}
