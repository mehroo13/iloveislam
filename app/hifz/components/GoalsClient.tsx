// app/hifz/components/GoalsClient.tsx — Smart goals (spec §22) + Stage 6 (§17).
// Intention model: Goal Name + Action (Review / Memorize / Recite) + Range
// + Portion + Schedule; flexible ("all") vs portion-based; multiple ranges;
// reverse-order; recurring goals; auto daily plan; session bars. Stored on
// this device only. No limits on how many goals you set.
//
// Stage 6 (§17): goal progress is REAL, computed from the stored ayah
// records — "X of Y ayahs in this range memorised" plus the last 7 days
// of practice in that range. A goal with no practice yet says so; it never
// shows red "missed" bars for days before the goal existed. One-tap
// templates cover the six goal kinds in the brief. Reminders are OPT-IN
// per goal and IN-APP ONLY: when a reminded goal is due and the user
// opens this page without having practised today, a banner shows. The app
// sends no push notifications and never claims to.
'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ALL_SURAHS } from '../surahs';
import { getJuz } from '../juz';
import { loadProgress, ayahsPractisedOn, localDateString, localDayOfIso, type HifzProgress } from '../progress';
import { useT } from '../lib/i18n';
// The goal store lives in lib/goals.ts (Phase 4) so the reader
// dashboard writes the same shape to the same key.
import { loadGoals, saveGoals, newGoalId, GOALS_KEY, type Goal, type GoalAction } from '../lib/goals';
import { EmptyState, setPageBackHandler } from './HifzShared';

/**
 * The ayahs a goal's range covers, as "surah:ayah" keys — from the real
 * surah and juz tables, never invented boundaries. Null when the range
 * cannot be measured (an old free-text range): the card says so honestly.
 */
function rangeAyahKeys(range: string): string[] | null {
  // Defensive: old saves carry a parenthetical suffix, e.g.
  // "Juz 30 (Amma)" — strip it before matching.
  const clean = range.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (clean.startsWith('Surah ')) {
    const s = ALL_SURAHS.find((x) => x.name === clean.slice(6));
    if (!s) return null;
    const out: string[] = [];
    for (let a = 1; a <= s.ayahCount; a++) out.push(`${s.id}:${a}`);
    return out;
  }
  const juzMatch = /^Juz (\d+)$/.exec(clean);
  if (juzMatch) {
    const n = Number(juzMatch[1]);
    if (!Number.isInteger(n) || n < 1 || n > 30) return null;
    const j = getJuz(n);
    if (!j) return null;
    const out: string[] = [];
    for (const seg of j.segments) {
      for (let a = seg.fromAyah; a <= seg.toAyah; a++) out.push(`${seg.surahId}:${a}`);
    }
    return out;
  }
  if (clean.startsWith('Whole Quran')) {
    const out: string[] = [];
    for (const s of ALL_SURAHS) {
      for (let a = 1; a <= s.ayahCount; a++) out.push(`${s.id}:${a}`);
    }
    return out;
  }
  return null;
}

/** Last 7 local dates, oldest first. */
function lastSevenDays(): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    out.push(localDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  }
  return out;
}

/** YYYY-MM-DD of the last day of the current month (module-level helper). */
function currentMonthEnd(): string {
  const now = new Date();
  return localDateString(new Date(now.getFullYear(), now.getMonth() + 1, 0));
}

type Suggestion = { label: string; note: string; action: GoalAction; range: string; portion: string; schedule: string };

export default function GoalsClient({ preset, createOpenSignal }: { preset?: string; createOpenSignal?: number }) {
  // CAPACITOR (packaged app, static export): the server page cannot read
  // ?preset=, so read it client-side when no preset prop was passed.
  const [urlPreset, setUrlPreset] = useState<string | undefined>(undefined);
  useEffect(() => {
    try {
      const pr = new URLSearchParams(window.location.search).get('preset');
      if (pr) setUrlPreset(pr);
    } catch { /* ignore */ }
  }, []);
  const effectivePreset = preset ?? urlPreset;
  const t = useT();
  // v1.24: stored goal values stay canonical English (existing saves keep
  // working); only their DISPLAY is localized through these maps.
  const ACTION_LABEL: Record<string,string> = { Memorize: t('goal.memorize'), Review: t('common.review'), Recite: t('common.recite') };
  const PORTION_LABEL: Record<string,string> = {
    '1 ayah a day': t('goal.ayahADay1'), '3 ayahs a day': t('goal.ayahADay3'),
    '5 ayahs a day': t('goal.ayahADay5'), '1 page a day': t('goal.pageADay'),
    '15 minutes a day': t('goal.minutesADay'), 'Whole surah': t('goal.wholeSurah'),
    '1 surah a day': t('goal.surahADay'),
  };
  const SCHEDULE_LABEL: Record<string,string> = {
    'Every day': t('goal.everyDay'), 'Weekdays': t('goal.weekdays'),
    'Every Friday': t('goal.everyFriday'), '3 days a week': t('goal.threeDays'),
  };
  const rangeLabel = (r: string): string => {
    if (r.startsWith('Whole Quran')) return t('goal.wholeQuran');
    const jm = /^Juz (\d+)$/.exec(r.replace(/\s*\([^)]*\)\s*$/, '').trim());
    if (jm) return t('goal.juzN').replace('{n}', jm[1]);
    if (r.startsWith('Surah ')) return t('goal.surahNamed').replace('{name}', r.slice(6));
    return r;
  };
  const portionLabel = (v: string) => PORTION_LABEL[v] ?? v;
  const scheduleLabel = (v: string) => SCHEDULE_LABEL[v] ?? v;
  const SUGGESTIONS: Suggestion[] = [
    { label: t('hub.completeQuran'), note: t('hub.completeQuranNote'), action: 'Recite', range: 'Whole Quran (114 surahs)', portion: '1 page a day', schedule: 'Every day' },
    { label: t('hub.kahf'), note: t('hub.kahfNote'), action: 'Recite', range: 'Surah Al-Kahf', portion: 'Whole surah', schedule: 'Every Friday' },
    { label: t('goal.reviewJuz30'), note: t('goal.reviewJuz30Note'), action: 'Review', range: 'Juz 30', portion: '5 ayahs a day', schedule: 'Every day' },
    { label: t('goal.memoriseAmma'), note: t('goal.memoriseAmmaNote'), action: 'Memorize', range: 'Juz 30', portion: '1 surah a day', schedule: 'Every day' },
  ];
  // Stage 6 (§17): the six goal kinds from the brief, one tap each.
  // 'month-end' resolves to the last day of the current month at creation.
  const TEMPLATES: (Suggestion & { deadline?: string })[] = [
    { label: t('rb.goals.tplAyahDay'), note: t('rb.goals.tplAyahDayNote'), action: 'Memorize', range: 'Whole Quran (114 surahs)', portion: '1 ayah a day', schedule: 'Every day' },
    { label: t('rb.goals.tplPageDay'), note: t('rb.goals.tplPageDayNote'), action: 'Memorize', range: 'Whole Quran (114 surahs)', portion: '1 page a day', schedule: 'Every day' },
    { label: t('rb.goals.tplSurahMonth'), note: t('rb.goals.tplSurahMonthNote'), action: 'Memorize', range: 'Surah Al-Mulk', portion: 'Whole surah', schedule: 'Every day', deadline: 'month-end' },
    { label: t('rb.goals.tplJuzWeek'), note: t('rb.goals.tplJuzWeekNote'), action: 'Review', range: 'Juz 30', portion: '1 page a day', schedule: 'Every day' },
    { label: t('rb.goals.tplCompleteSurah'), note: t('rb.goals.tplCompleteSurahNote'), action: 'Memorize', range: 'Surah Al-Mulk', portion: 'Whole surah', schedule: 'Every day' },
    { label: t('rb.goals.tplRevise'), note: t('rb.goals.tplReviseNote'), action: 'Review', range: 'Whole Quran (114 surahs)', portion: '5 ayahs a day', schedule: 'Every day' },
  ];
  const [goals, setGoals] = useState<Goal[]>([]);
  const [progress, setProgress] = useState<HifzProgress | null>(null);
  const [name, setName] = useState('');
  const [action, setAction] = useState<GoalAction>('Memorize');
  const [range, setRange] = useState('Surah Al-Mulk');
  const [portion, setPortion] = useState('1 page a day');
  const [schedule, setSchedule] = useState('Every day');
  const [shape, setShape] = useState<'flexible' | 'portion'>('flexible');
  const [reverse, setReverse] = useState(false);
  const [recurring, setRecurring] = useState(true);
  const [deadline, setDeadline] = useState('');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  // C3 (2026-11-26): deep-link presets — the Challenges page's
  // League "Join with a goal" buttons and daily-reading suggestions
  // land here with a goal prefilled, the way ?preset=kahf already
  // worked. Any preset opens the create form with its fields set.
  const PRESETS: Record<string, { name: string; action: GoalAction; range: string; portion: string; schedule: string }> = {
    kahf: { name: t('rb.goals.presetKahfName'), action: 'Recite', range: 'Surah Al-Kahf', portion: 'Whole surah', schedule: 'Every Friday' },
    'league-ramadan': { name: t('chal.tplRamadanName'), action: 'Memorize', range: 'Whole Quran (114 surahs)', portion: '1 page a day', schedule: 'Every day' },
    'league-baqarah': { name: t('chal.tplBaqarahName'), action: 'Memorize', range: 'Surah Al-Baqarah', portion: '1 page a day', schedule: 'Every day' },
    'league-imran': { name: t('chal.tplImranName'), action: 'Memorize', range: "Surah Ali 'Imran", portion: '1 page a day', schedule: 'Every day' },
    'daily-time': { name: t('chal.dailyTime'), action: 'Recite', range: 'Whole Quran (114 surahs)', portion: '15 minutes a day', schedule: 'Every day' },
    'daily-pages': { name: t('chal.dailyPages'), action: 'Recite', range: 'Whole Quran (114 surahs)', portion: '1 page a day', schedule: 'Every day' },
    'complete-quran': { name: t('hub.completeQuran'), action: 'Recite', range: 'Whole Quran (114 surahs)', portion: '1 page a day', schedule: 'Every day' },
  };
  // G3: editing a goal reuses the create form, prefilled — a visible
  // Edit button, not swipe-only.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  // F5: Plan shape, Deadline, Reverse and Recurring live behind a
  // "More options" disclosure, collapsed by default.
  const [showMore, setShowMore] = useState(false);
  // F4: the form sits far below the fold — scroll it into view when
  // it opens (START tap, ?preset= landing, Edit).
  const formRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (showCreate) formRef.current?.scrollIntoView({ block: 'start' });
  }, [showCreate, editingId]);
  const [showArchived, setShowArchived] = useState(false);
  // m9: Delete goal asks first (same two-step pattern as delete-all).
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // Back unwinds one level (2026-11-30): the page-level back button
  // lives in goals/page.tsx, above this component, so the unwind is
  // registered with BackToReader (see HifzShared). First press
  // cancels a pending delete, then closes the create/edit form;
  // only at the top level does Back go to the Features menu.
  const backOwnerRef = useRef({});
  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (confirmDeleteId !== null) {
      setConfirmDeleteId(null);
      return true;
    }
    if (showCreate) {
      setShowCreate(false);
      setEditingId(null);
      return true;
    }
    return false;
  };
  useEffect(() => {
    const owner = backOwnerRef.current;
    setPageBackHandler(owner, () => backRef.current());
    return () => setPageBackHandler(owner, null);
  }, []);

  useEffect(() => {
    const loaded = loadGoals();
    setGoals(loaded);
    // F2: loadGoals() heals corrupted stored actions — save the healed
    // list back once, so the stored data heals without a migration.
    try {
      const raw = localStorage.getItem(GOALS_KEY);
      if (raw && JSON.stringify(JSON.parse(raw)) !== JSON.stringify(loaded)) saveGoals(loaded);
    } catch {
      /* a corrupt store stays healed in memory only */
    }
    // Deep-link only: the create form opens when a suggestion preset
    // asked for it. It stays closed otherwise — even with no goals yet,
    // so the Goals tab shows the START A NEW GOAL card like Tarteel.
    const p = effectivePreset ? PRESETS[effectivePreset] : undefined;
    if (p) {
      setShowCreate(true);
      setName(p.name);
      setAction(p.action);
      setRange(p.range);
      setPortion(p.portion);
      setSchedule(p.schedule);
      setRecurring(true);
    }
    try {
      setProgress(loadProgress());
    } catch {
      setProgress(null);
    }
  }, [effectivePreset]);

  // Opened from My Progress → Dashboard ("Start a new goal"): open the
  // create form when the signal changes.
  useEffect(() => {
    if (createOpenSignal && createOpenSignal > 0) setShowCreate(true);
  }, [createOpenSignal]);

  const persist = (next: Goal[]) => {
    setGoals(next);
    saveGoals(next);
  };

  const createGoal = (s?: (typeof SUGGESTIONS)[number] | (typeof TEMPLATES)[number]) => {
    const templateDeadline =
      s && 'deadline' in s && s.deadline
        ? s.deadline === 'month-end'
          ? currentMonthEnd()
          : s.deadline
        : undefined;
    const resolvedDeadline = templateDeadline || deadline || undefined;
    // G3: saving while editing updates that goal instead of creating
    // a second one. Templates / suggestions always create a new goal.
    if (editingId && !s) {
      const updated = goals.map((g) => {
        if (g.id !== editingId) return g;
        const next: Goal = {
          ...g,
          name: name.trim() || g.name,
          action,
          range,
          portion,
          schedule,
          shape,
          reverse,
          recurring,
        };
        if (resolvedDeadline) next.deadline = resolvedDeadline;
        else delete next.deadline;
        return next;
      });
      persist(updated);
      setSavedMsg(`${t('goal.savedA')}${name.trim()}${t('goal.savedB')} ${portionLabel(portion)}, ${scheduleLabel(schedule)}.`);
      setEditingId(null);
      setName('');
      setShowCreate(false);
      return;
    }
    const g: Goal = {
      id: newGoalId(),
      name: s?.label ?? name.trim() ?? t('goal.myGoal'),
      action: s?.action ?? action,
      range: s?.range ?? range,
      portion: s?.portion ?? portion,
      schedule: s?.schedule ?? schedule,
      shape,
      reverse,
      recurring,
      createdAt: new Date().toISOString(),
      sessions: [],
      ...(resolvedDeadline ? { deadline: resolvedDeadline } : {}),
    };
    if (!g.name) return;
    persist([g, ...goals]);
    setSavedMsg(`${t('goal.savedA')}${g.name}${t('goal.savedB')} ${portionLabel(g.portion)}, ${scheduleLabel(g.schedule)}.`);
    setName('');
  };

  const deleteGoal = (id: string) => {
    setSavedMsg(null);
    setConfirmDeleteId(null);
    persist(goals.filter((g) => g.id !== id));
  };

  // G2: an explicit Complete control — marks the goal done and
  // archives it; Archived shows a "Completed" badge for it.
  const markComplete = (id: string) => {
    setSavedMsg(null);
    persist(goals.map((g) => (g.id === id ? { ...g, completed: true, archived: true } : g)));
  };

  // G3: open the form prefilled with this goal's values.
  const startEdit = (g: Goal) => {
    setEditingId(g.id);
    setName(g.name);
    setAction(g.action);
    setRange(g.range);
    setPortion(g.portion);
    setSchedule(g.schedule);
    setShape(g.shape);
    setReverse(g.reverse);
    setRecurring(g.recurring);
    setDeadline(g.deadline ?? '');
    // Reveal the advanced fields when the goal actually uses one,
    // so an edit never hides a setting the goal already has.
    setShowMore(!!(g.deadline || g.reverse || !g.recurring || g.shape === 'portion'));
    setShowCreate(true);
  };

  const setArchived = (id: string, archived: boolean) => {
    setSavedMsg(null);
    persist(goals.map((g) => (g.id === id ? { ...g, archived } : g)));
  };

  const setReminder = (id: string, remind: boolean, remindTime?: string) => {
    persist(
      goals.map((g) =>
        g.id === id
          ? { ...g, remind, ...(remindTime !== undefined ? { remindTime } : {}), ...(remind ? {} : { remindTime: g.remindTime }) }
          : g,
      ),
    );
  };

  /** Daily plan preview: a real computed plan, not a promise. Flexible
   *  goals WITH a deadline show ayahs-per-day from the range size;
   *  flexible WITHOUT a deadline says so honestly. */
  const planPreview = () => {
    if (shape === 'flexible') {
      if (!deadline) return t('goal.planFlexibleNoDeadline');
      const keys = rangeAyahKeys(range);
      if (!keys) return t('goal.planFlexibleDeadlineNoRange').replace('{date}', deadline);
      const todayDate = new Date();
      todayDate.setHours(0, 0, 0, 0);
      const end = new Date(`${deadline}T00:00:00`);
      const daysLeft = Math.max(1, Math.ceil((end.getTime() - todayDate.getTime()) / 86400000));
      const perDay = Math.max(1, Math.ceil(keys.length / daysLeft));
      return t('goal.planFlexibleDeadline').replace('{n}', String(perDay)).replace('{date}', deadline);
    }
    return `${t('goal.planPortionA')} ${portionLabel(portion)} ${t('goal.planPortionB')} ${scheduleLabel(schedule)}.`;
  };

  // --- Stage 6 (§17): real progress + due reminders, from stored data.
  const today = localDateString();
  const practisedToday =
    progress !== null &&
    (ayahsPractisedOn(progress, today) > 0 ||
      (progress.minutesToday.date === today && progress.minutesToday.minutes > 0));
  // The clock reading is taken once, when the page opens — reminders are
  // an "open the app" feature, not a live timer.
  const [nowHHMM] = useState(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const dueReminders = goals.filter(
    (g) => g.remind && !practisedToday && g.remindTime && nowHHMM >= g.remindTime,
  );

  /** Real progress for one goal: memorised / learning counts in its range,
   *  how many ayahs in the range have ever been practised (for Review
   *  goals), and which of the last 7 days saw practice in that range. */
  const goalProgress = (g: Goal) => {
    const keys = rangeAyahKeys(g.range);
    if (!keys || !progress) return null;
    const keySet = new Set(keys);
    let memorised = 0;
    let learning = 0;
    let practised = 0;
    const days = lastSevenDays();
    const practisedDays = new Set<string>();
    for (const [key, a] of Object.entries(progress.ayahs)) {
      if (!keySet.has(key)) continue;
      if (a.status === 'memorised') memorised += 1;
      else if (a.status === 'learning') learning += 1;
      if (a.lastPractised) {
        practised += 1;
        const day = localDayOfIso(a.lastPractised);
        if (days.includes(day)) practisedDays.add(day);
      }
    }
    return {
      total: keys.length,
      memorised,
      learning,
      practised,
      days: days.map((d) => ({ date: d, practised: practisedDays.has(d) })),
      practisedToday: practisedDays.has(today),
    };
  };

  // --- Progress-hub tab sections: Active / Today's / Upcoming / Archived,
  // all from the same stored goals — nothing is computed from new data.
  const activeGoals = goals.filter((g) => !g.archived);
  const archivedGoals = goals.filter((g) => g.archived);
  /** Is this goal due today, from its schedule + real practice in range? */
  const isDueToday = (g: Goal): boolean => {
    const dow = new Date().getDay(); // 0 = Sunday
    if (g.schedule === 'Every day') return true;
    if (g.schedule === 'Weekdays') return dow >= 1 && dow <= 5;
    if (g.schedule === 'Every Friday') return dow === 5;
    if (g.schedule === '3 days a week') {
      const p = goalProgress(g);
      if (!p) return true; // unmeasurable range — show it rather than hide it
      const practisedDays = p.days.filter((d) => d.practised).length;
      return !p.practisedToday && practisedDays < 3;
    }
    return true; // unknown schedule — show in Today rather than lose it
  };
  const todaysGoals = activeGoals.filter(isDueToday);
  const upcomingGoals = activeGoals.filter((g) => !isDueToday(g));

  /** One compact row for the Today's / Upcoming lists. */
  const GoalRow = ({ g }: { g: Goal }) => {
    const p = goalProgress(g);
    // Review goals report reviewed counts, not memorised ones.
    const done = p ? (g.action === 'Review' ? p.practised : p.memorised) : null;
    const pct = p && p.total > 0 && done !== null ? Math.round((done / p.total) * 100) : null;
    return (
      <li className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
        <span className="font-semibold text-[#111827]">{g.name}</span>
        <span className="text-[#6B7280]">
          {rangeLabel(g.range)} · {portionLabel(g.portion)} · {scheduleLabel(g.schedule)}
        </span>
        {pct !== null && (
          <span className="font-bold text-[#15803D]">
            {g.action === 'Review'
              ? t('rb.goals.pctReviewed').replace('{n}', String(pct))
              : t('rb.goals.pctMemorised').replace('{n}', String(pct))}
          </span>
        )}
        <Link href="/hifz/recite?from=goals" className="btn-t ml-auto">
          {t('goal.practiseNow')}
        </Link>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      {savedMsg && (
        <p role="status" className="rounded-xl border border-[#E8EAED] bg-white px-4 py-3 text-sm font-semibold text-[#15803D]">
          {savedMsg}
        </p>
      )}

      {/* Stage 6 (§17): opt-in in-app reminders. Only when a reminded goal
          is due and nothing has been practised today yet. */}
      {dueReminders.length > 0 && (
        <section aria-label={t('rb.goals.reminders')} className="gold-tint rounded-2xl p-5 shadow-card">
          <h2 className="text-lg font-bold text-[#111827]">{t('rb.goals.reminderTitle')}</h2>
          <ul className="mt-2 space-y-1 text-sm text-[#6B7280]">
            {dueReminders.map((g) => (
              <li key={g.id}>
                <strong className="text-[#111827]">{g.name}</strong> {t('rb.goals.reminderDue').replace('{time}', g.remindTime ?? '')}
              </li>
            ))}
          </ul>
          <Link
            href="/hifz/recite?from=goals"
            className="mt-3 inline-block rounded-full bg-[#57D798] px-4 py-2 text-sm font-bold text-[#102E26] hover:brightness-105"
          >
            {t('goal.practiseNow')}
          </Link>
        </section>
      )}

      {/* Start a new goal — a white card, like the reference. Tapping it
          opens the templates + create form below Archived; tapping again
          closes it. Never a green "Close" pill. */}
      <div>
        <button
          type="button"
          aria-expanded={showCreate}
          onClick={() => {
            if (showCreate) {
              setEditingId(null);
            } else {
              // Fresh create: advanced fields start collapsed.
              setShowMore(false);
            }
            setShowCreate((v) => !v);
          }}
          className="btn-s w-full"
        >
          <span className="shrink-0 whitespace-nowrap">{showCreate ? t('rb.dash.closeForm') : t('rb.dash.startNewGoal')}</span>
          {/* Fix 5: when the form is open this is a CLOSE button, so the
              icon is an x (plus rotated 45deg), not a +. Both the label
              and the icon are shrink-0 + nowrap so the icon can never
              crowd or sit on top of the word. */}
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#57D798] text-[#102E26]" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true" className={`transition-transform ${showCreate ? 'rotate-45' : ''}`}>
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
        </button>
      </div>

      {/* Active goals — always shown, with the reference's description. */}
      <section aria-labelledby="mine-heading" className="space-y-4">
        <div>
          <h2 id="mine-heading" className="text-xl font-bold text-[#111827]">{t('rb.goals.active')}</h2>
          <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.activeDesc')}</p>
        </div>
        {activeGoals.length > 0 && (
          <>
          {activeGoals.map((g) => {
            const p = goalProgress(g);
            // Review goals report reviewed counts, not memorised ones.
            const done = p ? (g.action === 'Review' ? p.practised : p.memorised) : null;
            const pct = p && p.total > 0 && done !== null ? Math.round((done / p.total) * 100) : null;
            return (
              <article key={g.id} className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-lg font-bold text-[#111827]">{g.name}</h3>
                  <span className="rounded-full bg-[#E4FFF2] px-3 py-1 text-xs font-bold text-[#15803D]">
                    {ACTION_LABEL[g.action] ?? g.action} · {g.shape === 'flexible' ? t('goal.flexibleLabel') : t('goal.portionBased')}
                    {g.recurring ? ` · ${t('goal.recurringLabel')}` : ''}
                    {g.reverse ? ` · ${t('goal.reverseLabel')}` : ''}
                    {g.deadline ? ` · by ${g.deadline}` : ''}
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#6B7280]">
                  {rangeLabel(g.range)} · {portionLabel(g.portion)} · {scheduleLabel(g.schedule)}
                </p>
                {p === null ? (
                  <p className="mt-3 text-sm text-[#6B7280]">
                    {t('goal.unmeasurableRange')}
                  </p>
                ) : (
                  <>
                    <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="font-semibold text-[#111827]">
                        {g.action === 'Review'
                          ? p.total === 1
                            ? t('rb.goals.reviewedOfOne').replace('{a}', String(p.practised))
                            : t('rb.goals.reviewedOf').replace('{a}', String(p.practised)).replace('{b}', String(p.total))
                          : p.total === 1
                            ? t('rb.goals.memorisedOfOne').replace('{a}', String(p.memorised))
                            : t('rb.goals.memorisedOf').replace('{a}', String(p.memorised)).replace('{b}', String(p.total))}
                        {p.learning > 0 ? ` · ${t('rb.list.nLearning').replace('{n}', String(p.learning))}` : ''}
                      </span>
                      <span className="font-bold text-[#15803D]">{pct}%</span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#E8EAED]" role="progressbar" aria-valuenow={pct ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={t('rb.goals.progressOn').replace('{name}', g.name)}>
                      <div className="h-full rounded-full bg-[#15803D]" style={{ width: `${pct ?? 0}%` }} />
                    </div>
                    <div className="mt-3 flex items-end gap-1" aria-label={t('rb.goals.practiceRange')}>
                      {p.days.map((d) => (
                        <span
                          key={d.date}
                          title={`${d.date}: ${d.practised ? t('rb.goals.practisedRange') : t('rb.dash.stNoPractice')}`}
                          className={`w-6 rounded-t ${d.practised ? 'bg-[#15803D]' : 'bg-[#E8EAED]'}`}
                          style={{ height: '20px' }}
                        />
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-[#6B7280]">
                      {t('rb.goals.last7Note')}
                      {p.practisedToday ? ' ' + t('rb.goals.practisedToday') : ' ' + t('rb.goals.notPractisedToday')}
                      {p.memorised === 0 && p.learning === 0
                        ? ' ' + t('rb.goals.nothingRange')
                        : ''}
                    </p>
                  </>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[#E8EAED] pt-3">
                  <label className="flex items-center gap-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={!!g.remind}
                      onChange={(e) => setReminder(g.id, e.target.checked, g.remindTime ?? '08:00')}
                    />{t('rb.goals.remindMe')}</label>
                  {g.remind && (
                    <label className="flex items-center gap-2 text-sm font-semibold">
                      {t('rb.goals.atTime')}
                      <input
                        type="time"
                        value={g.remindTime ?? '08:00'}
                        onChange={(e) => setReminder(g.id, true, e.target.value)}
                        className="min-h-11 rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-2 py-1.5 text-sm"
                      />
                    </label>
                  )}
                  <span className="text-xs text-[#6B7280]">{t('rb.goals.reminderNote')}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    href="/hifz/recite?from=goals"
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
                  >
                    {t('goal.practiseNow')}
                  </Link>
                  {/* G3: visible Edit button (was swipe-only). G2:
                      explicit Mark complete control. */}
                  <button
                    type="button"
                    onClick={() => startEdit(g)}
                    className="min-h-11 rounded-full border border-[#E8EAED] px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
                  >
                    {t('goal.edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => markComplete(g.id)}
                    className="min-h-11 rounded-full border border-[#15803D] px-4 py-2 text-sm font-semibold text-[#15803D] hover:bg-[#E4FFF2]"
                  >
                    {t('goal.markComplete')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setArchived(g.id, true)}
                    className="btn-t"
                  >{t('rb.goals.archive')}</button>
                  {confirmDeleteId === g.id ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-red-700">{t('goal.confirmDelete')}</span>
                      <button
                        type="button"
                        onClick={() => deleteGoal(g.id)}
                        className="btn-danger"
                      >
                        {t('goal.yesDelete')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="btn-t"
                      >
                        {t('rb.dash.keepThem')}
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(g.id)}
                      className="btn-danger"
                    >
                      {t('goal.deleteGoal')}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
          </>
        )}
      </section>

      {/* Today's goals — small-caps label + white card, like the reference. */}
      <section aria-labelledby="today-heading">
        <h2 id="today-heading" className="text-xs font-bold uppercase tracking-wide text-[#111827]">{t('rb.goals.todayGoals')}</h2>
        {todaysGoals.length === 0 ? (
          <div className="mt-2"><EmptyState icon="target" tone="gold" title={t('rb.goals.none')} /></div>
        ) : (
          <div className="mt-2 rounded-2xl border border-hairline bg-card p-5 shadow-card">
            <ul className="space-y-2">
              {todaysGoals.map((g) => (
                <GoalRow key={g.id} g={g} />
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Upcoming goals — small-caps label + white card, like the reference. */}
      <section aria-labelledby="upcoming-heading">
        <h2 id="upcoming-heading" className="text-xs font-bold uppercase tracking-wide text-[#111827]">{t('rb.goals.upcoming')}</h2>
        {upcomingGoals.length === 0 ? (
          <div className="mt-2"><EmptyState icon="calendar" tone="gold" title={t('rb.goals.none')} /></div>
        ) : (
          <div className="mt-2 rounded-2xl border border-hairline bg-card p-5 shadow-card">
            <ul className="space-y-2">
              {upcomingGoals.map((g) => (
                <GoalRow key={g.id} g={g} />
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Archived goals — chevron header + description, like the reference;
          archiving never deletes a goal. */}
      <section aria-labelledby="archived-heading">
        <button
          type="button"
          aria-expanded={showArchived}
          onClick={() => setShowArchived((v) => !v)}
          className="press flex min-h-[48px] w-full items-center justify-between text-left"
        >
          <h2 id="archived-heading" className="text-xl font-bold text-[#111827]">{t('rb.goals.archived')}</h2>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${showArchived ? 'rotate-180' : ''}`}>
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.archivedDesc')}</p>
        {showArchived &&
          (archivedGoals.length === 0 ? (
            <div className="mt-2"><EmptyState icon="check" title={t('rb.goals.none')} /></div>
          ) : (
            <ul className="mt-3 space-y-2">
              {archivedGoals.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
                  <span className="font-semibold text-[#111827]">{g.name}</span>
                  {g.completed && (
                    <span className="rounded-full bg-[#E4FFF2] px-2 py-0.5 text-xs font-bold text-[#15803D]">{t('goal.completedBadge')}</span>
                  )}
                  <span className="text-[#6B7280]">{rangeLabel(g.range)} · {portionLabel(g.portion)} · {scheduleLabel(g.schedule)}</span>
                  <span className="ml-auto flex gap-3">
                    <button type="button" onClick={() => setArchived(g.id, false)} className="btn-t">{t('rb.goals.unarchive')}</button>
                    {confirmDeleteId === g.id ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-red-700">{t('goal.confirmDelete')}</span>
                        <button type="button" onClick={() => deleteGoal(g.id)} className="btn-danger">
                          {t('goal.yesDelete')}
                        </button>
                        <button type="button" onClick={() => setConfirmDeleteId(null)} className="btn-t">
                          {t('rb.dash.keepThem')}
                        </button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setConfirmDeleteId(g.id)} className="btn-danger">
                        {t('goal.deleteGoal')}
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ))}
      </section>

      {/* G1 (2026-11-26): one-tap templates are ALWAYS visible — they
          used to hide behind the START A NEW GOAL button, so a new
          user on a fresh load could never discover them. The custom
          new-goal form + suggestions stay behind the button. */}
      {/* F3: while editing, the form is the focus — templates and
          suggestions stay hidden so a tap cannot create a second goal
          mid-edit. */}
      {!editingId && (
      <section aria-labelledby="templates-heading">
        <h2 id="templates-heading" className="text-xl font-bold text-[#111827]">{t('rb.goals.fromTemplate')}</h2>
        <p className="text-sm text-[#6B7280]">{t('rb.goals.oneTap')}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {TEMPLATES.map((s) => (
            <article key={s.label} className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
              <h3 className="font-bold text-[#111827]">{s.label}</h3>
              <p className="mt-1 text-sm text-[#6B7280]">{s.note}</p>
              <p className="mt-1 text-xs text-[#6B7280]">
                {ACTION_LABEL[s.action] ?? s.action} · {rangeLabel(s.range)} · {portionLabel(s.portion)} · {scheduleLabel(s.schedule)}
                {s.deadline ? (s.deadline === 'month-end' ? ' · by the end of this month' : ` · by ${s.deadline}`) : ''}
              </p>
              <button
                type="button"
                onClick={() => createGoal(s)}
                className="min-h-11 mt-3 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
              >
                {t('goal.startGoal')}
              </button>
            </article>
          ))}
        </div>
      </section>
      )}

      {showCreate && (
        <>
      {/* New goal */}
      <section ref={formRef} aria-labelledby="new-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
        <h2 id="new-heading" className="text-xl font-bold text-[#111827]">{editingId ? t('goal.editGoal') : t('hub.goalCta')}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{t('rb.goals.intentionNote')}</p>
        <div className="mt-4 space-y-4">
          <label className="block text-sm font-semibold">
            {t('goal.goalName')}
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('goal.namePlaceholder')}
              className="mt-1 block w-full rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-3 py-2.5 text-sm"
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
              {t('goal.action')}
              <select
                value={action}
                onChange={(e) => setAction(e.target.value as GoalAction)}
                className="mt-1 block w-full rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-3 py-2.5 text-sm"
              >
                <option value="Memorize">{t('goal.memorize')}</option>
                <option value="Review">{t('common.review')}</option>
                <option value="Recite">{t('common.recite')}</option>
              </select>
            </label>
            <label className="block text-sm font-semibold">
              {t('goal.range')}
              <select
                value={range}
                onChange={(e) => setRange(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-3 py-2.5 text-sm"
              >
                {ALL_SURAHS.map((s) => (
                  <option key={s.id} value={`Surah ${s.name}`}>{t('goal.surahNamed').replace('{name}', s.name)}</option>
                ))}
                {Array.from({ length: 30 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={`Juz ${n}`}>{t('goal.juzN').replace('{n}', String(n))}</option>
                ))}
                <option value="Whole Quran (114 surahs)">{t('goal.wholeQuran')}</option>
              </select>
            </label>
            <label className="block text-sm font-semibold">
              {t('goal.dailyPortion')}
              <select
                value={portion}
                onChange={(e) => setPortion(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-3 py-2.5 text-sm"
              >
                <option value="1 ayah a day">{t('goal.ayahADay1')}</option>
                <option value="3 ayahs a day">{t('goal.ayahADay3')}</option>
                <option value="5 ayahs a day">{t('goal.ayahADay5')}</option>
                <option value="1 page a day">{t('goal.pageADay')}</option>
                <option value="15 minutes a day">{t('goal.minutesADay')}</option>
                <option value="Whole surah">{t('goal.wholeSurah')}</option>
              </select>
            </label>
            <label className="block text-sm font-semibold">
              {t('goal.schedule')}
              <select
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-3 py-2.5 text-sm"
              >
                <option value="Every day">{t('goal.everyDay')}</option>
                <option value="Weekdays">{t('goal.weekdays')}</option>
                <option value="Every Friday">{t('goal.everyFriday')}</option>
                <option value="3 days a week">{t('goal.threeDays')}</option>
              </select>
            </label>
          </div>
          {/* F5: Plan shape, Deadline, Reverse and Recurring are advanced
              — behind a disclosure, collapsed by default. The five
              fields above are all a new goal needs. */}
          <div>
            <button
              type="button"
              aria-expanded={showMore}
              onClick={() => setShowMore((v) => !v)}
              className="btn-t"
            >
              {t('goal.moreOptions')} {showMore ? '▴' : '▾'}
            </button>
            {showMore && (
              <div className="mt-4 space-y-4">
                <fieldset>
                  <legend className="text-sm font-semibold">{t('goal.planShape')}</legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-pressed={shape === 'flexible'}
                      onClick={() => setShape('flexible')}
                      className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${shape === 'flexible' ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED]'}`}
                    >
                      {t('goal.flexible')}
                    </button>
                    <button
                      type="button"
                      aria-pressed={shape === 'portion'}
                      onClick={() => setShape('portion')}
                      className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${shape === 'portion' ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED]'}`}
                    >
                      {t('goal.fixedPortion')}
                    </button>
                  </div>
                </fieldset>
                {shape === 'flexible' && (
                  <label className="block text-sm font-semibold">
                    {t('goal.deadline')}
                    <input
                      type="date"
                      value={deadline}
                      onChange={(e) => setDeadline(e.target.value)}
                      className="mt-1 block rounded-lg border border-[#E8EAED] bg-[#F4F5F7] px-3 py-2.5 text-sm"
                    />
                  </label>
                )}
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} />
                    {t('goal.reverse')}
                  </label>
                  <label className="flex items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
                    {t('goal.recurring')}
                  </label>
                </div>
              </div>
            )}
          </div>
          <p className="rounded-xl bg-[#E4FFF2] px-4 py-3 text-sm text-[#111827]">{planPreview()}</p>
          <button
            type="button"
            onClick={() => createGoal()}
            disabled={!name.trim()}
            className="rounded-full bg-[#57D798] px-6 py-3 text-sm font-bold text-[#102E26] disabled:opacity-50"
          >
            {editingId ? t('goal.saveChanges') : t('goal.saveGoal')}
          </button>
          {!name.trim() && (
            <p className="text-sm text-[#6B7280]">{t('goal.nameHint')}</p>
          )}
        </div>
      </section>

      {/* Suggestions — hidden while editing (F3), same as templates. */}
      {!editingId && (
      <section aria-labelledby="sugg-heading">
        <h2 id="sugg-heading" className="text-xl font-bold text-[#111827]">{t('hub.suggestions')}</h2>
        <p className="text-sm text-[#6B7280]">{t('hub.suggestionsHint')}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {SUGGESTIONS.map((s) => (
            <article key={s.label} className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
              <h3 className="font-bold text-[#111827]">{s.label}</h3>
              <p className="mt-1 text-sm text-[#6B7280]">{s.note}</p>
              <p className="mt-1 text-xs text-[#6B7280]">
                {ACTION_LABEL[s.action] ?? s.action} · {rangeLabel(s.range)} · {portionLabel(s.portion)} · {scheduleLabel(s.schedule)}
              </p>
              <button
                type="button"
                onClick={() => createGoal(s)}
                className="min-h-11 mt-3 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
              >
                {t('goal.startGoal')}
              </button>
            </article>
          ))}
        </div>
      </section>
      )}
        </>
      )}

      <p className="text-sm text-[#6B7280]">
        {t('goal.footerA')}{' '}
        <Link href="/hifz/my-progress" className="btn-t">
          {t('common.myProgress')}
        </Link>
        {t('goal.footerB')}{' '}
        <Link href="/hifz/plans" className="btn-t">
          {t('common.plans')}
        </Link>
        .
      </p>
    </div>
  );
}
