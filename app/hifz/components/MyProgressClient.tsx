// app/hifz/components/MyProgressClient.tsx — progress dashboard (spec §5.1).
// Client-only: everything reads localStorage. Guarded throughout — with
// storage off, the page still renders and says so; it never crashes.
'use client';
import { restoreVerified, discardPendingSaves } from '../lib/verified-restore';
import { BACKUP_MAX_FILE_BYTES } from '../lib/backup-vault';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  createDefaultProgress,
  loadProgress, saveProgress, loadMistakes, saveMistakes, loadSettings, saveSettings,
  exportProgress, importProgress, downloadProgressJson,
  collectBackupLocalData, applyBackupLocalData,
  currentStreakCount, localDateString, localDayOfIso,
  getStorageNotice,
  activityByDate, weekPracticeDays, surahStrength, revisionDue, daysSince,
  peekedDue, markMistakesCorrected, markWordMistakesCorrectedByWord,
  getTypeGoals, setTypeGoalTarget, recordTypeActivity, recordHandLoggedAyahs, recordMinutes, previousLocalDate,
  markManualPractice,
  TYPE_GOAL_OPTIONS,
  completedSurahs, completedJuz, activitySummary, strongestSurahThisWeek, difficultAyahs,
  mistakesByWord,
  accuracyTrend, mistakesByTypeOverTime, weekOverWeek, ayahMistakeTrend,
  type GoalType, type HifzProgress, type MistakeEntry, type HifzSettings,
  type MistakeType, type ExternalSession, type MistakeTypeWeek,
} from '../progress';
// BB (progress hub): coach-session history + per-mistake audio playback
// read the real APIs landed by worker BA (commit 4811997):
//   listCoachSessions / CoachSessionRecord — app/hifz/lib/session-records.ts
//   loadSessionAudio — app/hifz/lib/store.ts (IndexedDB session-audio store)
import { listCoachSessions, type CoachSessionRecord } from '../lib/session-records';
import { loadSessionAudio, mirrorAllToIdb } from '../lib/store';
import {
  MistakeAudioButton,
  audioStatusForMistake,
  mistakeTypeLabelT,
  practiseHref,
} from './MistakeAudioButton';
import {
  ShareAudioButtons, audioExtension, fileNameForStoredAudio, sharedRecordingFromStored,
  type SharedRecording,
} from './ShareAudio';
import { loadBookmarks, saveBookmarks } from '../lib/bookmarks';
import { loadChallenges, saveChallenges } from '../lib/challenges';
import { loadGoals, saveGoals, type Goal } from '../lib/goals';
import { readReaderSavedPos, writeReaderSavedPos, READER_POS_KEY, type ReaderSavedPos } from '../lib/reader-position';
import { isVault, isLabsBackup, unlockBackup, unlockLabsBackup, backupErrorMessageKey } from '../lib/backup-vault';
import { loadTestSessions, loadInProgressTest, type TestSessionRecord, type InProgressTest } from '../lib/mode';
import { getSurahById, ALL_SURAHS } from '../surahs';
import { resolveActivePlan } from '../plans';
import { buildBadgeSnapshot, evaluateBadges, loadBestTestPct } from '../badges';
import BadgesGrid from './BadgesGrid';
import ShareCardSection from './ShareCard';
import GoalsClient from './GoalsClient';
import ChallengesClient from './ChallengesClient';
import ToolIcon from '../../components/ToolIcon';
import { useT, useUiLocale, localeTag, syncPrefsFromStorage } from '../lib/i18n';
import { FloatingBackButton, OutlineIcon, PromoCard, useScrolledPast } from './HifzShared';
import { currentEdition, mushafHref } from './MushafDeepLink';
import { normalizeMushafEditionId } from '../lib/mushaf-edition';

/** Small SVG progress ring for one per-type daily goal. */
function GoalRing({ done, target }: { done: number; target: number }) {
  const t = useT();
  const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0;
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={t('rb.dash.goalProgress').replace('{done}', String(done)).replace('{target}', String(target)).replace('{pct}', String(pct))}>
      <circle cx="32" cy="32" r={r} fill="none" stroke="#E8EAED" strokeWidth="7" />
      <circle
        cx="32" cy="32" r={r} fill="none" stroke="#15803D" strokeWidth="7"
        strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`}
        transform="rotate(-90 32 32)"
      />
      <text x="32" y="36" textAnchor="middle" fontSize="13" fontWeight="700" fill="#111827">
        {pct}%
      </text>
    </svg>
  );
}


/** Session-history "Share audio" control (share-audio feature, 2026-11-26).
 *  One control per coach history row. Tapping it loads that session's
 *  persisted recording from the IndexedDB `session-audio` store and
 *  offers the same share/download buttons as the coach feedback step
 *  (ShareAudioButtons) — the system share sheet where the browser
 *  supports sharing files, with download always available as fallback.
 *  The blob is loaded only after the user taps, never eagerly for the
 *  whole list. States are honest: no audioId = nothing was saved for
 *  this session; audioId but no blob = the recording is gone (deleted
 *  via Delete All Audio Data, or the save failed) — the row says so
 *  instead of pretending a share exists. */
function HistoryAudioShare({ audioId }: { audioId?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // NOTE: there is deliberately NO 'loading' state here. Setting state
  // inside this effect (e.g. setState('loading') before the await)
  // re-runs the effect, whose cleanup cancels the in-flight load — the
  // panel then sticks on "Loading…" forever. 'idle' + open IS the
  // loading UI: the load starts once and only the completion ('ready'
  // / 'gone') changes state.
  const [state, setState] = useState<'idle' | 'ready' | 'gone'>('idle');
  const [recording, setRecording] = useState<SharedRecording | null>(null);
  useEffect(() => {
    if (!open || !audioId || state !== 'idle') return;
    let cancelled = false;
    void (async () => {
      try {
        const entry = await loadSessionAudio(audioId);
        if (cancelled) return;
        if (!entry) {
          setState('gone');
          return;
        }
        setRecording(
          sharedRecordingFromStored(
            entry.blob,
            fileNameForStoredAudio(entry.meta, audioExtension(entry.blob.type)),
          ),
        );
        setState('ready');
      } catch {
        // loadSessionAudio itself never throws (null on error) — this
        // is belt-and-braces; a failed load reads as "gone", never as
        // a fake recording.
        if (!cancelled) setState('gone');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, audioId, state]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="font-semibold text-[#15803D] underline"
      >
        {t('share.historyShareAudio')}
      </button>
      {open && (
        <div className="w-full">
          {!audioId ? (
            <ShareAudioButtons recording={null} noRecordingReason={t('share.historyNoAudio')} />
          ) : state === 'idle' ? (
            <span className="text-xs text-[#6B7280]">{t('common.loading')}</span>
          ) : state === 'gone' ? (
            <ShareAudioButtons recording={null} noRecordingReason={t('share.historyAudioGone')} />
          ) : (
            <ShareAudioButtons recording={recording} note={t('share.savedNote')} />
          )}
        </div>
      )}
    </>
  );
}

/** M2: the Incorrect / Missed filter classifies by the mistake's TYPE —
 *  never by whether the engine returned a `heard` value. Entries with
 *  no type (older saves) read as 'missed', like their row label does.
 *  The other types (extra / repeated / sequence / skipped) appear under
 *  All only — they are neither incorrect nor missed words. */
function matchesMistakeFilter(m: MistakeEntry, f: 'all' | 'incorrect' | 'missed'): boolean {
  if (f === 'all') return true;
  if (f === 'incorrect') return m.type === 'incorrect';
  return m.type === 'missed' || m.type === undefined;
}
function testSessionTypeLabel(type: string, t: (key: string) => string): string {
  switch (type) {
    case 'sequential': return t('test.typeSequential');
    case 'random': return t('test.typeRandom');
    case 'middle': return t('test.typeMiddle');
    case 'completion': return t('test.typeCompletion');
    case 'revision': return t('test.typeRevision');
    case 'difficult': return t('test.typeDifficult');
    default: return type;
  }
}
function testSessionScopeLabel(scope: string, t: (key: string) => string): string {
  switch (scope) {
    case 'memorised': return t('test.scopeMemorised');
    case 'practised': return t('test.scopePractised');
    case 'weakest': return t('test.weakestLinkShort');
    case 'any': return t('test.scopeAny');
    default: return scope;
  }
}

/** BB: coach sessions (CoachSessionRecord) into history rows, using the
 *  REAL measured accuracy from each record — never a derived figure.
 *  `audioId` travels with the row so the history can offer share /
 *  download of that session's persisted recording (HistoryAudioShare);
 *  `isCoach` marks the row as a coach row (manual and test rows never
 *  get an audio control). */
function coachSessionRows(sessions: CoachSessionRecord[], t: (key: string) => string): { at: string; label: string; detail: string; audioId?: string; isCoach: boolean }[] {
  return sessions.map((s) => ({
    at: localDayOfIso(s.date),
    label: t('rb.dash.coachingLabel'),
    detail: `${t('rb.dash.pctCorrect').replace('{pct}', String(Math.round(s.accuracy)))} · ${s.mistakes === 1 ? t('rb.dash.oneMistake') : t('rb.dash.nMistakes').replace('{n}', String(s.mistakes))} · ${s.range}`,
    audioId: s.audioId,
    isCoach: true,
  }));
}

function coachAccuracyRecords(sessions: CoachSessionRecord[]): { at: string; pct: number }[] {
  return sessions.map((s) => ({ at: s.date, pct: s.accuracy }));
}

/** Local translated labels for stored enum values (progress.ts keeps
 *  English labels for these; the client maps them to translated keys
 *  instead — progress.ts itself is never touched). */
function goalTypeLabel(type: GoalType, t: (key: string) => string): string {
  return type === 'memorisation' ? t('goal.typeMemorisation') : type === 'revision' ? t('goal.typeRevision') : t('goal.typeReading');
}
function goalTypeDesc(type: GoalType, t: (key: string) => string): string {
  return type === 'memorisation' ? t('goal.typeMemorisationDesc') : type === 'revision' ? t('goal.typeRevisionDesc') : t('goal.typeReadingDesc');
}

/** Colours for the mistake-type-over-time stacked bars. */
const MISTAKE_TYPE_COLORS: Record<MistakeType, string> = {
  missed: '#15803D',
  incorrect: '#FF8A00',
  extra: '#0F5E7F',
  repeated: '#B45309',
  sequence: '#C9A227',
  skipped: '#9CA3AF',
};

const TABS = [
  { id: 'dashboard', label: 'rb.dash.tabDashboard' },
  { id: 'goals', label: 'rb.dash.tabGoals' },
  { id: 'memorization', label: 'rb.dash.tabMemorization' },
  { id: 'activity', label: 'rb.dash.tabActivity' },
  { id: 'community', label: 'rb.dash.tabCommunity' },
] as const;
type ProgressTab = (typeof TABS)[number]['id'];

/** Tarteel-style top bar for the progress hub: back arrow in a circle
 *  (left), our own I Love Islam logo mark centred, profile + settings
 *  (right). The logo is our own mark (public/logo.svg) — never Tarteel's.
 *  Back unwinds one level (2026-11-30): on a non-Dashboard tab it
 *  resets to the Dashboard tab (`unwind`); only on the Dashboard tab
 *  does it go to the Features menu. */
function HubTopBar({ unwind }: { unwind?: () => void }) {
  const t = useT();
  // v1.14 floating back: scrolled down, only the back button
  // remains (same unwind / destination as the header copy, which
  // drops its label/tab stop while the floating copy shows).
  const scrolled = useScrolledPast();
  const backChevron = (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
  const backClass =
    'press flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-hairline bg-card text-ink';
  return (
    <div className="flex items-center justify-between">
      {scrolled && (
        <FloatingBackButton
          label={t('rb.search.goBack')}
          href={unwind ? undefined : '/?dashboard=1'}
          onClick={unwind}
        />
      )}
      {/* Back goes to the Features menu (the reader with the Dashboard
          open), not the bare reader home — fixed destination, never
          router.back(). */}
      {unwind ? (
        <button
          type="button"
          aria-label={scrolled ? undefined : t('rb.search.goBack')}
          aria-hidden={scrolled || undefined}
          tabIndex={scrolled ? -1 : undefined}
          data-testid="header-back"
          onClick={unwind}
          className={backClass}
        >
          {backChevron}
        </button>
      ) : (
        <Link
          href="/?dashboard=1"
          aria-label={scrolled ? undefined : t('rb.search.goBack')}
          aria-hidden={scrolled || undefined}
          tabIndex={scrolled ? -1 : undefined}
          data-testid="header-back"
          className={backClass}
        >
          {backChevron}
        </Link>
      )}
      <Link href="/" aria-label={`I Love Islam — ${t('nav.home')}`} className="shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="I Love Islam" width={36} height={36} className="h-9 w-9" />
      </Link>
      <span className="flex shrink-0 items-center gap-1">
        <Link
          href="/hifz/settings"
          aria-label={t('rb.dash.profileLabel')}
          className="flex h-10 w-10 items-center justify-center rounded-full text-[#111827] hover:bg-white"
        >
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <circle cx="12" cy="9.5" r="3" />
            <path d="M5.8 18.5c1.4-2.6 3.6-3.9 6.2-3.9s4.8 1.3 6.2 3.9" />
          </svg>
        </Link>
        <Link
          href="/hifz/settings"
          aria-label={t('set.title')}
          className="flex h-10 w-10 items-center justify-center rounded-full text-[#111827] hover:bg-white"
        >
          <OutlineIcon name="gear" />
        </Link>
      </span>
    </div>
  );
}

/** Streak card (Dashboard + Activity tabs), rebuilt to Tarteel's
 *  horizontal layout: flame in a circle at the left with the orange day
 *  count below it, a mint-green panel in the middle with Fri–Thu day
 *  labels + diamonds and "Longest Streak N Day" at the bottom, and a
 *  bell + green plus-in-circle at the right. */
function StreakCard({ streak, longestStreak, activity, addHref, bellHref }: {
  streak: number;
  longestStreak: number;
  activity: Record<string, number>;
  addHref: string;
  /** Fix 2: the bell is a real link to the Reminders screen (Settings),
   *  not a tab switch. Both icons carry VISIBLE labels, not just
   *  aria-labels. */
  bellHref: string;
}) {
  const t = useT();
  const locale = useUiLocale();
  const now = new Date();
  // BB: the streak count is a true circular progress ring — progress
  // toward the user's longest streak (their own best, never an
  // invented target). A streak at its best fills the ring; no longest
  // streak yet means any live streak fills it, and 0 fills nothing.
  const ringPct =
    longestStreak > 0 ? Math.min(100, Math.round((streak / longestStreak) * 100)) : streak > 0 ? 100 : 0;
  const ringR = 24;
  const ringC = 2 * Math.PI * ringR;
  const back = (now.getDay() - 5 + 7) % 7; // days since Friday (5)
  const friday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const d = new Date(friday.getFullYear(), friday.getMonth(), friday.getDate() + i);
    const key = localDateString(d);
    const isToday = key === localDateString(now);
    const label = new Intl.DateTimeFormat(localeTag(locale), { weekday: 'short' }).format(d);
    return { label, date: key, active: (activity[key] ?? 0) > 0, future: d > now, isToday };
  });
  return (
    <div className="gold-tint rounded-2xl p-5 shadow-card">
      <div className="flex items-stretch gap-3">
      {/* Left: streak ring — flame inside a circular progress ring, day
          count below. The Fri–Thu week view (diamonds) is unchanged. */}
      <div className="flex w-14 shrink-0 flex-col items-center justify-center">
        <span className="relative flex h-14 w-14 items-center justify-center">
          <svg
            width="56"
            height="56"
            viewBox="0 0 56 56"
            className="absolute inset-0"
            role="img"
            aria-label={t('rb.dash.streakRingLabel').replace('{n}', String(streak)).replace('{pct}', String(ringPct)).replace('{m}', String(longestStreak))}
          >
            <circle cx="28" cy="28" r={ringR} fill="none" stroke="#FFE9C2" strokeWidth="5" />
            <circle
              cx="28" cy="28" r={ringR} fill="none" stroke="#FF8A00" strokeWidth="5"
              strokeLinecap="round" strokeDasharray={`${(ringPct / 100) * ringC} ${ringC}`}
              transform="rotate(-90 28 28)"
            />
          </svg>
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F4F5F7]">
            <ToolIcon name="flame" className="h-7 w-7 text-[#FF8A00]" />
          </span>
        </span>
        <p className="mt-1.5 whitespace-nowrap text-sm font-semibold text-ink">
          {streak} {streak === 1 ? t('common.day') : t('common.days')}
        </p>
      </div>
      {/* Middle: mint panel — day labels, diamonds, longest streak. */}
      <div className="min-w-0 flex-1 rounded-xl bg-card px-3 py-2.5">
        <div className="flex items-start justify-between gap-1" role="img" aria-label={t('rb.dash.weekLabel')}>
          {days.map((d) => (
            <span
              key={d.date}
              className="flex flex-1 flex-col items-center gap-1.5"
              title={`${d.label} ${d.date}: ${d.active ? t('rb.dash.stPractised') : d.future ? t('rb.dash.stNotYet') : t('rb.dash.stNoPractice')}`}
            >
              <span className={`text-[12px] ${d.isToday ? 'font-semibold text-[#15803D]' : 'text-muted'}`}>{d.label}</span>
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full ${
                  d.active
                    ? 'bg-[#57D798] text-[#102E26]'
                    : 'border border-hairline bg-transparent'
                }`}
              >
                {d.active && <ToolIcon name="check" className="h-4 w-4" />}
              </span>
            </span>
          ))}
        </div>
        <p className="mt-2 text-center text-xs">
          <span className="text-muted">{t('rb.dash.longestStreak')} </span>
          <span className="font-semibold" style={{ color: 'var(--gold-text)' }}>{longestStreak} {longestStreak === 1 ? t('common.day') : t('common.days')}</span>
        </p>
      </div>
      {/* Right: bell (reminders) + green plus (log a session), each with
          a VISIBLE label underneath (fix 2) — the icons alone had none. */}
      </div>
      <div className="mt-3 flex items-center gap-2 border-t border-hairline pt-2">
        <a href={bellHref} aria-label={t('rb.dash.reminders')} className="btn-t">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.7 21a2 2 0 0 1-3.4 0" />
          </svg>
          {t('rb.dash.reminders')}
        </a>
        <a href={addHref} aria-label={t('rb.dash.addSessionLink')} className="btn-t">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v8M8 12h8" />
          </svg>
          {t('rb.dash.addSessionLink')}
        </a>
      </div>
    </div>
  );
}

/** One per-type daily goal card (Dashboard Today's Goals + Memorization
 *  Goals). A target of 0 renders as "Not Set" — targets default to 3/3/5,
 *  so this is only a defensive branch, never invented data. */
function TypeGoalCard({ type, goal, onTargetChange, onLog, onUndo, canUndo }: {
  type: GoalType;
  goal: { done: number; target: number };
  onTargetChange: (type: GoalType, target: number) => void;
  onLog: (type: GoalType, count: number) => void;
  /** Fix 1: undo the last +1/+5 tap on this goal (only the card that was
   *  just logged offers it). */
  onUndo?: () => void;
  canUndo?: boolean;
}) {
  const t = useT();
  const met = goal.target > 0 && goal.done >= goal.target;
  return (
    <div className="rounded-xl border border-[#E8EAED] bg-[#F4F5F7] p-4">
      <div className="flex items-center gap-3">
        {goal.target > 0 ? (
          <GoalRing done={goal.done} target={goal.target} />
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#E8EAED] text-xs font-bold text-[#6B7280]">{t('rb.dash.notSet')}</span>
        )}
        <div className="min-w-0">
          <p className="font-bold text-[#111827]">{goalTypeLabel(type, t)}</p>
          <p className="text-sm text-[#6B7280]">
            {goal.target > 0 ? (
              <>{goal.done} / {goal.target} {goal.target === 1 ? t('common.ayah') : t('common.ayahs')} {met ? t('prog.goalMetShort') : t('prog.today')}</>
            ) : (
              t('rb.dash.notSet')
            )}
          </p>
        </div>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">{goalTypeDesc(type, t)}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs font-semibold text-[#6B7280]">
          {t('prog.target')}
          <select
            value={goal.target}
            onChange={(e) => onTargetChange(type, Number(e.target.value))}
            className="min-h-11 rounded-lg border border-[#E8EAED] bg-white px-2 py-1.5 text-sm"
            aria-label={t('rb.dash.dailyTargetInAyahs').replace('{label}', goalTypeLabel(type, t))}
          >
            {TYPE_GOAL_OPTIONS.map((n) => (
              <option key={n} value={n}>{n === 1 ? `1 ${t('common.ayah')}` : t('prog.ayahsOption').replace('{n}', String(n))}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => onLog(type, 1)}
          disabled={met}
          className="min-h-11 rounded-full border border-[#15803D] px-3 py-1.5 text-xs font-semibold text-[#15803D] hover:bg-[#E4FFF2] disabled:opacity-40"
        >
          {t('prog.plusOne')}
        </button>
        <button
          type="button"
          onClick={() => onLog(type, 5)}
          disabled={met}
          className="min-h-11 rounded-full border border-[#15803D] px-3 py-1.5 text-xs font-semibold text-[#15803D] hover:bg-[#E4FFF2] disabled:opacity-40"
        >
          {t('prog.plusFive')}
        </button>
        {canUndo && (
          <button
            type="button"
            onClick={onUndo}
            className="min-h-11 rounded-full border border-[#E8EAED] px-3 py-1.5 text-xs font-semibold text-[#6B7280] hover:bg-[#F4F5F7]"
          >
            {t('prog.undo')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Memorization tab goal row (Tarteel layout): a collapsible "Memorization"
/ *  / "Review" heading, then a white card "Memorization Goal / Not Set"
 *  (or the real done/target) with a chevron. Tapping the card reveals the
 *  ring + target controls underneath — that is the goal detail. */
function MemGoalRow({ label, goalLabel, type, goal, onTargetChange, onLog, onUndo, canUndo }: {
  label: string;
  goalLabel: string;
  type: GoalType;
  goal: { done: number; target: number };
  onTargetChange: (type: GoalType, target: number) => void;
  onLog: (type: GoalType, count: number) => void;
  onUndo?: () => void;
  canUndo?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const [detailOpen, setDetailOpen] = useState(false);
  const t = useT();
  const value = goal.target > 0 ? `${goal.done} / ${goal.target} ${goal.target === 1 ? t('common.ayah') : t('common.ayahs')}` : t('rb.dash.notSet');
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between py-1 text-left"
      >
        <span className="text-base font-bold text-[#111827]">{label}</span>
        <ToolIcon
          name="chevronDown"
          className={`h-5 w-5 text-[#9CA3AF] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-expanded={detailOpen}
            onClick={() => setDetailOpen((v) => !v)}
            className="mt-2 flex w-full items-center justify-between rounded-xl border border-[#E8EAED] bg-white p-4 text-left shadow-sm"
          >
            <span>
              <span className="block text-base text-[#111827]">{goalLabel}</span>
              <span className="mt-0.5 block text-xl font-bold text-[#15803D]">{value}</span>
            </span>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>
          {detailOpen && (
            <div className="mt-3">
              <TypeGoalCard type={type} goal={goal} onTargetChange={onTargetChange} onLog={onLog} onUndo={onUndo} canUndo={canUndo} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Mistakes overview card — live counts from the real mistake log,
 *  linking to the dedicated /hifz/mistakes screen. Used on the
 *  Dashboard tab and the Activity tab. With no mistakes yet it says
 *  so honestly instead of showing a zeroed chart. */
function MistakesOverviewCard({ mistakes }: { mistakes: MistakeEntry[] }) {
  const t = useT();
  const uncorrected = mistakes.reduce((s, m) => s + (m.corrected ? 0 : m.attempts), 0);
  const top = mistakesByWord(mistakes, { uncorrectedOnly: true, limit: 1 })[0] ?? null;
  return (
    <Link
      href="/hifz/mistakes"
      className="block rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm hover:border-[#15803D] sm:p-6"
    >
      <span className="flex items-center justify-between gap-3">
        <span className="text-xl font-bold text-[#111827]">{t('mistakes.title')}</span>
        <span aria-hidden="true" className="font-bold text-[#15803D]">→</span>
      </span>
      <span className="mt-1 block text-sm text-[#6B7280]">
        {mistakes.length === 0 ? (
          t('mistakes.empty')
        ) : (
          <>
            {t('mistakes.cardLine').replace('{n}', String(uncorrected))}
            {top ? (
              <>
                {' · '}
                <span dir="rtl" lang="ar" className="font-quran text-base">{top.word}</span>
                {` ${top.surah}:${top.ayah}`}
              </>
            ) : (
              ` · ${t('mistakes.allCorrected')}`
            )}
          </>
        )}
      </span>
      <span className="mt-2 block text-sm font-semibold text-[#15803D]">{t('mistakes.viewOverview')}</span>
    </Link>
  );
}

export default function MyProgressClient() {
  const [progress, setProgress] = useState<HifzProgress | null>(null);
  const [mistakes, setMistakes] = useState<MistakeEntry[]>([]);
  const [settings, setSettings] = useState<HifzSettings | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const t = useT();
  const [importMsg, setImportMsg] = useState<string | null>(null);
  // v1.35: an encrypted backup picked here is held (still sealed)
  // until its password is entered below — same unlock + replace
  // flow as Settings → Your Data, instead of failing as "not JSON".
  const [pendingVaultText, setPendingVaultText] = useState<string | null>(null);
  const [vaultPw, setVaultPw] = useState('');
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [offlineSaving, setOfflineSaving] = useState(false);
  // Fix 5: live offline-save progress (attempted / total) so the button
  // never sits on a bare "Saving…" with no feedback.
  const [offlineProgress, setOfflineProgress] = useState<{ done: number; total: number } | null>(null);
  // Fix 5: visible confirmation when "Download my progress" runs.
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  // Fix 1: undo for the last +1/+5 tap — the pre-tap progress document,
  // so undo restores the counter, the hand-logged ayahs and any streak
  // advance exactly. In-memory only, most recent tap only.
  const [lastLog, setLastLog] = useState<{ type: GoalType; count: number; prev: HifzProgress } | null>(null);
  const [swReady, setSwReady] = useState<boolean | null>(null);
  // H-03 (v1.7): the packaged app has no service worker by design
  // (PWAProvider skips registration under Capacitor), so the "Save
  // surahs for offline use" button below would fetch 122 URLs and
  // save nothing — its "Saved … airplane mode works" message would
  // be false. In the app the section shows the honest offline
  // picture (rb.dash.offlineAppNote) instead; the save flow stays
  // for the website only. Set post-mount, like swReady, so the
  // prerender matches.
  const [isApp, setIsApp] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // Add Session (off-platform session / streak restore, screenshot 7).
  // Surah + range: the ayahs covered are ALWAYS the chosen range
  // (to - from + 1), never a separately typed number.
  // Default date is TODAY (fix 5): yesterday stays pickable by hand for
  // streak restore, it is just no longer the default.
  const [addDate, setAddDate] = useState(() => localDateString());
  const [addType, setAddType] = useState<GoalType>('reading');
  const [addSurah, setAddSurah] = useState(1);
  const [addFromAyah, setAddFromAyah] = useState(1);
  const [addToAyah, setAddToAyah] = useState(7);
  const [addMinutes, setAddMinutes] = useState(10);
  const [addMsg, setAddMsg] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ExternalSession[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ili_sessions_v1') ?? '[]') as ExternalSession[];
    } catch {
      return [];
    }
  });
  // BB: coach sessions (listCoachSessions, lib/session-records.ts).
  // Sync localStorage read; a missing/corrupt store reads as empty.
  const [coachSessions, setCoachSessions] = useState<CoachSessionRecord[]>(() => {
    try {
      return listCoachSessions();
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      setCoachSessions(listCoachSessions());
    } catch {
      /* coach history is a progressive enhancement */
    }
  }, []);
  // Mistake log filters + weak spots.
  const [mistakeFilter, setMistakeFilter] = useState<'all' | 'incorrect' | 'missed'>('all');
  // BB: which weak-spot bar is tapped open (interactive chart detail).
  const [selectedWeak, setSelectedWeak] = useState<{ surah: number; ayah: number; word: string } | null>(null);
  // BB: guest display name, edited inline on the dashboard (local only).
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  // Stage 5 (§11): delete-all-mistakes confirm step. This hook MUST live
  // with the other hooks above the loading early-return — a useState below
  // it changes the hook count between renders (React error #310).
  const [confirmClearMistakes, setConfirmClearMistakes] = useState(false);
  // m9: per-row Clear asks first (same two-step pattern as delete-all).
  const [confirmClearIdx, setConfirmClearIdx] = useState<number | null>(null);
  // Last-read + favourites (bookmarks), spec §22.4.
  const [lastRead, setLastRead] = useState<{ surah: number; name: string; slug: string; at: number } | null>(null);
  const [bookmarks, setBookmarks] = useState<{ surahNumber: number; verseNumber: number; surahName?: string }[]>([]);
  // Stage 6 (§18/§19): completed test sessions + any unfinished test, for
  // the test-performance and session-history sections. Read once on mount.
  const [testSessions, setTestSessions] = useState<TestSessionRecord[]>(() => loadTestSessions());
  const [unfinishedTest, setUnfinishedTest] = useState<InProgressTest | null>(() => loadInProgressTest());
  const [mushafPage, setMushafPage] = useState<number | null>(null);
  const [mushafEdition, setMushafEdition] = useState<ReturnType<typeof currentEdition>>('madani-1405');
  useEffect(() => {
    try {
      const lr = localStorage.getItem('ili_last_read_v1');
      if (lr) setLastRead(JSON.parse(lr) as { surah: number; name: string; slug: string; at: number });
      const b = localStorage.getItem('quran_bookmarks_v2');
      if (b) setBookmarks(JSON.parse(b) as { surahNumber: number; verseNumber: number; surahName?: string }[]);
      const mp = localStorage.getItem('ili_mushaf_reader_pos_v1');
      if (mp) {
        const parsed = JSON.parse(mp) as { page?: number; edition?: string };
        if (typeof parsed.page === 'number') { setMushafPage(parsed.page); setMushafEdition(normalizeMushafEditionId(parsed.edition) ?? currentEdition()); }
      }
    } catch {
      /* ignore */
    }
  }, []);
  // Engagement chart range.
  const [chartRange, setChartRange] = useState<'day' | 'week' | 'month'>('day');
  // Activity tab: collapsible Session History card + Achievements grid.
  const [showHistory, setShowHistory] = useState(false);
  // BB: Session History pagination — 15 rows at a time, "Show more"
  // adds 15. The stored list itself is uncapped (see doAddSession).
  const [historyLimit, setHistoryLimit] = useState(15);
  const [showBadges, setShowBadges] = useState(false);
  // Activity tab: Pages chart range (Tarteel's "Last 3 Days" dropdown).
  const [pagesRange, setPagesRange] = useState<'3' | '7' | '14'>('3');
  // 5-tab progress hub (Dashboard / Goals / Memorization / Activity /
  // Community), in the style of the Tarteel app screenshots.
  const [tab, setTab] = useState<ProgressTab>('dashboard');
  // D4 (Memorize audit): "See my revision queue" must land ON the
  // Revision due section, not the top of the Memorization tab. A plain
  // #revision anchor cannot work on its own — the section only renders
  // once the Memorization tab is active, so the browser's native
  // anchor scroll fires before the section exists. Instead the
  // request is held here and scrolled to in the effect below, after
  // the tab switch has rendered the section.
  const [scrollToId, setScrollToId] = useState<string | null>(null);
  // Signal from the Dashboard's START A NEW GOAL button: opens the
  // Goals tab's create form (GoalsClient watches this prop).
  const [goalsCreateSignal, setGoalsCreateSignal] = useState(0);
  // Real local groups, for the Community tab's My Groups card.
  const [groups, setGroups] = useState(() => loadChallenges());

  const reload = useCallback(() => {
    try {
      setProgress(loadProgress());
      setMistakes(loadMistakes());
      setSettings(loadSettings());
      { const n0 = getStorageNotice(); setNotice(n0 ? t(n0) : null); }
      setTestSessions(loadTestSessions());
      setUnfinishedTest(loadInProgressTest());
      setGroups(loadChallenges());
    } catch {
      setProgress(null);
      setNotice(t('prog.loadError'));
    }
  }, [t]);

  useEffect(() => {
    reload();
    try {
      const q = new URLSearchParams(window.location.search);
      const requested = q.get('tab');
      if (
        requested === 'goals' || requested === 'memorization' ||
        requested === 'activity' || requested === 'community' || requested === 'dashboard'
      ) setTab(requested);
      // D4: a link to #revision (e.g. from the test summary) opens
      // the Memorization tab AND scrolls to the Revision due section
      // (id="revision"), even without ?tab= in the URL.
      if (window.location.hash === '#revision') {
        setTab('memorization');
        setScrollToId('revision');
      }
    } catch {
      /* ignore */
    }
    // Offline coach (§15.10): is the service worker actually controlling this page?
    // H-03 (v1.7): also record whether this is the packaged app (no
    // service worker by design) — see the isApp state above.
    setIsApp(
      typeof window !== 'undefined' &&
        !!(window as unknown as { Capacitor?: unknown }).Capacitor,
    );
    try {
      if ('serviceWorker' in navigator) {
        setSwReady(!!navigator.serviceWorker.controller);
        void navigator.serviceWorker.ready.then(() => setSwReady(true)).catch(() => undefined);
      } else {
        setSwReady(false);
      }
    } catch {
      setSwReady(false);
    }
  }, [reload]);

  // D4: scroll to a requested section once its tab has rendered it.
  // The Revision due section (id="revision") only exists while the
  // Memorization tab is active, so the scroll waits for that tab.
  // Instant (not smooth) so a link landing is already in place when
  // the page settles. The request is cleared once the tab is active,
  // whether or not the element was found — a stale id must not
  // yank the page on a later, unrelated tab switch.
  useEffect(() => {
    if (!scrollToId) return;
    if (tab !== 'memorization') return;
    const el = document.getElementById(scrollToId);
    if (el) el.scrollIntoView({ block: 'start' });
    setScrollToId(null);
  }, [tab, scrollToId]);

  // Badges (free achievements, §23): derived from stored progress. The
  // snapshot is computed BEFORE the loading branch so the badges render
  // server-side too — with no progress loaded yet, a fresh default (all
  // 20 locked, 0% progress) is used. Otherwise the SSR HTML had no
  // badges markup at all and the section only appeared after hydration.
  // The fallback passes bestTestPct: null deliberately, so the server
  // render and the client hydration render are identical.
  const badgeSnapshot =
    progress === null
      ? buildBadgeSnapshot(createDefaultProgress(), { bestTestPct: null })
      : buildBadgeSnapshot(progress, { bestTestPct: loadBestTestPct() });
  const earnedCount = evaluateBadges(badgeSnapshot).filter((r) => r.earned).length;

  // Activity tab — Session History rows (hand-logged sessions + completed
  // tests + coach sessions, newest first). Coach sessions come from
  // listCoachSessions() (lib/session-records.ts, real measured accuracy).
  // Computed once here so the compact card and the expanded list share
  // the same rows and count.
  const historyRows: { at: string; label: string; detail: string; href?: string; badge?: string; audioId?: string; isCoach?: boolean }[] = [
    ...sessions.map((s) => {
      // Every row in `sessions` was logged by hand outside the app, so
      // it carries the Manual badge — including entries saved before the
      // surah picker existed (those render without a surah, never crash).
      const surah = typeof s.surah === 'number' ? getSurahById(s.surah) : undefined;
      const range =
        surah && typeof s.fromAyah === 'number' && typeof s.toAyah === 'number'
          ? `${surah.name} ${s.fromAyah}–${s.toAyah} · `
          : '';
      return {
        at: s.date,
        label: goalTypeLabel(s.type as GoalType, t) ?? s.type,
        detail: `${range}${t('rb.dash.sessionRow').replace('{a}', String(s.ayahs)).replace('{m}', String(s.minutes))}`,
        badge: t('rb.dash.manualBadge'),
      };
    }),
    ...testSessions.map((s) => ({
      at: localDayOfIso(s.at),
      label: t('rb.dash.sessionTest').replace('{type}', s.type),
      detail: `${s.score}/${s.total} · ${s.mistakes} ${s.mistakes === 1 ? t('test.mistake') : t('test.mistakes')}`,
      href: '/hifz/test',
    })),
    ...coachSessionRows(coachSessions, t),
  ].sort((a, b) => b.at.localeCompare(a.at));

  if (progress === null || settings === null) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm">
          <p className="text-sm text-[#6B7280]">{t('prog.loading')}</p>
          {notice && <p className="mt-2 text-sm text-[#6B7280]">{notice}</p>}
        </div>
        <BadgesGrid snapshot={badgeSnapshot} />
      </div>
    );
  }

  const today = localDateString();
  const streak = currentStreakCount(progress.streak, today);
  const memorised = Object.entries(progress.ayahs).filter(([, a]) => a.status === 'memorised');
  const memorisedPct = Math.round((memorised.length / 6236) * 100);
  // Per-type daily goals (§15.8): separate targets + counters.
  const typeGoals = getTypeGoals(progress);

  // --- Analytics (spec §15): heatmap, surah strength, revision queue, weekly challenge.
  const activity = activityByDate(progress);
  const weekDays = weekPracticeDays(progress);
  const WEEK_CHALLENGE_DAYS = 5;
  const strengths = surahStrength(progress, ALL_SURAHS);
  const due = revisionDue(progress);
  // Stage 5 (§9): ayahs the user peeked at and has not yet recited clean
  // once since — they jump the revision queue ahead of the time-based list.
  const peeked = peekedDue(progress);

  // Stage 6 (§18): dashboard totals + summaries — all from stored data.
  const completedSurahList = completedSurahs(progress, ALL_SURAHS);
  const completedJuzList = completedJuz(progress);
  const summary = activitySummary(progress);
  const strongestWeek = strongestSurahThisWeek(progress, ALL_SURAHS);
  const difficult = difficultAyahs(mistakes);
  // Older saves lack longestStreak; the current streak is the honest floor.
  const longestStreak = progress.longestStreak ?? streak;
  const revisionNeeded = peeked.length + due.length;
  // Test performance: best / average of the last 5 / latest, from the
  // completed test sessions on this device.
  const testPcts = testSessions.map((s) => (s.total > 0 ? Math.round((s.score / s.total) * 100) : 0));
  const bestTestPct = testPcts.length > 0 ? Math.max(...testPcts) : null;
  const recentTestPcts = testPcts.slice(0, 5);
  const avgTestPct =
    recentTestPcts.length > 0
      ? Math.round(recentTestPcts.reduce((a, b) => a + b, 0) / recentTestPcts.length)
      : null;

  // BB — real analytics (progress.ts helpers, no invented data):
  // per-day accuracy from real scored sessions (tests + coach),
  // mistake frequency by type per week, week-over-week comparison,
  // and per-ayah mistake trends for the hardest ayahs. Anything with
  // no data renders an honest empty state in the Activity tab.
  const accuracyRecords = [
    ...testSessions.map((s) => ({ at: s.at, correct: s.score, total: s.total })),
    ...coachAccuracyRecords(coachSessions),
  ];
  const accTrend = accuracyTrend(accuracyRecords, 14);
  const mistakeTypeWeeks: MistakeTypeWeek[] = mistakesByTypeOverTime(mistakes, 6);
  const wow = weekOverWeek(
    progress,
    mistakes,
    testSessions.map((s) => ({ at: s.at, score: s.score, total: s.total })),
  );

  // 12-week activity heatmap (Monday-first columns). Dates are local; a day
  // counts when any ayah was last practised on it (see activityByDate).
  const heatmapWeeks: { date: string; count: number }[][] = (() => {
    const weeks: { date: string; count: number }[][] = [];
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) - 7 * 11);
    for (let w = 0; w < 12; w++) {
      const days: { date: string; count: number }[] = [];
      for (let d = 0; d < 7; d++) {
        const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + w * 7 + d);
        const key = localDateString(day);
        days.push({ date: key, count: day > now ? -1 : (activity[key] ?? 0) });
      }
      weeks.push(days);
    }
    return weeks;
  })();
  const heatColor = (count: number) =>
    count < 0 ? 'bg-transparent' : count === 0 ? 'bg-[#E8EAED]' : count <= 1 ? 'bg-[#bcd8c6]' : count <= 3 ? 'bg-[#7fb894]' : 'bg-[#15803D]';

  const changeTypeTarget = (type: GoalType, target: number) => {
    const next = setTypeGoalTarget(progress, type, target);
    saveProgress(next);
    setProgress(next);
  };

  // Fix 1: a +1/+5 tap is REAL practice, not just a counter bump. It is
  // logged through the same stores the coach and Add Session feed —
  // recordHandLoggedAyahs caps the today counter at the target and
  // records the ayahs per day, and recordMinutes(…, 0) re-runs the
  // streak check on the ayah rule (5 ayahs practised today meets the
  // daily goal) with no minutes invented. Week dots, heatmap and This
  // Week / This Month totals all derive from those same records, so
  // they move too. A tap at an already-met target records nothing.
  const logType = (type: GoalType, count: number) => {
    const before = getTypeGoals(progress)[type];
    if (before.target > 0 && before.done >= before.target) return;
    const next = recordMinutes(recordHandLoggedAyahs(progress, type, count), 0);
    const after = getTypeGoals(next)[type];
    const added = after.done - before.done;
    if (added <= 0) return;
    saveProgress(next);
    setProgress(next);
    setLastLog({ type, count: added, prev: progress });
  };

  /** Undo the last +1/+5 tap: restore the pre-tap progress document. */
  const undoLog = () => {
    if (!lastLog) return;
    saveProgress(lastLog.prev);
    setProgress(lastLog.prev);
    setLastLog(null);
  };

  /** Save the surah text the coach needs so it works in airplane mode (§15.10).
   *  Fix 5: shows LIVE progress (attempted / total + a bar) while saving,
   *  so it never sits on a bare "Saving…" with no feedback. */
  const saveForOffline = async () => {
    setOfflineSaving(true);
    setOfflineMsg(null);
    setOfflineProgress({ done: 0, total: 0 });
    try {
      const urls: string[] = [
        '/', '/hifz', '/hifz/recite', '/hifz/test', '/hifz/search',
        '/hifz/my-progress', '/hifz/challenges', '/hifz/juz-amma', '/hifz/plans',
        ...ALL_SURAHS.map(
          (s) => `/api/quran/verses/by_chapter/${s.id}?fields=text_indopak,text_uthmani&translations=20&audio=7&per_page=all`,
        ),
      ];
      let saved = 0;
      setOfflineProgress({ done: 0, total: urls.length });
      for (let i = 0; i < urls.length; i++) {
        try {
          const res = await fetch(urls[i]);
          if (res.ok) saved += 1;
        } catch {
          /* one failed fetch must not stop the rest */
        }
        // Progress counts ATTEMPTED fetches (not just successes), so the
        // bar always advances and can never stick mid-way.
        setOfflineProgress({ done: i + 1, total: urls.length });
      }
      setOfflineMsg(
        saved === urls.length
          ? t('rb.dash.savedOffline').replace('{n}', String(saved))
          : t('rb.dash.savedPartial').replace('{a}', String(saved)).replace('{b}', String(urls.length)),
      );
    } catch {
      setOfflineMsg(t('rb.dash.saveOfflineFail'));
    } finally {
      setOfflineSaving(false);
      setOfflineProgress(null);
    }
  };

  const doExport = () => {
    // Fix 5: visible confirmation (toast) when the download happens, so
    // the user can see it worked and which file to look for.
    const filename = `hifz-${today}.json`;
    if (!downloadProgressJson(
      filename,
      exportProgress(progress, mistakes, settings, {
        bookmarks: loadBookmarks(),
        challenges: loadChallenges(),
        goals: loadGoals(),
        readerPosition: readReaderSavedPos(847) as unknown as Record<string, unknown> | null,
          localData: collectBackupLocalData(window.localStorage),
      }),
    )) {setExportMsg(t('storage.downloadFail'));return;}
    setExportMsg(t('rb.dash.downloadedOk').replace('{f}', filename));
  };

  // v1.35 REPLACE restore, shared by the plain file and the
  // encrypted unlock below (same flow as Settings → Your Data):
  // the backup is validated first, then the user explicitly
  // confirms the replace, and only then is anything written.
  // Typed fields are a true replace — an empty/absent bookmarks /
  // challenges / goals list or reader position in the backup
  // CLEARS the current one, matching applyBackupLocalData's
  // absent-key removal. Typed fields are written after localData
  // so they win over its raw copies (ili_goals_v1 /
  // ili_mushaf_reader_pos_v1).
  const restoreBackupText = (text: string): boolean => {
    const result = importProgress(text);
    if (!result.ok) {
      setImportMsg(t(result.error));
      return false;
    }
    if (!window.confirm(t('backup.replaceConfirm'))) return false;
    const outcome = restoreVerified(result, () => {
      saveProgress(result.progress);
    saveMistakes(result.mistakes);
    saveSettings(result.settings);
    applyBackupLocalData(result.localData, window.localStorage);
    saveBookmarks(result.bookmarks);
    saveChallenges(result.challenges);
    saveGoals(result.goals as Goal[]);
    if (result.readerPosition) writeReaderSavedPos(result.readerPosition as unknown as ReaderSavedPos);
    else { try { window.localStorage.removeItem(READER_POS_KEY); } catch { /* ignore */ } }
    // v1.24 Phase 2: mirror + apply imported language/theme at once
    // (the Settings → Your Data import already did; this path left
    // the old language/theme painted until reload).
    });
    if(outcome!=='ok') {
      setImportMsg(t(outcome==='incomplete'?'lesson.incomplete':'storage.saveFail'));
      return false;
    }
    mirrorAllToIdb();
    syncPrefsFromStorage();
    setImportMsg(
      t('rb.dash.importedOk') +
        (result.bookmarks.length > 0 ? ' ' + t('rb.dash.bookmarksRestored').replace('{n}', String(result.bookmarks.length)) : '') +
        (result.challenges.length > 0 ? ' ' + t('rb.dash.challengesRestored').replace('{n}', String(result.challenges.length)) : ''),
    );
    reload();
    return true;
  };

  const doImport = (file: File) => {
    setImportMsg(null);
    if(file.size>BACKUP_MAX_FILE_BYTES){setImportMsg(t('backup.errTooLarge'));return;}
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      // Encrypted backup (ili-vault-v1 or Labs ili-local-backup-1):
      // hold it sealed and ask for its password below — nothing is
      // written until unlock + validation + replace-confirm pass.
      if (isVault(text) || isLabsBackup(text)) {
        setPendingVaultText(text);
        setVaultPw('');
        setImportMsg(t('studio.vault'));
        return;
      }
      setPendingVaultText(null);
      restoreBackupText(text);
    };
    reader.onerror = () => setImportMsg(t('rb.dash.fileUnreadable'));
    reader.readAsText(file);
  };

  const doVaultUnlock = async () => {
    if (!pendingVaultText) return;
    let text: string;
    try {
      text = isLabsBackup(pendingVaultText)
        ? await unlockLabsBackup(pendingVaultText, vaultPw)
        : await unlockBackup(pendingVaultText, vaultPw);
    } catch (err) {
      // Distinct error per failure (wrong password / damaged /
      // too large / short password), never one generic message.
      setImportMsg(t(backupErrorMessageKey(err)));
      return;
    }
    if (restoreBackupText(text)) {
      setPendingVaultText(null);
      setVaultPw('');
    }
  };

  const doAddSession = () => {
    try {
      const todayStr = localDateString();
      // Backdating is allowed for any past date — but the streak rule
      // is explicit and honest: ONLY yesterday can restore a missed
      // streak day. An older date is recorded in history (minutes +
      // ayahs) and never touches the streak, so backdated entries
      // cannot fabricate streak days. A future date is refused.
      if (!addDate || addDate > todayStr) {
        setAddMsg(t('prog.futureDate'));
        return;
      }
      // Surah + range: clamped to the surah, and the ayahs covered are
      // the range itself (to - from + 1) — never a separately typed
      // number, so the count can never disagree with the range.
      const surah = getSurahById(addSurah) ?? ALL_SURAHS[0];
      const from = Math.min(Math.max(1, addFromAyah), surah.ayahCount);
      const to = Math.min(Math.max(from, addToAyah), surah.ayahCount);
      const addAyahs = to - from + 1;
      let next = loadProgress();
      let msg: string;
      if (addDate === todayStr) {
        // Manual ayahs first: recordMinutes' daily-goal check counts
        // ayahs practised today (spec §5.1: goal minutes OR 5 ayahs),
        // so a 5+-ayah manual session meets the goal like a mic one.
        next = markManualPractice(next, surah.id, from, to, addType, addDate);
        next = recordMinutes(next, addMinutes);
        next = recordTypeActivity(next, addType, addAyahs);
        msg = t('rb.dash.sessionAddedToday').replace('{a}', String(addAyahs)).replace('{m}', String(addMinutes));
      } else if (addDate === previousLocalDate(todayStr)) {
        // Restore a missed day: yesterday counts toward the streak.
        const last = next.streak.lastActiveDate;
        if (last === addDate) {
          setAddMsg(t('rb.dash.dayInStreak'));
          return;
        }
        const newCount = last === previousLocalDate(addDate) ? next.streak.count + 1 : 1;
        next = {
          ...next,
          streak: {
            count: newCount,
            lastActiveDate: addDate,
          },
          // Stage 6 (§18): a restored streak day can set a new longest streak.
          longestStreak: Math.max(next.longestStreak ?? next.streak.count, newCount),
        };
        next = markManualPractice(next, surah.id, from, to, addType, addDate);
        msg = t('rb.dash.sessionAddedYesterday');
      } else {
        // Older than yesterday: history only. No streak change, no
        // minutes added to any daily total (minutesToday is today-only
        // by design) — the minutes and ayahs live in the session record,
        // and the ayahs are recorded per-ayah on their own date
        // (markManualPractice never moves practice backwards).
        next = markManualPractice(next, surah.id, from, to, addType, addDate);
        msg = t('prog.sessionAddedPast').replace('{date}', addDate);
      }
      saveProgress(next);
      setProgress(next);
      const entry: ExternalSession = { date: addDate, type: addType, ayahs: addAyahs, minutes: addMinutes, surah: surah.id, fromAyah: from, toAyah: to, manual: true };
      // BB: no 30-entry cap — the whole history is kept and paginated
      // in the Session History list instead.
      const list = [entry, ...sessions];
      setSessions(list);
      try {
        localStorage.setItem('ili_sessions_v1', JSON.stringify(list));
      } catch {
        /* ignore */
      }
      setAddMsg(msg);
    } catch {
      setAddMsg(t('rb.dash.sessionSaveFail'));
    }
  };

  /** Mark every mistake on one WORD corrected — used by the weak-spots
   *  chart detail. The chart ranks per word (M1), so correcting a row
   *  corrects the whole word (every ayah it was missed in), not one
   *  ayah of it. History is kept, flagged corrected. */
  const markWordCorrected = (word: string) => {
    const next = markWordMistakesCorrectedByWord(mistakes, word);
    saveMistakes(next);
    setMistakes(next);
  };

  /** Save / clear the guest display name (local only, settings store). */
  const saveDisplayName = (name: string) => {
    const trimmed = name.trim().slice(0, 30);
    const next = { ...settings, displayName: trimmed ? trimmed : undefined };
    saveSettings(next);
    setSettings(next);
    setEditingName(false);
  };

  const clearMistake = (idx: number) => {
    const next = mistakes.filter((_, i) => i !== idx);
    saveMistakes(next);
    setMistakes(next);
    setConfirmClearIdx(null);
  };

  const markOneCorrected = (idx: number) => {
    const next = mistakes.map((m, i) =>
      i === idx ? { ...m, corrected: true, correctedAt: new Date().toISOString() } : m,
    );
    saveMistakes(next);
    setMistakes(next);
  };

  // Stage 5 (§11): delete controls. Mistake history is deleted outright;
  // audio is different — recordings are stored on-device (IndexedDB,
  // BA 2026-11-23) when the saveAudio setting is on, and deleted via
  // deleteAllSessionAudio (Settings → Privacy). The control that matters
  // for future takes is stopping new recordings, the saveAudio setting below.
  const clearAllMistakes = () => {
    saveMistakes([]);
    setMistakes([]);
    setConfirmClearMistakes(false);
  };
  const setSaveAudio = (on: boolean) => {
    const next = { ...settings, saveAudio: on };
    saveSettings(next);
    setSettings(next);
  };

  return (
    <div className="space-y-6">
      <HubTopBar unwind={tab !== 'dashboard' ? () => setTab('dashboard') : undefined} />
      {notice && (
        <p role="status" className="rounded-xl border border-[#E8EAED] bg-white px-4 py-3 text-sm text-[#6B7280]">
          {notice}
        </p>
      )}

      {/* 5-tab progress hub — Dashboard / Goals / Memorization / Activity / Community.
          m6: the strip scrolls at 390px, so it fades at the right edge as a
          scroll cue (and the tabs are a touch tighter). */}
      <div role="tablist" aria-label={t('rb.dash.progressSections')} className="flex gap-1 overflow-x-auto border-b border-[#E8EAED] [-ms-overflow-style:none] [scrollbar-width:none] [mask-image:linear-gradient(to_right,black_97%,transparent_100%)] [&::-webkit-scrollbar]:hidden">
        {TABS.map((tb) => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            aria-selected={tab === tb.id}
            onClick={() => setTab(tb.id)}
            className={`flex min-h-[48px] shrink-0 items-center border-b-[3px] px-2.5 text-[15px] ${
              tab === tb.id
                ? 'border-[#0B6B3A] font-semibold text-[#15803D]'
                : 'border-transparent font-medium text-muted'
            }`}
          >
            {t(tb.label)}
          </button>
        ))}
      </div>

      {tab === 'dashboard' && (
        <div className="space-y-6" role="tabpanel" aria-label={t('rb.dash.tabDashboard')}>
          {/* BB: greeting with the optional guest display name (local
              only, stored in settings). No name stored = plain "Salam!"
              — never a fake name. Tap "Add your name" / "Edit name" to
              set or clear it. */}
          <div>
            <h2 className="text-[22px] font-bold text-[#111827]">
              {settings.displayName
                ? `${t('rb.dash.salam').replace(/!+\s*$/, '')} ${settings.displayName}!`
                : t('rb.dash.salam')}
            </h2>
            {editingName ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="display-name-input">{t('rb.dash.displayNameLabel')}</label>
                <input
                  id="display-name-input"
                  type="text"
                  value={nameDraft}
                  maxLength={30}
                  placeholder={t('rb.dash.namePlaceholder')}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveDisplayName(nameDraft);
                    if (e.key === 'Escape') setEditingName(false);
                  }}
                  className="min-h-11 rounded-lg border border-[#E8EAED] bg-white px-3 py-1.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => saveDisplayName(nameDraft)}
                  className="min-h-11 rounded-full bg-[#57D798] px-4 py-1.5 text-sm font-bold text-[#102E26]"
                >
                  {t('rb.dash.saveName')}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingName(false)}
                  className="min-h-11 rounded-full border border-[#E8EAED] px-4 py-1.5 text-sm font-semibold"
                >
                  {t('common.cancel')}
                </button>
                {settings.displayName && (
                  <button
                    type="button"
                    onClick={() => saveDisplayName('')}
                    className="min-h-11 rounded-full border border-red-200 px-4 py-1.5 text-sm font-semibold text-red-700"
                  >
                    {t('rb.dash.clearName')}
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setNameDraft(settings.displayName ?? '');
                  setEditingName(true);
                }}
                className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-[#15803D] underline"
              >
                {settings.displayName ? t('rb.dash.editName') : t('rb.dash.addName')}
              </button>
            )}
          </div>

          {/* Active plan — the same line the hub shows (D3): the plan,
              its length and TODAY, counted from the start date. Links
              to the Plans page, where the day's ayahs wait. */}
          {progress !== null && (() => {
            const resolved = resolveActivePlan(progress.activePlan);
            if (!resolved) return null;
            return (
              <p className="rounded-2xl border border-[#E8EAED] bg-white px-4 py-3 text-sm shadow-sm">
                <span className="font-semibold text-[#111827]">
                  {t('prog.activePlanLabel')} {resolved.name} · {resolved.lengthLabel} · {t('common.day')}{' '}
                  {resolved.today}
                </span>
                {' — '}
                <Link href="/hifz/plans" className="font-semibold text-[#15803D] underline">
                  {t('plan.viewPlan')}
                </Link>
              </p>
            );
          })()}

          <StreakCard
            streak={streak}
            longestStreak={longestStreak}
            activity={activity}
            addHref="/hifz/my-progress?tab=activity#add-session-heading"
            bellHref="/hifz/settings?section=reminders"
          />

          {/* Features promo — our own simple mosque icon (never
              Tarteel's artwork) and our own line; nothing is upsold,
              BB: the button opens the Features menu
              (the reader with the Dashboard open), where all 14 features
              live — not Settings. */}
          <section aria-label={t('rb.dash.exploreFree')} className="rounded-2xl border border-[#E8EAED] bg-white p-5 text-center shadow-sm sm:p-6">
            <span className="mx-auto flex h-16 w-16 items-center justify-center" aria-hidden="true">
              <ToolIcon name="mosque" className="h-14 w-14 text-[#C9A227]" />
            </span>
            <p className="mt-3 text-lg font-bold leading-snug text-[#111827]">{t('rb.dash.memBetter')}</p>
            <Link
              href="/?dashboard=1"
              className="btn-p mt-4 w-full"
            >{t('rb.dash.exploreAllFree')}</Link>
            <p className="mt-2 text-xs text-[#6B7280]">{t('rb.dash.settingsPromoNote').replace('{feature}', t('set.detectMistakes')).replace('{settings}', t('set.title')).replace('{recitation}', t('set.recitation'))}</p>
          </section>

          {/* Highlights — Testing Mode in the one deep-green promo pattern. */}
          <section aria-label={t('rb.dash.highlights')}>
            <h2 className="text-xl font-semibold text-ink">{t('rb.dash.highlights')}</h2>
            <div className="mt-3">
              <PromoCard
                eyebrow={t('rb.dash.testingModeLabel')}
                title={t('rb.dash.newFeature')}
                body={t('rb.dash.testRandom')}
                ctaLabel={t('rb.dash.testYourselfNow')}
                href="/hifz/test"
              />
            </div>
          </section>

          {/* Mistakes overview — live counts, links to /hifz/mistakes. */}
          <MistakesOverviewCard mistakes={mistakes} />

          {/* Shareable progress card — drawn on-device from real
              progress (ShareCard.tsx), shareable to WhatsApp/social. */}
          <ShareCardSection progress={progress} />

          {/* Today's goals — the three per-type daily goals, with a way to start a new goal. */}
          <section aria-labelledby="today-goals-heading">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="today-goals-heading" className="text-xl font-bold text-[#111827]">{t('rb.goals.todayGoals')}</h2>
              <button
                type="button"
                onClick={() => setTab('goals')}
                className="text-sm font-medium text-[#6B7280] hover:text-[#111827]"
              >{t('rb.dash.seeAll')}</button>
            </div>
            <button
              type="button"
              onClick={() => { setGoalsCreateSignal((n) => n + 1); setTab('goals'); }}
              className="btn-s mt-3 w-full"
            >
              {t('rb.dash.startNewGoal')}
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#57D798] text-[#102E26]" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </span>
            </button>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              {(['memorisation', 'revision', 'reading'] as GoalType[]).map((type) => (
                <TypeGoalCard key={type} type={type} goal={typeGoals[type]} onTargetChange={changeTypeTarget} onLog={logType} onUndo={undoLog} canUndo={lastLog?.type === type} />
              ))}
            </div>
          </section>

      {/* Stage 6 (§18): totals — every number traces to stored progress. */}
      <section aria-label={t('rb.dash.totals')} className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.dash.surahsCompleted')}</p>
          <p className="mt-1 text-3xl font-bold text-[#111827]">{completedSurahList.length}</p>
          <p className="mt-1 text-xs text-[#6B7280]">{t('rb.dash.of114')}</p>
        </div>
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.dash.juzCompleted')}</p>
          <p className="mt-1 text-3xl font-bold text-[#111827]">{completedJuzList.length}</p>
          <p className="mt-1 text-xs text-[#6B7280]">
            {t('rb.dash.of30')}{completedJuzList.length > 0 ? ` · Juz ${completedJuzList.join(', ')}` : ''}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.dash.thisWeek')}</p>
          <p className="mt-1 text-3xl font-bold text-[#111827]">{summary.weekAyahs}</p>
          <p className="mt-1 text-xs text-[#6B7280]">
            {summary.weekAyahs === 1 ? t('common.ayah') : t('common.ayahs')} · {summary.weekDays} {summary.weekDays === 1 ? t('common.day') : t('common.days')}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.dash.thisMonth')}</p>
          <p className="mt-1 text-3xl font-bold text-[#111827]">{summary.monthAyahs}</p>
          <p className="mt-1 text-xs text-[#6B7280]">
            {summary.monthAyahs === 1 ? t('common.ayah') : t('common.ayahs')} · {summary.monthDays} {summary.monthDays === 1 ? t('common.day') : t('common.days')}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.dash.readingToday')}</p>
          <p className="mt-1 text-3xl font-bold text-[#111827]">
            {typeGoals.reading.done}<span className="text-lg text-[#6B7280]"> / {typeGoals.reading.target}</span>
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">{t('rb.dash.ayahsLogMore')}</p>
        </div>
      </section>

      {/* Stage 6 (§18): at a glance — two summaries from real data, each
          with an honest empty state when there is nothing to summarise.
          (Fix 4: the third card repeated "Continue where you left off" —
          that lives in its own section below now.) */}
      <section aria-labelledby="glance-heading" className="grid gap-4 sm:grid-cols-3">
        <h2 id="glance-heading" className="sr-only">{t('rb.dash.glanceHeading')}</h2>
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.dash.strongestWeek')}</p>
          {strongestWeek ? (
            <>
              <p className="mt-2 text-xl font-bold text-[#111827]">{strongestWeek.name}</p>
              <p className="mt-1 text-sm text-[#6B7280]">
                {t('rb.dash.strongestPractised').replace('{n}', String(strongestWeek.ayahsPractised)).replace('{ayahs}', strongestWeek.ayahsPractised === 1 ? t('common.ayah') : t('common.ayahs'))}
              </p>
              <Link href={`/hifz/${strongestWeek.slug}`} className="mt-3 inline-block font-semibold text-[#15803D] underline">{t('rb.dash.openIt')} →</Link>
            </>
          ) : (
            <p className="mt-2 text-sm text-[#6B7280]">{t('rb.dash.nothingStrongest')}</p>
          )}
        </div>
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{t('rb.dash.needRevision')}</p>
          {revisionNeeded > 0 ? (
            <>
              <p className="mt-2 text-xl font-bold text-[#111827]">
                {revisionNeeded} {revisionNeeded === 1 ? t('common.ayah') : t('common.ayahs')}
              </p>
              <p className="mt-1 text-sm text-[#6B7280]">
                {peeked.length > 0 ? t('rb.dash.peekedDue').replace('{n}', String(peeked.length)) + ' ' : ''}
                {due.length > 0 ? t('rb.dash.dueBySchedule').replace('{n}', String(due.length)) : ''}
              </p>
              <button type="button" onClick={() => { setTab('memorization'); setScrollToId('revision'); }} className="mt-3 inline-block font-semibold text-[#15803D] underline">{t('rb.dash.seeRevision')} →</button>
            </>
          ) : (
            <p className="mt-2 text-sm text-[#6B7280]">{t('rb.dash.nothingDue')}</p>
          )}
        </div>
      </section>

      {/* Continue where you left off + favourites — the ONE place this
          heading renders (fix 4): the at-a-glance card above that
          repeated it is deleted. The section also carries the Mushaf
          page fallback, so removing the card loses no resume path. */}
      {(lastRead || bookmarks.length > 0 || mushafPage !== null) && (
        <section aria-labelledby="continue-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
          {lastRead && (
            <>
              <h2 id="continue-heading" className="text-xl font-bold text-[#111827]">{t('prog.continue')}</h2>
              <p className="mt-1 text-sm text-[#6B7280]">
                {t('prog.lastRead')} <strong>{lastRead.name}</strong> —{' '}
                {new Date(lastRead.at).toLocaleDateString(localeTag(), { weekday: 'long', month: 'long', day: 'numeric' })}.
              </p>
              <Link href={`/hifz/${lastRead.slug}`} className="mt-3 inline-block rounded-full bg-[#57D798] px-4 py-2 text-sm font-bold text-[#102E26] hover:brightness-105">
                {t('prog.continueReading').replace('{name}', lastRead.name)}
              </Link>
            </>
          )}
          {!lastRead && mushafPage !== null && (
            <>
              <h2 id="continue-heading" className="text-xl font-bold text-[#111827]">{t('prog.continue')}</h2>
              <p className="mt-1 text-sm text-[#6B7280]">
                {t('rb.dash.mushafPage')} {mushafPage} — {t('rb.dash.lastPlace')}
              </p>
              <Link href={mushafHref({ page: mushafPage, fromEdition: mushafEdition })} className="mt-3 inline-block rounded-full bg-[#57D798] px-4 py-2 text-sm font-bold text-[#102E26] hover:brightness-105">
                {t('bm.openMushaf')}
              </Link>
            </>
          )}
          {bookmarks.length > 0 && (
            <div className={lastRead ? 'mt-5' : ''}>
              <h3 className="text-sm font-bold text-[#111827]">{t('prog.favourites')}</h3>
              {/* Stage 6 (§19): the shared bookmark store also holds Mushaf
                  page bookmarks (no surahNumber) — only ayah bookmarks
                  belong in this list; page bookmarks show on /hifz/bookmarks. */}
              <ul className="mt-2 space-y-1 text-sm">
                {bookmarks
                  .filter((b) => typeof b.surahNumber === 'number')
                  .slice(0, 10).map((b, i) => {
                  const bs = getSurahById(b.surahNumber);
                  return (
                    <li key={i} className="flex flex-wrap items-center gap-2 rounded-lg bg-[#F4F5F7] px-3 py-2">
                      <span>{bs ? bs.name : b.surahName ?? t('goal.surahNamed').replace('{name}', String(b.surahNumber))} {b.surahNumber}:{b.verseNumber}</span>
                      {bs && (
                        <Link href={`/hifz/${bs.slug}?ayah=${b.verseNumber}`} className="ml-auto font-semibold text-[#15803D] underline">
                          {t('prog.open')}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
              {bookmarks.filter((b) => typeof b.surahNumber === 'number').length > 10 && (
                <p className="mt-2 text-xs text-[#6B7280]">{t('prog.showingBookmarks').replace('{n}', String(bookmarks.filter((b) => typeof b.surahNumber === 'number').length))}</p>
              )}
              <Link href="/hifz/bookmarks" className="mt-3 inline-block font-semibold text-[#15803D] underline">{t('rb.dash.viewAllBookmarks')} →</Link>
            </div>
          )}
        </section>
      )}

        </div>
      )}

      {tab === 'goals' && (
        <div role="tabpanel" aria-label={t('rb.goals.goals')}>
          <GoalsClient createOpenSignal={goalsCreateSignal} />
        </div>
      )}

      {tab === 'memorization' && (
        <div className="space-y-6" role="tabpanel" aria-label={t('rb.dash.tabMemorization')}>
          {/* Memorization completion — compact row, like the reference:
              label + green percent + chevron to the memorised list below. */}
          <a
            href="#memorised-ayahs"
            className="flex items-center justify-between rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm"
            aria-label={`${t('rb.dash.memCompletion')} — ${memorisedPct}%`}
          >
            <span>
              <span className="block text-base text-[#111827]">{t('rb.dash.memCompletion')}</span>
              <span className="mt-0.5 block text-xl font-bold text-[#15803D]">{memorisedPct}%</span>
            </span>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </a>

          {/* Goals — Memorization Goal and Review Goal cards. The ring +
              target controls live behind each card's chevron (the goal
              detail), not inline. */}
          <section aria-labelledby="mem-goals-heading">
            <h2 id="mem-goals-heading" className="text-xl font-bold text-[#111827]">{t('rb.goals.goals')}</h2>
            <div className="mt-4 space-y-5">
              <MemGoalRow label={goalTypeLabel('memorisation', t)} goalLabel={t('rb.dash.memGoal')} type="memorisation" goal={typeGoals.memorisation} onTargetChange={changeTypeTarget} onLog={logType} onUndo={undoLog} canUndo={lastLog?.type === 'memorisation'} />
              <MemGoalRow label={goalTypeLabel('revision', t)} goalLabel={t('rb.dash.reviewGoal')} type="revision" goal={typeGoals.revision} onTargetChange={changeTypeTarget} onLog={logType} onUndo={undoLog} canUndo={lastLog?.type === 'revision'} />
            </div>
          </section>

      {/* Memorised map — all 114 surahs */}
      <section aria-labelledby="map-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="map-heading" className="text-xl font-bold text-[#111827]">{t('prog.mapHeading')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.mapHint')}</p>
        <div className="mt-4 grid grid-cols-6 gap-1.5 sm:grid-cols-12" role="list" aria-label={t('rb.dash.mapDesc')}>
          {ALL_SURAHS.map((s) => {
            const st = strengths.find((x) => x.surah === s.id);
            const pct = st?.strengthPct ?? 0;
            const bg = pct === 0 ? '#E8EAED' : pct < 25 ? '#bcd8c6' : pct < 50 ? '#7fb894' : pct < 100 ? '#15803D' : '#102E26';
            return (
              <Link
                key={s.id}
                href={`/hifz/${s.slug}`}
                role="listitem"
                title={t('prog.mapTitle').replace('{name}', s.name).replace('{pct}', String(pct)).replace('{m}', String(st?.memorised ?? 0)).replace('{total}', String(s.ayahCount))}
                aria-label={t('prog.mapAria').replace('{name}', s.name).replace('{pct}', String(pct))}
                className="flex h-9 items-center justify-center rounded-md text-xs font-bold text-white"
                style={{ background: bg, color: pct === 0 ? '#6B7280' : '#fff' }}
              >
                {s.id}
              </Link>
            );
          })}
        </div>
      </section>

      {/* Surah strength */}
      <section aria-labelledby="strength-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="strength-heading" className="text-xl font-bold text-[#111827]">{t('prog.strength')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.strengthHint')}</p>
        {strengths.length === 0 ? (
          <p className="mt-2 text-sm text-[#6B7280]">
            {t('rb.dash.noStrengthYet')}{' '}
            <Link href="/hifz/juz-amma" className="font-semibold text-[#15803D] underline">{t('rb.dash.startJuzAmma')} →</Link>
          </p>
        ) : (
          <ul className="mt-4 space-y-3">
            {strengths.map((s) => (
              <li key={s.slug}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <Link href={`/hifz/${s.slug}`} className="font-semibold text-[#111827] hover:underline">
                    {s.name} <span className="font-normal text-[#6B7280]">· {t('prog.strengthLine').replace('{m}', String(s.memorised)).replace('{l}', String(s.learning)).replace('{n}', String(s.ayahCount))}</span>
                  </Link>
                  <span className="font-bold text-[#15803D]">{s.strengthPct}%</span>
                </div>
                <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
                  <div className="h-full bg-[#15803D]" style={{ width: `${(s.memorised / s.ayahCount) * 100}%` }} />
                  <div className="h-full bg-[#7fb894]" style={{ width: `${(s.learning / s.ayahCount) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Revision due — spaced repetition queue */}
      <section id="revision" aria-labelledby="revision-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="revision-heading" className="text-xl font-bold text-[#111827]">{t('prog.revision')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.memoryFades')}</p>
        {/* Stage 5 (§9): peeks drive revision. Ayahs you needed help with
            come FIRST — needing a peek is a stronger signal than merely
            not practising for a while. One clean recitation clears an ayah
            from this list. */}
        {peeked.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-bold text-[#111827]">
              {t('rb.dash.peekedReviseFirst').replace('{n}', String(peeked.length))}
            </h3>
            <p className="mt-1 text-xs text-[#6B7280]">{t('rb.dash.revealedNote')}</p>
            <ul className="mt-2 space-y-2">
              {peeked.slice(0, 10).map((item) => {
                const surah = getSurahById(item.surah);
                return (
                  <li key={`peek-${item.surah}:${item.ayah}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FFB800]/60 bg-[#F4F5F7] px-3 py-2 text-sm">
                    <span>
                      {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(item.surah))} {item.surah}:{item.ayah} ·{' '}
                      {t('rb.dash.peekedWord')} {item.peekCount} {item.peekCount === 1 ? t('common.time') : t('common.times')}
                      {item.daysSincePeek === 0 ? t('rb.dash.todaySuffix') : t('rb.dash.daysAgo').replace('{n}', String(item.daysSincePeek)).replace('{unit}', item.daysSincePeek === 1 ? t('common.day') : t('common.days'))}
                    </span>
                    <Link
                      href={surah ? `/hifz/recite?surah=${surah.slug}&ayah=${item.ayah}&from=my-progress` : '/hifz'}
                      className="ml-auto font-semibold text-[#15803D] underline"
                    >
                      {t('prog.reviseNow')}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {due.length === 0 && peeked.length === 0 ? (
          <p className="mt-2 text-sm text-[#6B7280]">{t('prog.nothingDue')}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {due.slice(0, 10).map((item) => {
              const surah = getSurahById(item.surah);
              return (
                <li key={`${item.surah}:${item.ayah}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
                  <span>
                    {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(item.surah))} {item.surah}:{item.ayah} ·{' '}
                    {item.status === 'memorised' ? t('common.memorised') : t('common.learning')} · {t('prog.lastPractised')}{' '}
                    {item.daysSincePractised} {item.daysSincePractised === 1 ? t('prog.dayAgo') : t('prog.daysAgo')}
                  </span>
                  <Link
                    href={surah ? `/hifz/recite?surah=${surah.slug}&ayah=${item.ayah}&from=my-progress` : '/hifz'}
                    className="ml-auto font-semibold text-[#15803D] underline"
                  >
                    {t('prog.reviseNow')}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {due.length > 10 && (
          <p className="mt-2 text-sm text-[#6B7280]">{t('prog.moreDue').replace('{n}', String(due.length - 10))}</p>
        )}
      </section>

      {/* Memorised ayahs */}
      <section id="memorised-ayahs" aria-labelledby="memorised-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="memorised-heading" className="text-xl font-bold text-[#111827]">{t('prog.memorisedAyahs')}</h2>
        {memorised.length === 0 ? (
          <p className="mt-2 text-sm text-[#6B7280]">
            {t('rb.dash.nothingMemorisedYet')}{' '}
            <Link href="/hifz/juz-amma" className="font-semibold text-[#15803D] underline">{t('rb.dash.startJuzAmma')} →</Link>
          </p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2">
            {memorised.map(([key]) => {
              const [s, a] = key.split(':').map(Number);
              const surah = getSurahById(s);
              return (
                <li key={key}>
                  <Link
                    href={surah ? `/hifz/${surah.slug}/${s}-${a}` : '/hifz'}
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#E4FFF2] px-3 py-1.5 text-sm font-semibold text-[#15803D] hover:underline"
                  >
                    {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(s))} {key}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Mistake log — filters, weak-spots ranking, practice-my-mistakes */}
      <section aria-labelledby="mistakes-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="mistakes-heading" className="text-xl font-bold text-[#111827]">{t('prog.mistakesHeading')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.mistakeLogNote')}</p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('rb.dash.filterMistakes')}>
          {(['all', 'incorrect', 'missed'] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={mistakeFilter === f}
              onClick={() => setMistakeFilter(f)}
              className={`min-h-11 rounded-full px-4 py-1.5 text-sm font-semibold capitalize ${mistakeFilter === f ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] hover:border-[#15803D]'}`}
            >
              {f === 'all' ? t('prog.filterAll') : f === 'incorrect' ? t('prog.filterIncorrect') : t('prog.filterMissed')}
            </button>
          ))}
        </div>
        {mistakes.length === 0 ? (
          <p className="mt-3 text-sm text-[#6B7280]">
            {t('rb.dash.noMistakes')}
          </p>
        ) : (
          <>
            {/* Weak spots — ranked by how often each word was missed.
                Corrected mistakes are history, not weak spots: they are
                excluded here (Stage 5, §11). */}
            {(() => {
              // M1: weak spots rank per WORD — the same word-level
              // grouping as the mistakes overview, so the true
              // most-missed word tops this chart too. M2: the chart
              // respects the active filter (filtered before ranking).
              const ranked = mistakesByWord(
                mistakes.filter((m) => matchesMistakeFilter(m, mistakeFilter)),
                { uncorrectedOnly: true, limit: 10 },
              );
              const wash = (n: number) => (n >= 6 ? 'wash-most' : n >= 3 ? 'wash-often' : n >= 2 ? 'wash-some' : 'wash-few');
              const maxAttempts = ranked.length > 0 ? ranked[0].attempts : 1;
              return ranked.length > 0 ? (
                <div className="mt-4">
                  <h3 className="text-sm font-bold text-[#111827]">{t('prog.weakSpots')}</h3>
                  <p className="mt-1 text-xs text-[#6B7280]">
                    {t('rb.dash.weakSpotsHint')}
                  </p>
                  {/* BB: real interactive bar chart (not a plain list).
                      Bar length = how often the word was missed. Tapping
                      a bar opens its detail below with Practise + Mark
                      corrected. */}
                  <div className="mt-2 space-y-2" role="list" aria-label={t('prog.weakSpots')}>
                    {ranked.map((w) => {
                      const surah = getSurahById(w.surah);
                      const key = `${w.surah}:${w.ayah}:${w.word}`;
                      const isSelected =
                        selectedWeak !== null &&
                        selectedWeak.surah === w.surah &&
                        selectedWeak.ayah === w.ayah &&
                        selectedWeak.word === w.word;
                      return (
                        <button
                          key={key}
                          type="button"
                          role="listitem"
                          aria-pressed={isSelected}
                          aria-label={t('rb.dash.weakSpotBarLabel').replace('{word}', w.word).replace('{ref}', `${surah ? surah.name : t('goal.surahNamed').replace('{name}', String(w.surah))} ${w.surah}:${w.ayah}`).replace('{n}', String(w.attempts)).replace('{times}', w.attempts === 1 ? t('common.time') : t('common.times'))}
                          onClick={() =>
                            setSelectedWeak(isSelected ? null : { surah: w.surah, ayah: w.ayah, word: w.word })
                          }
                          className={`block w-full rounded-xl px-3 py-2 text-left ${isSelected ? 'bg-[#E4FFF2] ring-2 ring-[#15803D]' : 'bg-[#F4F5F7] hover:bg-[#E8EAED]'}`}
                        >
                          <span className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                            <span>
                              <span dir="rtl" lang="ar" className={`font-quran text-lg ${wash(w.attempts)}`}>{w.word}</span>
                              {' '}
                              <span className="text-[#6B7280]">
                                {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(w.surah))} {w.surah}:{w.ayah}
                                {w.ayahs > 1 ? ` · ${w.ayahs} ${t('common.ayahs')}` : ''}
                              </span>
                            </span>
                            <span className="font-bold text-[#111827]">
                              {t('prog.missed').replace('{n}', String(w.attempts)).replace('{timeWord}', w.attempts === 1 ? t('common.time') : t('common.times'))}
                            </span>
                          </span>
                          <span className="mt-1.5 block h-3 overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
                            <span
                              className="block h-full rounded-full bg-[#15803D]"
                              style={{ width: `${Math.max(4, (w.attempts / maxAttempts) * 100)}%` }}
                            />
                          </span>
                          {w.heard && (
                            <span className="mt-1 block text-xs text-[#6B7280]">
                              {t('rb.dash.heardAs').replace('{heard}', w.heard)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {selectedWeak && (() => {
                    const w = ranked.find(
                      (x) => x.surah === selectedWeak.surah && x.ayah === selectedWeak.ayah && x.word === selectedWeak.word,
                    );
                    if (!w) return null;
                    const surah = getSurahById(w.surah);
                    return (
                      <div className="mt-3 rounded-xl border border-[#15803D] bg-white p-4 text-sm">
                        <p className="font-bold text-[#111827]">
                          <span dir="rtl" lang="ar" className="font-quran text-xl">{w.word}</span>
                          {' '}· {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(w.surah))} {w.surah}:{w.ayah}
                        </p>
                        <p className="mt-1 text-[#6B7280]">
                          {t('rb.dash.missedTimes').replace('{n}', String(w.attempts)).replace('{times}', w.attempts === 1 ? t('common.time') : t('common.times'))}
                          {w.heard ? ` · ${t('rb.dash.heardAs').replace('{heard}', w.heard)}` : ''}
                          {` · ${t('prog.moreToClear').replace('{n}', String(Math.max(0, 3 - Math.min(3, w.attempts))))}`}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {surah && (
                            <Link
                              href={practiseHref(surah.slug, w.ayah, w.wordIndex, w.word, 'my-progress')}
                              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
                            >
                              {t('prog.practiseWord')}
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              markWordCorrected(w.word);
                              setSelectedWeak(null);
                            }}
                            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#15803D] px-4 py-2 text-sm font-semibold text-[#15803D] hover:bg-[#E4FFF2]"
                          >
                            {t('rb.dash.markCorrected')}
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                  <Link
                    href="/hifz/test"
                    className="inline-flex min-h-11 items-center justify-center mt-3 inline-block rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
                  >
                    {t('prog.practiseMistakes')}
                  </Link>
                </div>
              ) : null;
            })()}
            <ul className="mt-4 space-y-2">
              {mistakes
                .map((m, idx) => ({ m, idx }))
                // M2: classify by the word's type, not by `heard`.
                .filter(({ m }) => matchesMistakeFilter(m, mistakeFilter))
                // m10: most recent first by date (was reverse-insertion).
                .sort((a, b) => b.m.date.localeCompare(a.m.date) || b.idx - a.idx)
                .slice(0, 50)
                .map(({ m, idx }) => {
                  const surah = getSurahById(m.surah);
                  const when = new Date(m.date);
                  const whenLabel = Number.isNaN(when.getTime())
                    ? ''
                    : when.toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' }) +
                      ' · ' +
                      when.toLocaleTimeString(localeTag(), { hour: 'numeric', minute: '2-digit' });
                  return (
                    <li key={`${m.surah}:${m.ayah}:${m.word}:${idx}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
                      <span dir="rtl" lang="ar" className="font-quran text-lg">{m.word}</span>
                      <span>
                        {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(m.surah))} {m.surah}:{m.ayah}
                        {typeof m.wordIndex === 'number' ? ` · ${t('rb.dash.wordNum').replace('{n}', String(m.wordIndex + 1))}` : ''} ·{' '}
                        {mistakeTypeLabelT(m.type, t)} · {m.attempts}{' '}
                        {m.attempts === 1 ? t('common.time') : t('common.times')}
                        {m.source === 'self-mark' ? ` · ${t('prog.selfMarked')}` : ''}
                        {m.heard ? ` · ${t('rb.dash.heardAs').replace('{heard}', m.heard)}` : ''}
                        {whenLabel ? ` · ${whenLabel}` : ''}
                      </span>
                      {m.corrected && (
                        <span className="rounded-full bg-[#E4FFF2] px-2 py-0.5 text-xs font-bold text-[#15803D]">
                          {t('rb.dash.correctedLabel')}{m.correctedAt ? ` · ${new Date(m.correctedAt).toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' })}` : ''}
                        </span>
                      )}
                      <span className="ml-auto flex gap-2">
                        {/* BB: hear your own recitation for this mistake.
                            The session id comes from the mistake itself
                            when present, otherwise from the same-day
                            coach session whose range covers this ayah
                            (audioStatusForMistake). No match = honest
                            "No recording" state, with the reason. */}
                        {(() => {
                          const audio = audioStatusForMistake(m, coachSessions);
                          return (
                            <MistakeAudioButton
                              sessionId={audio.kind === 'ready' ? audio.sessionId : undefined}
                              audioReason={audio.kind === 'ready' ? undefined : audio.kind}
                            />
                          );
                        })()}
                        {surah && (
                          <Link href={practiseHref(surah.slug, m.ayah, m.wordIndex, m.word, 'my-progress')} className="font-semibold text-[#15803D] underline">
                            {t('common.retry')}
                          </Link>
                        )}
                        {!m.corrected && (
                          <button
                            type="button"
                            onClick={() => markOneCorrected(idx)}
                            className="font-semibold text-[#15803D] underline"
                          >{t('rb.dash.markCorrected')}</button>
                        )}
                        {confirmClearIdx === idx ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-red-700">{t('prog.confirmClearOne')}</span>
                            <button
                              type="button"
                              onClick={() => clearMistake(idx)}
                              className="font-semibold text-red-700 underline"
                            >
                              {t('prog.yesClear')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearIdx(null)}
                              className="font-semibold text-[#6B7280] underline"
                            >
                              {t('rb.dash.keepThem')}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmClearIdx(idx)}
                            className="font-semibold text-red-700 underline"
                          >
                            {t('common.clear')}
                          </button>
                        )}
                      </span>
                    </li>
                  );
                })}
            </ul>
            {/* Stage 5 (§11): delete controls. History is deleted outright.
                Audio is stored on-device when recordings are on (IndexedDB),
                so the controls are the recording switch (stops new saves)
                and Delete audio recordings in Settings → Privacy. */}
            <div className="mt-4 rounded-xl border border-[#E8EAED] p-4">
              <p className="text-sm font-bold text-[#111827]">{t('rb.dash.recordingsHistory')}</p>
              <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">{t('rb.set.recordingNote')}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSaveAudio(!(settings.saveAudio ?? true))}
                  aria-pressed={settings.saveAudio ?? true}
                  className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold ${(settings.saveAudio ?? true) ? 'border-[#15803D] bg-[#E4FFF2] text-[#15803D]' : 'border-[#E8EAED] hover:border-[#15803D]'}`}
                >
                  {(settings.saveAudio ?? true) ? t('rb.dash.recOn') : t('rb.dash.recOff')}
                </button>
                {confirmClearMistakes ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-red-700">{t('rb.dash.deleteAllMistakes').replace('{n}', String(mistakes.length))}</span>
                    <button
                      type="button"
                      onClick={clearAllMistakes}
                      className="min-h-11 rounded-full bg-red-700 px-4 py-2 text-sm font-semibold text-white"
                    >{t('rb.dash.yesDeleteAll')}</button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearMistakes(false)}
                      className="min-h-11 rounded-full border border-[#E8EAED] px-4 py-2 text-sm font-semibold"
                    >{t('rb.dash.keepThem')}</button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearMistakes(true)}
                    className="min-h-11 rounded-full border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:border-red-700"
                  >{t('rb.dash.deleteMistakeHistory')}</button>
                )}
              </div>
            </div>
          </>
        )}
      </section>

      {/* Stage 6 (§18): difficult ayahs — ranked by uncorrected mistakes,
          per ayah (the weak-spots list above is per word). */}
      <section aria-labelledby="difficult-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="difficult-heading" className="text-xl font-bold text-[#111827]">{t('rb.dash.difficult')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.difficultHint')}</p>
        {difficult.length === 0 ? (
          <p className="mt-2 text-sm text-[#6B7280]">{t('rb.dash.noDifficult')}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {difficult.map((d) => {
              const surah = getSurahById(d.surah);
              return (
                <li key={`${d.surah}:${d.ayah}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
                  <span>
                    {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(d.surah))} {d.surah}:{d.ayah} ·{' '}
                    {t('rb.dash.difficultRow').replace('{a}', String(d.attempts)).replace('{times}', d.attempts === 1 ? t('common.time') : t('common.times')).replace('{b}', String(d.words)).replace('{words}', d.words === 1 ? t('ins.wordOne') : t('ins.wordMany')).replace('{date}', new Date(d.lastMistake).toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' }))}
                  </span>
                  {surah && (
                    <Link href={`/hifz/recite?surah=${surah.slug}&ayah=${d.ayah}&from=my-progress`} className="ml-auto font-semibold text-[#15803D] underline">
                      {t('prog.reviseNow')}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Stage 6 (§18/§19): test performance + review previous tests. */}
      <section aria-labelledby="tests-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="tests-heading" className="text-xl font-bold text-[#111827]">{t('rb.dash.testPerf')}</h2>
        {testSessions.length === 0 ? (
          <p className="mt-2 text-sm text-[#6B7280]">
            {t('rb.dash.noTestsYet')}{' '}
            <Link href="/hifz/test" className="font-semibold text-[#15803D] underline">{t('rb.dash.takeFirstTest')} →</Link>
          </p>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-[#F4F5F7] p-3">
                <p className="text-2xl font-bold text-[#111827]">{testSessions.length}</p>
                <p className="text-xs text-[#6B7280]">{t('rb.dash.testsTaken')}</p>
              </div>
              <div className="rounded-xl bg-[#F4F5F7] p-3">
                <p className="text-2xl font-bold text-[#111827]">{bestTestPct}%</p>
                <p className="text-xs text-[#6B7280]">{t('rb.dash.bestScore')}</p>
              </div>
              <div className="rounded-xl bg-[#F4F5F7] p-3">
                <p className="text-2xl font-bold text-[#111827]">{avgTestPct}%</p>
                <p className="text-xs text-[#6B7280]">{t('rb.dash.avgLast').replace('{n}', String(recentTestPcts.length))}</p>
              </div>
            </div>
            <ul className="mt-3 space-y-2">
              {testSessions.slice(0, 5).map((s, i) => (
                <li key={`${s.at}-${i}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
                  <span className="font-bold text-[#111827]">
                    {s.score}/{s.total} · {s.total > 0 ? Math.round((s.score / s.total) * 100) : 0}%
                  </span>
                  <span className="text-[#6B7280]">{testSessionTypeLabel(s.type, t)} · {testSessionScopeLabel(s.scope, t)}</span>
                  <span className="text-[#6B7280]">{s.mistakes === 1 ? t('rb.dash.oneMistake') : t('rb.dash.nMistakes').replace('{n}', String(s.mistakes))}</span>
                  <span className="ml-auto text-xs text-[#6B7280]">
                    {new Date(s.at).toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' })}
                  </span>
                </li>
              ))}
            </ul>
            {testSessions[0] && testSessions[0].missed.length > 0 && (
              <div className="mt-3">
                <h3 className="text-sm font-bold text-[#111827]">{t('rb.dash.missedLatest')}</h3>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {testSessions[0].missed.slice(0, 8).map((m) => {
                    const surah = getSurahById(m.surah);
                    return (
                      <li key={`${m.surah}:${m.ayah}`}>
                        <Link
                          href={surah ? `/hifz/recite?surah=${surah.slug}&ayah=${m.ayah}&from=my-progress` : '/hifz'}
                          className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#E4FFF2] px-3 py-1.5 text-sm font-semibold text-[#15803D] hover:underline"
                        >
                          {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(m.surah))} {m.surah}:{m.ayah}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </>
        )}
        {unfinishedTest && (
          <p className="mt-3 rounded-xl border border-[#FFB800] bg-[#F4F5F7] px-3 py-2 text-sm">
            <strong>{t('rb.dash.unfinishedTest')}</strong> {t('rb.dash.unfinishedDetail').replace('{a}', String(unfinishedTest.results.length)).replace('{b}', String(unfinishedTest.questions.length))}{' '}
            <Link href="/hifz/test" className="font-semibold text-[#15803D] underline">{t('rb.dash.resumeIt')} →</Link>
          </p>
        )}
        <Link href="/hifz/test" className="mt-3 inline-block font-semibold text-[#15803D] underline">{t('rb.dash.openTestMode')} →</Link>
      </section>

        </div>
      )}

      {tab === 'activity' && (
        <div className="space-y-6" role="tabpanel" aria-label={t('rb.dash.tabActivity')}>
          <StreakCard
            streak={streak}
            longestStreak={longestStreak}
            activity={activity}
            addHref="#add-session-heading"
            bellHref="/hifz/settings?section=reminders"
          />

          {/* Session History — compact card with the real count; tap the
              chevron to see the full list. */}
          <section aria-labelledby="history-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
            <button
              type="button"
              aria-expanded={showHistory}
              onClick={() => setShowHistory((v) => !v)}
              className="flex w-full items-center justify-between text-left"
            >
              <span>
                <span className="block text-base text-[#111827]">{t('rb.dash.sessionHistory')}</span>
                <span className="mt-0.5 block text-xl font-bold text-[#15803D]">{historyRows.length}</span>
              </span>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${showHistory ? 'rotate-90' : ''}`}>
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
            {showHistory && (
              <div className="mt-3">
                <h2 id="history-heading" className="sr-only">{t('rb.dash.sessionHistory')}</h2>
                <p className="text-sm text-[#6B7280]">{t('rb.dash.sessionsNote')}</p>
                {historyRows.length === 0 ? (
                  <p className="mt-2 text-sm text-[#6B7280]">{t('rb.dash.noSessions')}</p>
                ) : (
                  <>
                    <ul className="mt-3 space-y-1 text-sm">
                      {historyRows.slice(0, historyLimit).map((r, i) => (
                        <li key={`${r.at}-${i}`} className="flex flex-wrap gap-2 rounded-lg bg-[#F4F5F7] px-3 py-2">
                          <span className="font-semibold">{r.at}</span>
                          <span>{r.label}</span>
                          {r.badge && (
                            <span className="rounded-full bg-[#E4FFF2] px-2 py-0.5 text-xs font-bold text-[#15803D]">{r.badge}</span>
                          )}
                          <span className="text-[#6B7280]">{r.detail}</span>
                          {r.isCoach && (
                            <HistoryAudioShare audioId={r.audioId} />
                          )}
                          {r.href && (
                            <Link href={r.href} className="ml-auto font-semibold text-[#15803D] underline">
                              {t('bm.open')}
                            </Link>
                          )}
                        </li>
                      ))}
                    </ul>
                    {/* BB: the stored history is uncapped; the list shows
                        15 at a time. */}
                    {historyRows.length > historyLimit ? (
                      <button
                        type="button"
                        onClick={() => setHistoryLimit((n) => n + 15)}
                        className="mt-3 min-h-11 rounded-full border border-[#15803D] px-4 py-2 text-sm font-semibold text-[#15803D] hover:bg-[#E4FFF2]"
                      >
                        {t('rb.dash.showMoreN').replace('{n}', String(historyRows.length - historyLimit))}
                      </button>
                    ) : historyRows.length > 15 ? (
                      <button
                        type="button"
                        onClick={() => setHistoryLimit(15)}
                        className="mt-3 min-h-11 rounded-full border border-[#E8EAED] px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
                      >
                        {t('rb.dash.showLess')}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            )}
          </section>

          {/* Mistakes overview — live counts, links to /hifz/mistakes. */}
          <MistakesOverviewCard mistakes={mistakes} />

          {/* Achievements — badges. Nothing earned yet shows the
              honest empty line, like the reference. */}
          <section aria-labelledby="achievements-heading">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="achievements-heading" className="text-xl font-bold text-[#111827]">{t('rb.dash.achievements')}</h2>
              <button
                type="button"
                onClick={() => setShowBadges((v) => !v)}
                className="text-sm font-medium text-[#6B7280] hover:text-[#111827]"
              >{t('rb.dash.seeAll')}</button>
            </div>
            {showBadges ? (
              <div className="mt-3"><BadgesGrid snapshot={badgeSnapshot} /></div>
            ) : earnedCount === 0 ? (
              <p className="mt-2 text-sm text-[#6B7280]">{t('rb.dash.noBadgesYet')}</p>
            ) : (
              <p className="mt-2 text-sm text-[#6B7280]">
                {t('rb.dash.badgesEarnedNote').replace('{n}', String(earnedCount)).replace('{seeAll}', t('rb.dash.seeAll'))}
              </p>
            )}
          </section>

          {/* Activity Tracker: the real 12-week heatmap
              plus this week's challenge progress. */}
          <section aria-labelledby="tracker-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
            <h2 id="tracker-heading" className="text-xl font-bold text-[#111827]">{t('rb.dash.activityTracker')}</h2>
            <p className="mt-1 text-sm text-[#6B7280]">
              {t('rb.dash.weeklyProgress').replaceAll('{total}', String(WEEK_CHALLENGE_DAYS)).replace('{done}', String(weekDays))}
              {weekDays >= WEEK_CHALLENGE_DAYS ? ' ' + t('rb.dash.challengeDone') : ' ' + t('rb.dash.dayCounts')}
            </p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#E8EAED]" role="progressbar" aria-valuenow={weekDays} aria-valuemin={0} aria-valuemax={WEEK_CHALLENGE_DAYS} aria-label={t('rb.dash.weeklyChallenge')}>
              <div className="h-full rounded-full bg-[#FFB800]" style={{ width: `${Math.min(100, (weekDays / WEEK_CHALLENGE_DAYS) * 100)}%` }} />
            </div>
            <h3 className="mt-6 text-sm font-bold text-[#111827]">{t('prog.activityHeading')}</h3>
            <p className="mt-1 text-xs text-[#6B7280]">
              {t('rb.dash.heatmapNote')}
            </p>
            <div className="mt-3 flex gap-[3px] overflow-x-auto pb-1" role="img" aria-label={t('prog.heatmapLabel').replace('{n}', String(Object.keys(activity).length))}>
              {heatmapWeeks.map((week, wi) => (
                <div key={wi} className="flex shrink-0 flex-col gap-[3px]">
                  {week.map((day) => (
                    <span
                      key={day.date}
                      title={day.count < 0 ? day.date : t('prog.practisedOnDay').replace('{date}', day.date).replace('{n}', String(day.count)).replace('{ayahWord}', day.count === 1 ? t('common.ayah') : t('common.ayahs'))}
                      className={`h-3 w-3 rounded-[3px] ${heatColor(day.count)}`}
                    />
                  ))}
                </div>
              ))}
            </div>
          </section>

          {/* Pages — ayahs practised per day over the selected range.
              Honest note: this device tracks ayahs practised, not Mushaf
              pages, so the bars count ayahs per day. */}
          <section aria-labelledby="pages-heading">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="pages-heading" className="text-xl font-bold text-[#111827]">{t('rb.dash.pagesChart')}</h2>
              <label className="sr-only" htmlFor="pages-range">{t('rb.dash.pagesChart')}</label>
              <select
                id="pages-range"
                value={pagesRange}
                onChange={(e) => setPagesRange(e.target.value as '3' | '7' | '14')}
                className="min-h-11 rounded-lg border border-[#E8EAED] bg-white px-2 py-1.5 text-sm font-semibold text-[#111827]"
              >
                <option value="3">{t('rb.dash.last3Days')}</option>
                <option value="7">{t('rb.dash.last7Days')}</option>
                <option value="14">{t('rb.dash.last14Days')}</option>
              </select>
            </div>
            {(() => {
              const n = Number(pagesRange);
              const now = new Date();
              const buckets: { label: string; value: number }[] = [];
              for (let i = n - 1; i >= 0; i--) {
                const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
                const key = localDateString(d);
                buckets.push({
                  label: d.toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' }),
                  value: activity[key] ?? 0,
                });
              }
              const max = Math.max(1, ...buckets.map((b) => b.value));
              return (
                <div className="mt-3 rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
                  <div className="flex h-28 items-end gap-1" role="img" aria-label={`${t('rb.dash.ayahsPerDay')} — ${t('rb.dash.pagesChart')}`}>
                    {buckets.map((b, i) => (
                      <div key={i} className="flex flex-1 flex-col items-center gap-1">
                        <div
                          className="w-full rounded-t bg-[#57D798]"
                          style={{ height: `${Math.max(b.value > 0 ? 8 : 2, (b.value / max) * 100)}%` }}
                          title={`${b.label}: ${b.value} ${b.value === 1 ? t('common.ayah') : t('common.ayahs')}`}
                        />
                        <span className="text-[10px] text-[#6B7280]">{b.label}</span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-[#6B7280]">{t('rb.dash.ayahsPerDay')}</p>
                </div>
              );
            })()}
          </section>

      {/* Engagement chart — time / ayahs by day, week, month */}
      <section aria-labelledby="engagement-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="engagement-heading" className="text-xl font-bold text-[#111827]">{t('prog.engagement')}</h2>
          <div className="flex gap-1" role="group" aria-label={t('rb.dash.chartRange')}>
            {(['day', 'week', 'month'] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={chartRange === r}
                onClick={() => setChartRange(r)}
                className={`min-h-11 rounded-full px-3 py-1 text-xs font-bold capitalize ${chartRange === r ? 'bg-[#E8EAED] text-[#111827]' : 'border border-[#E8EAED] text-[#6B7280]'}`}
              >
                {r === 'day' ? t('prog.day') : r === 'week' ? t('prog.week') : t('prog.month')}
              </button>
            ))}
          </div>
        </div>
        {(() => {
          const now = new Date();
          const buckets: { label: string; value: number }[] = [];
          if (chartRange === 'day') {
            for (let i = 13; i >= 0; i--) {
              const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
              const key = localDateString(d);
              buckets.push({ label: d.toLocaleDateString(localeTag(), { weekday: 'short' }), value: activity[key] ?? 0 });
            }
          } else if (chartRange === 'week') {
            for (let i = 7; i >= 0; i--) {
              const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 7);
              const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
              let v = 0;
              for (const [day, c] of Object.entries(activity)) {
                if (day >= localDateString(start) && day <= localDateString(end)) v += c;
              }
              buckets.push({ label: `W-${i}`, value: v });
            }
          } else {
            for (let i = 5; i >= 0; i--) {
              const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
              const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
              let v = 0;
              for (const [day, c] of Object.entries(activity)) {
                if (day.startsWith(key)) v += c;
              }
              buckets.push({ label: d.toLocaleDateString(localeTag(), { month: 'short' }), value: v });
            }
          }
          const max = Math.max(1, ...buckets.map((b) => b.value));
          return (
            <div>
              <div className="mt-4 flex h-28 items-end gap-1" role="img" aria-label={`${t('prog.ayahsPractised')} — ${chartRange === 'day' ? t('prog.perDay') : chartRange === 'week' ? t('prog.perWeek') : t('prog.perMonth')}`}>
                {buckets.map((b, i) => (
                  <div key={i} className="flex flex-1 flex-col items-center gap-1">
                    <div
                      className="w-full rounded-t bg-[#57D798]"
                      style={{ height: `${Math.max(b.value > 0 ? 8 : 2, (b.value / max) * 100)}%` }}
                      title={`${b.label}: ${b.value} ${b.value === 1 ? t('common.ayah') : t('common.ayahs')}`}
                    />
                    <span className="text-[10px] text-[#6B7280]">{b.label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-[#6B7280]">
                {t('prog.ayahsPractised')} — {chartRange === 'day' ? t('prog.perDay') : chartRange === 'week' ? t('prog.perWeek') : t('prog.perMonth')}.
                {t('rb.dash.builtFromRecords')}
              </p>
            </div>
          );
        })()}
      </section>

      {/* BB — Real analytics. Every number below comes from stored
          records only (test scores, coach sessions, mistake log).
          Accuracy is real per-session accuracy — there is no synthetic
          "90% floor" figure anywhere here. A metric with no data yet
          says so instead of showing an invented number. */}
      <section aria-labelledby="real-analytics-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="real-analytics-heading" className="text-xl font-bold text-[#111827]">{t('rb.dash.realAnalytics')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">
          {t('rb.dash.realAnalyticsSub')}
        </p>

        {/* Week over week */}
        <h3 className="mt-5 text-sm font-bold text-[#111827]">{t('rb.dash.weekOverWeek')}</h3>
        <div className="mt-2 grid grid-cols-2 gap-3 text-center">
          {([
            { label: t('rb.dash.thisWeekLabel'), stats: wow.current },
            { label: t('rb.dash.lastWeekLabel'), stats: wow.previous },
          ] as const).map(({ label, stats }) => (
            <div key={label} className="rounded-xl bg-[#F4F5F7] p-3">
              <p className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{label}</p>
              <p className="mt-1 text-2xl font-bold text-[#111827]">{stats.ayahs}</p>
              <p className="text-xs text-[#6B7280]">{t('common.ayahs')} · {stats.days} {stats.days === 1 ? t('common.day') : t('common.days')}</p>
              <p className="mt-1 text-xs text-[#6B7280]">
                {stats.mistakes === 1 ? t('rb.dash.mistakeAttemptsOne').replace('{n}', String(stats.mistakes)) : t('rb.dash.mistakeAttemptsMany').replace('{n}', String(stats.mistakes))}
                {stats.testAvgPct !== null
                  ? t('rb.dash.testAccuracyPart').replace('{pct}', String(stats.testAvgPct)).replace('{tests}', stats.tests === 1 ? t('rb.dash.oneTest') : t('rb.dash.nTests').replace('{n}', String(stats.tests)))
                  : stats.tests === 0 ? t('rb.dash.noTestsPart') : ''}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-[#6B7280]">
          {wow.current.ayahs - wow.previous.ayahs >= 0 ? '+' : ''}
          {t('rb.dash.wowAyahsDelta').replace('{n}', String(wow.current.ayahs - wow.previous.ayahs))} ·{' '}
          {wow.current.days - wow.previous.days >= 0 ? '+' : ''}
          {t('rb.dash.wowDaysDelta').replace('{n}', String(wow.current.days - wow.previous.days))} ·{' '}
          {wow.current.testAvgPct !== null && wow.previous.testAvgPct !== null
            ? `${wow.current.testAvgPct - wow.previous.testAvgPct >= 0 ? '+' : ''}${t('rb.dash.wowPtsDelta').replace('{n}', String(wow.current.testAvgPct - wow.previous.testAvgPct))}`
            : t('rb.dash.wowNoCompare')}
        </p>

        {/* Real accuracy trend — per-day, scored sessions only */}
        <h3 className="mt-6 text-sm font-bold text-[#111827]">{t('rb.dash.accuracyTrend14')}</h3>
        {accTrend.every((p) => p.pct === null) ? (
          <p className="mt-2 text-sm text-[#6B7280]">
            {t('rb.dash.noAccuracyYet')}
          </p>
        ) : (
          <>
            <div className="mt-3 flex h-28 items-end gap-1" role="img" aria-label={t('rb.dash.accuracyTrendLabel')}>
              {accTrend.map((p) => (
                <div key={p.date} className="flex flex-1 flex-col items-center gap-1">
                  <div
                    className={`w-full rounded-t ${p.pct === null ? 'bg-[#E8EAED]' : 'bg-[#15803D]'}`}
                    style={{ height: `${p.pct === null ? 2 : Math.max(8, p.pct)}%` }}
                    title={p.pct === null ? t('rb.dash.noSessionDay').replace('{date}', p.date) : t('rb.dash.dayAccuracyTitle').replace('{date}', p.date).replace('{pct}', String(p.pct)).replace('{correct}', String(p.correct)).replace('{total}', String(p.total))}
                  />
                  <span className="text-[10px] text-[#6B7280]">
                    {new Date(`${p.date}T00:00:00`).toLocaleDateString(localeTag(), { day: 'numeric' })}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-[#6B7280]">
              {t('rb.dash.accuracyCaption')}
            </p>
          </>
        )}

        {/* Per-ayah trend — weekly mistake counts for the hardest ayahs */}
        <h3 className="mt-6 text-sm font-bold text-[#111827]">{t('rb.dash.perAyahTrend')}</h3>
        {difficult.length === 0 ? (
          <p className="mt-2 text-sm text-[#6B7280]">
            {t('rb.dash.noPerAyahTrend')}
          </p>
        ) : (
          <div className="mt-2 space-y-4">
            {difficult.slice(0, 3).map((d) => {
              const trend = ayahMistakeTrend(mistakes, d.surah, d.ayah, 6);
              const max = Math.max(1, ...trend.map((x) => x.mistakes));
              const surah = getSurahById(d.surah);
              return (
                <div key={`${d.surah}:${d.ayah}`}>
                  <p className="text-sm font-semibold text-[#111827]">
                    {surah ? surah.name : t('goal.surahNamed').replace('{name}', String(d.surah))} {d.surah}:{d.ayah} — {t('rb.dash.mistakesPerWeekBetter')}
                  </p>
                  <div className="mt-2 flex h-16 items-end gap-1" role="img" aria-label={t('rb.dash.weeklyMistakesLabel').replace('{ref}', `${d.surah}:${d.ayah}`)}>
                    {trend.map((x) => (
                      <div key={x.weekStart} className="flex flex-1 flex-col items-center gap-1">
                        <div
                          className="w-full rounded-t bg-[#FF8A00]"
                          style={{ height: `${x.mistakes === 0 ? 2 : Math.max(10, (x.mistakes / max) * 100)}%` }}
                          title={t('rb.dash.barCountTitle').replace('{label}', x.label).replace('{n}', String(x.mistakes)).replace('{word}', x.mistakes === 1 ? t('test.mistake') : t('test.mistakes'))}
                        />
                        <span className="text-[10px] text-[#6B7280]">{x.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Mistake frequency by type over time — stacked weekly bars */}
        <h3 className="mt-6 text-sm font-bold text-[#111827]">{t('rb.dash.mistakesByType6w')}</h3>
        {mistakeTypeWeeks.every((w) => w.total === 0) ? (
          <p className="mt-2 text-sm text-[#6B7280]">{t('rb.dash.noMistakes6w')}</p>
        ) : (
          <>
            <div className="mt-3 flex h-28 items-end gap-2" role="img" aria-label={t('rb.dash.mistakeAttemptsByWeek')}>
              {mistakeTypeWeeks.map((w) => {
                const max = Math.max(1, ...mistakeTypeWeeks.map((x) => x.total));
                return (
                  <div key={w.weekStart} className="flex flex-1 flex-col items-center gap-1">
                    <div
                      className="flex w-full flex-col-reverse overflow-hidden rounded-t"
                      style={{ height: `${w.total === 0 ? 2 : Math.max(8, (w.total / max) * 100)}%` }}
                      title={t('rb.dash.barCountTitle').replace('{label}', w.label).replace('{n}', String(w.total)).replace('{word}', w.total === 1 ? t('test.mistake') : t('test.mistakes'))}
                    >
                      {(Object.keys(MISTAKE_TYPE_COLORS) as (keyof typeof MISTAKE_TYPE_COLORS)[]).map((type) => {
                        const n = w.counts[type] ?? 0;
                        if (n === 0) return null;
                        return (
                          <div
                            key={type}
                            style={{ height: `${(n / w.total) * 100}%`, background: MISTAKE_TYPE_COLORS[type], minHeight: 2 }}
                            title={`${mistakeTypeLabelT(type, t)}: ${n}`}
                          />
                        );
                      })}
                    </div>
                    <span className="text-[10px] text-[#6B7280]">{w.label}</span>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#6B7280]">
              {(Object.keys(MISTAKE_TYPE_COLORS) as (keyof typeof MISTAKE_TYPE_COLORS)[]).map((type) => (
                <span key={type} className="flex items-center gap-1">
                  <span aria-hidden="true" className="h-3 w-3 rounded-sm" style={{ background: MISTAKE_TYPE_COLORS[type] }} />
                  {mistakeTypeLabelT(type, t)}
                </span>
              ))}
            </p>
          </>
        )}
      </section>

      {/* Add Session — off-platform session / streak restore (screenshot 7) */}
      <section aria-labelledby="add-session-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="add-session-heading" className="text-xl font-bold text-[#111827]">{t('prog.addSession')}</h2>
          <span className="rounded-full bg-[#57D798] px-3 py-1 text-xs font-bold text-[#102E26]">{t('rb.dash.addSession')}</span>
        </div>
        <p className="mt-1 text-sm text-[#6B7280]">
          {t('rb.dash.addSessionNote')}
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-[#6B7280]">
            {t('prog.date')}
            <input
              type="date"
              value={addDate}
              max={today}
              onChange={(e) => setAddDate(e.target.value)}
              className="mt-1 block min-h-11 rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#6B7280]">
            {t('prog.type')}
            <select
              value={addType}
              onChange={(e) => setAddType(e.target.value as GoalType)}
              className="mt-1 block min-h-11 rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-2 py-1.5 text-sm"
            >
              {(['memorisation', 'revision', 'reading'] as GoalType[]).map((ty) => (
                <option key={ty} value={ty}>{goalTypeLabel(ty, t)}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[#6B7280]">
            {t('prog.surah')}
            <select
              value={addSurah}
              onChange={(e) => {
                const s = getSurahById(Number(e.target.value)) ?? ALL_SURAHS[0];
                setAddSurah(s.id);
                setAddFromAyah(1);
                setAddToAyah(Math.min(5, s.ayahCount));
              }}
              className="mt-1 block min-h-11 max-w-44 rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-2 py-1.5 text-sm"
            >
              {ALL_SURAHS.map((s) => (
                <option key={s.id} value={s.id}>{s.id} · {s.name}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[#6B7280]">
            {t('prog.fromAyah')}
            <input
              type="number"
              min={1}
              max={(getSurahById(addSurah) ?? ALL_SURAHS[0]).ayahCount}
              value={addFromAyah}
              onChange={(e) => {
                const s = getSurahById(addSurah) ?? ALL_SURAHS[0];
                const from = Math.min(Math.max(1, Number(e.target.value) || 1), s.ayahCount);
                setAddFromAyah(from);
                if (addToAyah < from) setAddToAyah(from);
              }}
              className="mt-1 block w-20 min-h-11 rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#6B7280]">
            {t('prog.toAyah')}
            <input
              type="number"
              min={1}
              max={(getSurahById(addSurah) ?? ALL_SURAHS[0]).ayahCount}
              value={addToAyah}
              onChange={(e) => {
                const s = getSurahById(addSurah) ?? ALL_SURAHS[0];
                setAddToAyah(Math.min(Math.max(addFromAyah, Number(e.target.value) || addFromAyah), s.ayahCount));
              }}
              className="mt-1 block w-20 min-h-11 rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-2 py-1.5 text-sm"
            />
          </label>
          <span className="pb-2 text-sm text-[#6B7280]">
            {(() => {
              const n = Math.max(1, addToAyah - addFromAyah + 1);
              return t('prog.ayahsCovered').replace('{n}', String(n)).replace('{ayahWord}', n === 1 ? t('common.ayah') : t('common.ayahs'));
            })()}
          </span>
          <label className="text-xs font-semibold text-[#6B7280]">
            {t('prog.minutesLabel')}
            <input
              type="number"
              min={1}
              max={600}
              value={addMinutes}
              onChange={(e) => setAddMinutes(Number(e.target.value) || 1)}
              className="mt-1 block w-20 min-h-11 rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-2 py-1.5 text-sm"
            />
          </label>
          <button
            type="button"
            onClick={doAddSession}
            className="min-h-11 rounded-full bg-[#57D798] px-5 py-2 text-sm font-bold text-[#102E26] hover:brightness-105"
          >
            {t('prog.addSessionBtn')}
          </button>
        </div>
        {addMsg && (
          <p role="status" className="mt-3 text-sm font-semibold text-[#15803D]">{addMsg}</p>
        )}
        {sessions.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {sessions.slice(0, 5).map((sess, i) => {
              const sSurah = typeof sess.surah === 'number' ? getSurahById(sess.surah) : undefined;
              const sRange =
                sSurah && typeof sess.fromAyah === 'number' && typeof sess.toAyah === 'number'
                  ? `${sSurah.name} ${sess.fromAyah}–${sess.toAyah} · `
                  : '';
              return (
                <li key={i} className="flex flex-wrap gap-2 rounded-lg bg-[#F4F5F7] px-3 py-2">
                  <span className="font-semibold">{sess.date}</span>
                  <span>{goalTypeLabel(sess.type as GoalType, t)}</span>
                  <span className="rounded-full bg-[#E4FFF2] px-2 py-0.5 text-xs font-bold text-[#15803D]">{t('rb.dash.manualBadge')}</span>
                  <span className="text-[#6B7280]">{sRange}{sess.ayahs} {sess.ayahs === 1 ? t('common.ayah') : t('common.ayahs')} · {t('test.minShort').replace('{n}', String(sess.minutes))}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>




      {/* Offline coach (§15.10) */}
      <section aria-labelledby="offline-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="offline-heading" className="text-xl font-bold text-[#111827]">{t('prog.offline')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">
          {isApp
            ? t('rb.dash.offlineAppNote')
            : swReady === true
              ? t('rb.dash.offlineOn')
              : swReady === false
                ? t('rb.dash.offlineOff')
                : t('rb.dash.checkingOffline')}
        </p>
        {!isApp && (
          <>
            <p className="mt-2 text-sm text-[#6B7280]">{t('rb.dash.savingNote')}</p>
            <button
              type="button"
              onClick={saveForOffline}
              disabled={offlineSaving}
              className="mt-4 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
            >
              {offlineSaving ? t('prog.saving') : t('prog.saveOffline')}
            </button>
          </>
        )}
        {offlineSaving && offlineProgress && offlineProgress.total > 0 && (
          <div className="mt-3" role="status">
            <div className="h-2 overflow-hidden rounded-full bg-[#E8EAED]" role="progressbar" aria-valuenow={offlineProgress.done} aria-valuemin={0} aria-valuemax={offlineProgress.total} aria-label={t('prog.saveOffline')}>
              <div className="h-full rounded-full bg-[#15803D] transition-all" style={{ width: `${Math.round((offlineProgress.done / offlineProgress.total) * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-sm font-semibold text-[#15803D]">
              {t('rb.dash.savingProgress').replace('{a}', String(offlineProgress.done)).replace('{b}', String(offlineProgress.total))}
            </p>
          </div>
        )}
        {offlineMsg && (
          <p role="status" className="mt-3 text-sm font-semibold text-[#15803D]">{offlineMsg}</p>
        )}
      </section>

      {/* Export / import */}
      <section aria-labelledby="export-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="export-heading" className="text-xl font-bold text-[#111827]">{t('prog.exportHeading')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.progressLives')}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={doExport}
            className="min-h-11 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D]"
          >
            {t('prog.download')}
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="min-h-11 rounded-full border border-[#102E26] px-5 py-2.5 text-sm font-semibold text-[#111827] hover:bg-[#E4FFF2]"
          >
            {t('prog.importBtn')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            aria-label={t('rb.dash.chooseExport')}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) doImport(f);
              e.target.value = '';
            }}
          />
        </div>
        {pendingVaultText && (
          <div className="mt-3 grid gap-2">
            <p className="text-sm font-semibold text-[#B91C1C]">{t('backup.passwordWarning')}</p>
            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                autoComplete="current-password"
                value={vaultPw}
                onChange={(e) => setVaultPw(e.target.value)}
                placeholder={t('studio.vaultPassword')}
                aria-label={t('studio.vaultPassword')}
                className="min-h-11 rounded-full border border-[#102E26] px-4 py-2.5 text-sm text-[#111827]"
              />
              <button
                type="button"
                onClick={() => void doVaultUnlock()}
                className="min-h-11 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D]"
              >
                {t('prog.importBtn')}
              </button>
              <button
                type="button"
                onClick={() => { setPendingVaultText(null); setVaultPw(''); setImportMsg(null); }}
                className="min-h-11 rounded-full border border-[#102E26] px-5 py-2.5 text-sm font-semibold text-[#111827] hover:bg-[#E4FFF2]"
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        )}
        {importMsg && (
          <p role="status" className="mt-3 text-sm font-semibold text-[#15803D]">{importMsg}</p>
        )}
        {exportMsg && (
          <p role="status" className="mt-3 text-sm font-semibold text-[#15803D]">{exportMsg}</p>
        )}
      </section>

        </div>
      )}

      {tab === 'community' && (
        <div className="space-y-6" role="tabpanel" aria-label={t('rb.dash.tabCommunity')}>
          {/* My Groups — heading outside the card, like the reference.
              Fix 4: exactly ONE "My Groups" heading — the visible h2
              carries the section's id (the sr-only duplicate h3 is gone). */}
          <h2 id="my-groups-heading" className="text-xl font-bold text-[#111827]">{t('rb.dash.myGroups')}</h2>
          <section aria-labelledby="my-groups-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 text-center shadow-sm sm:p-6">
            <span className="mx-auto flex h-12 w-12 items-center justify-center text-[#9CA3AF]" aria-hidden="true">
              <ToolIcon name="share" className="h-8 w-8" />
            </span>
            <p dir="rtl" lang="ar" className="font-quran mt-3 text-xl leading-relaxed text-[#111827]">
              وَفِي ذَٰلِكَ فَلْيَتَنَافَسِ الْمُتَنَافِسُونَ
            </p>
            <p className="mt-1 text-sm text-[#111827]">
              &ldquo;And in that let the competitors compete.&rdquo; — Quran 83:26
            </p>
            <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">{t('rb.dash.practiseTogether')}</p>
            {groups.length > 0 ? (
              <ul className="mt-3 space-y-1 text-left text-sm">
                {groups.map((g) => (
                  <li key={g.id} className="flex flex-wrap gap-2 rounded-lg bg-[#F4F5F7] px-3 py-2">
                    <span className="font-semibold">{g.name}</span>
                    <span className="text-[#6B7280]">{g.code} · {g.members.length} {g.members.length === 1 ? t('chal.member') : t('chal.members')}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-[#6B7280]">{t('rb.dash.noGroups')}</p>
            )}
            <div className="mt-4 flex flex-col items-center gap-2">
              <a href="#community-join" className="inline-flex min-h-11 items-center justify-center rounded-full border-2 border-black bg-white px-6 py-2 text-sm font-bold text-black hover:bg-[#F4F5F7]">{t('rb.dash.joinGroup')}</a>
              <a href="#community-create" className="inline-flex min-h-11 items-center justify-center rounded-full border-2 border-black bg-white px-6 py-2 text-sm font-bold text-black hover:bg-[#F4F5F7]">{t('rb.dash.createGroup')}</a>
              <Link href="/hifz/challenges" className="mt-1 inline-flex min-h-11 items-center justify-center text-sm font-semibold text-[#15803D] underline">{t('rb.dash.openChallenges')} →</Link>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[#6B7280]">
              {t('rb.dash.groupsNoteShort')}
            </p>
          </section>

          <ChallengesClient />
        </div>
      )}
    </div>
  );
}
