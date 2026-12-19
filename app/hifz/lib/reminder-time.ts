// app/hifz/lib/reminder-time.ts — v1.28 (Labs v1.27 adoption 10).
//
// Reminder time validation + next-reminder label. The label uses
// Intl.RelativeTimeFormat in the UI locale ("today" / "tomorrow"
// in the reader's language, never hard-coded English) plus the
// HH:MM time. Invalid stored times are ignored, never rendered.

/** Strict 24-hour HH:MM (00:00–23:59). */
export function isValidReminderTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export interface NextReminder {
  /** 0 = today, 1 = tomorrow. */
  dayOffset: 0 | 1;
  time: string;
}

/** Next due reminder across enabled goals, or null. Goals with an
 *  invalid remindTime are skipped. */
export function nextReminder(
  goals: readonly { remind?: boolean; remindTime?: string }[],
  now: Date = new Date(),
): NextReminder | null {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  let best: { at: number; dayOffset: 0 | 1; time: string } | null = null;
  for (const goal of goals) {
    if (!goal.remind || !isValidReminderTime(goal.remindTime)) continue;
    const [h, m] = goal.remindTime.split(':').map(Number);
    const mins = h * 60 + m;
    const cand =
      mins > nowMin
        ? { at: mins, dayOffset: 0 as const, time: goal.remindTime }
        : { at: mins + 1440, dayOffset: 1 as const, time: goal.remindTime };
    if (!best || cand.at < best.at) best = cand;
  }
  return best ? { dayOffset: best.dayOffset, time: best.time } : null;
}

/** Localized "today at 08:00" / "tomorrow at 08:00". The day word
 *  comes from Intl.RelativeTimeFormat (numeric: 'auto' gives
 *  today/tomorrow in the locale); the time stays HH:MM. */
export function formatNextReminder(next: NextReminder, localeTag: string): string {
  let day: string;
  try {
    day = new Intl.RelativeTimeFormat(localeTag, { numeric: 'auto' }).format(
      next.dayOffset,
      'day',
    );
  } catch {
    day = next.dayOffset === 0 ? 'today' : 'tomorrow';
  }
  return `${day} ${next.time}`;
}
