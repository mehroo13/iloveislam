// app/hifz/lib/goals.ts — the stored-goal model (Phase 4).
//
// Extracted verbatim from GoalsClient (the old progress hub's goal
// store) so the reader dashboard and the hub write the SAME shape to
// the SAME key (`ili_goals_v1`). A goal written by the reader's simple
// "Start a New Goal" modal must load in the hub, and vice versa.
//
// Goal model: Goal Name + Action (Review / Memorize / Recite) + Range
// + Portion + Schedule; flexible ("all") vs portion-based; multiple
// ranges; reverse-order; recurring goals. Stored on this device only.
// All free — no limits on how many goals you set.

export type GoalAction = 'Review' | 'Memorize' | 'Recite';

export interface Goal {
  id: string;
  name: string;
  action: GoalAction;
  range: string;
  portion: string;
  schedule: string;
  shape: 'flexible' | 'portion';
  reverse: boolean;
  recurring: boolean;
  createdAt: string;
  /** 0..1 per session day, for the session bars (legacy — Stage 6
   *  computes the bars from real practice instead; kept so old saves
   *  still load). */
  sessions: number[];
  /** Stage 6 (§17): opt-in in-app reminder for this goal. */
  remind?: boolean;
  /** "HH:MM" local time the reminder becomes due. */
  remindTime?: string;
  /** Optional deadline (YYYY-MM-DD) for flexible goals. */
  deadline?: string;
  /** Archived goals hide from Active / Today's / Upcoming; they live
   *  in Archived. */
  archived?: boolean;
  /** Explicitly completed via the "Mark complete" button (G2) —
   *  completing also archives the goal; completed goals show a
   *  "Completed" badge in Archived. */
  completed?: boolean;
}

export const GOALS_KEY = 'ili_goals_v1';

/** Translations of "Recite" that were once stored as the goal action
 *  (the old Action select used the translated word as the option
 *  value — see GoalsClient F1). Any stored action matching one of
 *  these heals to 'Recite' on load. */
const RECITE_TRANSLATIONS = new Set([
  'رتّل', // ar — common.recite
  'تلاوت کریں', // ur
  'Réciter', // fr
  'Baca', // id + ms
  'Читать', // ru
  'पढ़ें', // hi
]);

/** Heal a stored action to a valid GoalAction. Anything that is not a
 *  known action heals to 'Memorize' (the default) rather than leaking
 *  a foreign string into badges, filters and the edit form. */
export function normalizeGoalAction(value: unknown): GoalAction {
  if (value === 'Memorize' || value === 'Review' || value === 'Recite') return value;
  if (typeof value === 'string' && RECITE_TRANSLATIONS.has(value)) return 'Recite';
  return 'Memorize';
}

/** All stored goals, newest first. Never throws. Stored actions are
 *  healed on load (see normalizeGoalAction) — pure: callers that want
 *  the healed list persisted must save it back themselves. */
export function loadGoals(): Goal[] {
  try {
    const raw = localStorage.getItem(GOALS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Goal[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((g) => ({ ...g, action: normalizeGoalAction(g.action) }));
  } catch {
    return [];
  }
}

/** Persist the goal list. Never throws. */
export function saveGoals(goals: Goal[]): void {
  try {
    localStorage.setItem(GOALS_KEY, JSON.stringify(goals));
  } catch {
    /* storage failure is never fatal */
  }
}

/** A unique id for a new goal (module-level: id generation is impure). */
export function newGoalId(): string {
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/**
 * A goal from just a name — the reader's simple "Start a New Goal"
 * modal (Phase 4). Defaults match the hub's most common goal: memorize
 * the whole Quran, a page a day, every day, flexible, recurring.
 * Alive pass: the action can be preset (the Memorization tab's
 * "Review Goal" row opens the modal as a Review goal).
 */
export function createSimpleGoal(name: string, action: GoalAction = 'Memorize'): Goal {
  return {
    id: newGoalId(),
    name: name.trim(),
    action,
    range: 'Whole Quran (114 surahs)',
    portion: '1 page a day',
    schedule: 'Every day',
    shape: 'flexible',
    reverse: false,
    recurring: true,
    createdAt: new Date().toISOString(),
    sessions: [],
  };
}

/** Active (non-archived) goals, newest first. */
export function activeGoals(goals: Goal[]): Goal[] {
  return goals.filter((g) => !g.archived);
}
