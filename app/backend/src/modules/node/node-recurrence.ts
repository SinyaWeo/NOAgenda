import type { Node } from './node.entity';
import { NodeStatus, NodeType, RepeatMode } from './node.entity';
import type { Zoned } from '../../common/zoned-time';
import {
  addDaysZoned,
  addMonthsZoned,
  dayDiff,
  daysInMonth,
  fromZoned,
  isoWeekday,
  safeTimeZone,
  shiftByDays,
  toZoned,
} from '../../common/zoned-time';
import { exceedsDeadline, type Deadline } from '../../common/deadline';
import { clockAsUtc, dateZone, dayOf } from '../../common/whole-day';

type Repeating = Pick<
  Node,
  | 'type'
  | 'status'
  | 'dueDate'
  | 'startDate'
  | 'repeatMode'
  | 'repeatAfter'
  | 'repeatWeekdays'
  | 'repeatUntil'
  | 'repeatCount'
> &
  Partial<Pick<Node, 'dueHasTime' | 'startHasTime' | 'repeatZone' | 'repeatAnchor'>>;

export interface NextOccurrence {
  dueDate: Date;
  /** Present only when the task had a start date (and a due date to move it relative to). */
  startDate?: Date;
  /** How many calendar days the due date moved; fixed reminders move by as many. Null when there was no due date before. */
  shiftDays: number | null;
  /** The zone the series is counted in and the wall clock it started from, to be stored with the new cycle. */
  repeatZone: string;
  repeatAnchor: string;
}

/** `date` plus `months` calendar months in UTC; the day is clamped to the end of a shorter month (Jan 31 + 1 = Feb 28/29). */
export function addMonths(date: Date, months: number): Date {
  return fromZoned(addMonthsZoned(toZoned(date, 'UTC'), months), 'UTC');
}

/** Does completing this task start a new cycle (ignoring whether the series has run out)? */
export function isRecurring(task: Pick<Repeating, 'type' | 'repeatAfter'>): boolean {
  return task.type === NodeType.TASK && typeof task.repeatAfter === 'number' && task.repeatAfter > 0;
}

/** "1,3,5" -> Set{1,3,5}; ignores anything that is not an ISO weekday. */
export function parseWeekdays(value: string | null | undefined): Set<number> {
  const out = new Set<number>();
  for (const part of (value ?? '').split(',')) {
    const n = Number(part);
    if (Number.isInteger(n) && n >= 1 && n <= 7) out.add(n);
  }
  return out;
}

/** The `nth` (1-4) or last (5) occurrence of ISO weekday `weekday` in a month. */
function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): number {
  const last = daysInMonth(year, month);
  if (nth >= 5) {
    for (let day = last; day > last - 7; day--) if (isoWeekday(year, month, day) === weekday) return day;
  }
  const first = ((weekday - isoWeekday(year, month, 1) + 7) % 7) + 1;
  return first + (nth - 1) * 7;
}

function monthStep(z: Zoned, months: number): { year: number; month: number } {
  const index = z.year * 12 + (z.month - 1) + months;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** "2027-01-31T09:00": the wall clock a series started from (`nodes.repeatAnchor`). */
function anchorText(z: Zoned): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(z.year, 4)}-${pad(z.month)}-${pad(z.day)}T${pad(z.hour)}:${pad(z.minute)}`;
}

function parseAnchor(text: string | null | undefined): Zoned | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text ?? '');
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  return { year, month, day, hour, minute, second: 0, ms: 0 };
}

/**
 * The wall clock the series counts from. A cycle can differ from it: the 31st is the 28th in February, and 02:30 is
 * 03:30 on the day that hour is skipped. The stored anchor is used only while the due date is one it gives, so a date
 * moved by hand starts the series anew without any bookkeeping.
 */
function anchorOf(task: Repeating, due: Zoned, tz: string): Zoned {
  const a = parseAnchor(task.repeatAnchor);
  if (!a) return due;
  const sameTime = fromZoned({ ...due, hour: a.hour, minute: a.minute }, tz).getTime() === fromZoned(due, tz).getTime();
  if (!sameTime) return due;
  const { year, month, day } = due;
  if (task.repeatMode === RepeatMode.MONTHLY) return day === Math.min(a.day, daysInMonth(year, month)) ? a : due;
  if (task.repeatMode === RepeatMode.MONTHLY_WEEKDAY) {
    const weekday = isoWeekday(a.year, a.month, a.day);
    return day === nthWeekdayOfMonth(year, month, weekday, weekOfMonth(a)) ? a : due;
  }
  return { ...due, hour: a.hour, minute: a.minute };
}

/** The day a monthly series belongs to (31), when its due date is only the last day of a shorter month; else null. */
export function monthlyDay(task: Repeating, timeZone: string): number | null {
  if (task.repeatMode !== RepeatMode.MONTHLY || !task.dueDate) return null;
  const tz = dateZone(!!task.dueHasTime, safeTimeZone(task.repeatZone || timeZone));
  const due = toZoned(new Date(task.dueDate), tz);
  const { day } = anchorOf(task, due, tz);
  return day > due.day ? day : null;
}

/** The anchor that makes a series due on `due` belong to `day`, or null when `due` is not the end of a shorter month. */
export function monthEndAnchor(day: number, due: Date | null, hasTime: boolean, timeZone: string): string | null {
  if (!due) return null;
  const z = toZoned(due, dateZone(hasTime, timeZone));
  if (day > 31 || day <= z.day || z.day !== daysInMonth(z.year, z.month)) return null;
  // January has every day; `anchorOf` looks only at the day and the time.
  return anchorText({ ...z, month: 1, day });
}

/** 1-4, or 5 for "the last one" (a day after the 28th). */
const weekOfMonth = (z: Zoned) => Math.min(5, Math.ceil(z.day / 7));

/** The cycles of a series by number: 1 is the first after the current due date. Every one is computed directly. */
interface Series {
  /** The zone the series is counted in: what "today" and a time of day mean for it. */
  zone: string;
  /** The zone its due dates are read in: `zone` when they have a time, UTC for whole days (`dateZone`). */
  tz: string;
  base: Zoned;
  anchor: Zoned;
  hasTime: boolean;
  /** When cycle `k` is due (strictly later for a higher `k`; an invalid date beyond what a Date holds). */
  at: (k: number) => Date;
  /** A cycle number at or a little before the first one on or after this day. */
  near: (day: Zoned) => number;
}

/** `ahead`: the current cycle is completed at `now`, or when it is due if that is later (looking ahead). */
function seriesOf(task: Repeating, now: Date, timeZone: string, ahead = false): Series {
  const zone = safeTimeZone(task.repeatZone || timeZone);
  const hasTime = !!task.dueDate && !!task.dueHasTime;
  const tz = dateZone(hasTime, zone);
  const n = task.repeatAfter as number;
  const today = toZoned(now, zone);
  // Without a due date the series counts from today, as a whole day (noon), not from the moment of completion.
  const base = task.dueDate ? toZoned(new Date(task.dueDate), tz) : { ...today, hour: 12, minute: 0, second: 0, ms: 0 };
  const completed = ahead && dayDiff(today, base) > 0 ? base : today;
  const anchor = anchorOf(task, base, tz);
  const on = (day: Pick<Zoned, 'year' | 'month' | 'day'>) =>
    fromZoned(
      { ...base, hour: anchor.hour, minute: anchor.minute, year: day.year, month: day.month, day: day.day },
      tz,
    );
  const common = { zone, tz, base, anchor, hasTime };

  const everyDays = (start: Zoned): Series => ({
    ...common,
    at: (k) => on(addDaysZoned(start, n * k)),
    near: (day) => Math.floor(dayDiff(start, day) / n) - 1,
  });
  const everyMonths = (dayIn: (year: number, month: number) => number): Series => ({
    ...common,
    at: (k) => {
      const { year, month } = monthStep(base, n * k);
      return on({ year, month, day: dayIn(year, month) });
    },
    near: (day) => Math.floor(((day.year - base.year) * 12 + day.month - base.month) / n) - 1,
  });

  switch (task.repeatMode) {
    case RepeatMode.FROM_CURRENT_DATE:
      return everyDays(completed);
    case RepeatMode.MONTHLY:
      return everyMonths((year, month) => Math.min(anchor.day, daysInMonth(year, month)));
    case RepeatMode.MONTH_END:
      return everyMonths(daysInMonth);
    case RepeatMode.MONTHLY_WEEKDAY: {
      const weekday = isoWeekday(anchor.year, anchor.month, anchor.day);
      return everyMonths((year, month) => nthWeekdayOfMonth(year, month, weekday, weekOfMonth(anchor)));
    }
    case RepeatMode.WEEKLY: {
      const baseWeekday = isoWeekday(base.year, base.month, base.day);
      const days = [...parseWeekdays(task.repeatWeekdays)].sort((x, y) => x - y);
      if (!days.length) days.push(baseWeekday);
      // Weeks count from the one the due date is in: its remaining days first, then every N-th week.
      const monday = addDaysZoned(base, 1 - baseWeekday);
      const rest = days.filter((d) => d > baseWeekday);
      return {
        ...common,
        at: (k) => {
          if (k <= rest.length) return on(addDaysZoned(monday, rest[k - 1] - 1));
          const i = k - rest.length - 1;
          const week = n * (1 + Math.floor(i / days.length));
          return on(addDaysZoned(monday, 7 * week + days[i % days.length] - 1));
        },
        near: (day) => {
          const period = Math.floor(Math.floor(dayDiff(monday, day) / 7) / n);
          return period < 1 ? 1 : rest.length + (period - 1) * days.length + 1;
        },
      };
    }
    default:
      return everyDays(base);
  }
}

/** The first cycle from `near(day)` on that `reached` accepts (cycles past the end of time count as reached). */
function firstCycle(s: Series, day: Zoned, reached: (due: Date) => boolean): number {
  let k = Math.max(1, s.near(day));
  while (isStorable(s.at(k)) && !reached(s.at(k))) k++;
  return k;
}

/** The first cycle not over at `now`: a timed one still ahead, a whole-day one today or later. */
function firstOpenCycle(s: Series, now: Date): number {
  const today = toZoned(now, s.zone);
  return firstCycle(s, today, (due) =>
    s.hasTime ? due.getTime() > now.getTime() : dayDiff(today, toZoned(due, s.tz)) >= 0,
  );
}

/** Within what the database can hold (year 9999). */
const isStorable = (d: Date) => Number.isFinite(d.getTime()) && d.getUTCFullYear() <= 9999;

/** Is this date past the end of the series (`repeatUntil`, the project deadline, or the end of time)? */
function isPastEnd(task: Repeating, due: Date, s: Series, deadline: Deadline | null): boolean {
  if (!isStorable(due)) return true;
  if (task.repeatUntil && dayDiff(dayOf(new Date(task.repeatUntil), false, s.zone), toZoned(due, s.tz)) > 0)
    return true;
  return !!deadline && exceedsDeadline(due, s.hasTime, deadline, s.zone);
}

function occurrence(task: Repeating, s: Series, dueDate: Date): NextOccurrence {
  const shiftDays = task.dueDate ? dayDiff(s.base, toZoned(dueDate, s.tz)) : null;
  const out: NextOccurrence = {
    dueDate,
    shiftDays,
    repeatZone: s.zone,
    // A series without a due date starts at its first cycle.
    repeatAnchor: anchorText(task.dueDate ? s.anchor : toZoned(dueDate, s.tz)),
  };
  if (task.startDate && shiftDays !== null) {
    out.startDate = shiftByDays(new Date(task.startDate), shiftDays, dateZone(task.startHasTime, s.zone));
  }
  return out;
}

/**
 * When a repeating task is due next if it is completed at `now`. Dates are calendar dates in the series' own zone
 * (`repeatZone`; `timeZone` when it has none yet), whoever completes it, and the time of day is kept across
 * daylight-saving changes. Cycles that are over by now are skipped (finishing a task late does not leave the next
 * one already overdue); a whole-day cycle is over only once its day has ended.
 *
 * `repeatAfter` is N, and what it counts depends on the mode:
 * - DEFAULT: N days after the due date.
 * - MONTHLY: N calendar months on, on the anchor's day of the month (clamped in shorter months).
 * - MONTH_END: the last day of the month, N months on.
 * - MONTHLY_WEEKDAY: the anchor's weekday position in the month, N months on ("second Tuesday", "last Friday").
 * - WEEKLY: every N weeks on `repeatWeekdays`, weeks counted from the one the due date is in.
 * - FROM_CURRENT_DATE: N days after completion.
 * A task without a due date is counted from `now`. Returns null for a task that does not repeat, whose next
 * date would be out of range, or that would fall after `repeatUntil` or after the project `deadline` it lives under.
 */
export function nextOccurrence(
  task: Repeating,
  now: Date,
  timeZone = 'UTC',
  deadline: Deadline | null = null,
): NextOccurrence | null {
  if (!isRecurring(task)) return null;
  const s = seriesOf(task, now, timeZone);
  const next = s.at(firstOpenCycle(s, now));
  return isPastEnd(task, next, s, deadline) ? null : occurrence(task, s, next);
}

/**
 * The future cycles of a repeating task that fall in `[from, to]`, for calendars, as they will be if the current one
 * is completed now (or when due, if that is later): cycles already over are skipped exactly as completing skips them.
 * The task's own current due date is not included (it is the real task). `repeatCount` (occurrences left, this one
 * included) caps the series, and so do `repeatUntil` and the project `deadline`. At most `max` dates are returned;
 * the work depends on that number only, never on how old the task or how far away the window is.
 */
export function occurrencesBetween(
  task: Repeating,
  from: Date,
  to: Date,
  timeZone = 'UTC',
  max = 400,
  deadline: Deadline | null = null,
  now = new Date(),
): NextOccurrence[] {
  if (!isRecurring(task) || !task.dueDate) return [];
  const s = seriesOf(task, now, timeZone, true);
  const first = firstOpenCycle(s, now);
  const last = typeof task.repeatCount === 'number' ? first + task.repeatCount - 2 : Infinity;
  const out: NextOccurrence[] = [];
  // Whole days are looked up by the days of the reader's calendar, not by its instants.
  const [lower, upper] = s.hasTime ? [from, to] : [clockAsUtc(from, timeZone), clockAsUtc(to, timeZone)];
  const start = firstCycle(s, toZoned(lower, s.tz), (due) => due.getTime() >= lower.getTime());
  for (let k = Math.max(first, start); k <= last && out.length < max; k++) {
    const due = s.at(k);
    if (isPastEnd(task, due, s, deadline) || due.getTime() > upper.getTime()) break;
    out.push(occurrence(task, s, due));
  }
  return out;
}

/** Was the cycle due then finished in time: by its time of day, or for a whole-day task by the end of its day? */
export function isOnTime(
  task: Pick<Repeating, 'dueDate' | 'dueHasTime' | 'repeatZone'>,
  completedAt: Date,
  timeZone: string,
): boolean {
  if (!task.dueDate) return true;
  const due = new Date(task.dueDate);
  if (task.dueHasTime) return completedAt.getTime() <= due.getTime();
  const zone = safeTimeZone(task.repeatZone || timeZone);
  return dayDiff(dayOf(due, false, zone), toZoned(completedAt, zone)) <= 0;
}

/**
 * The series fields to save with a change made by hand (never settable through the API). Whoever sets the date of a
 * repeating task, or makes it repeat, sets the zone it is counted in; a different kind of rule starts a new anchor.
 */
export function seriesFields(existing: Repeating | null, change: Partial<Node>, timeZone: string): Partial<Node> {
  const after = change.repeatAfter !== undefined ? change.repeatAfter : existing?.repeatAfter;
  if (!after || (existing?.type ?? change.type) !== NodeType.TASK) return {};
  const time = (d: Date | null | undefined) => (d ? new Date(d).getTime() : null);
  const moved = change.dueDate !== undefined && time(change.dueDate) !== time(existing?.dueDate);
  const newMode = change.repeatMode !== undefined && (change.repeatMode ?? null) !== (existing?.repeatMode ?? null);
  return {
    ...(moved || !existing?.repeatAfter || !existing.repeatZone ? { repeatZone: safeTimeZone(timeZone) } : {}),
    ...(existing && (newMode || !existing.repeatAfter) ? { repeatAnchor: null } : {}),
  };
}

/**
 * The changes to apply when `change` is saved over `existing`, if that completes a repeating task:
 * the task goes back to open with no progress, its dates move on and its occurrence counter goes down.
 * Null when the task is simply done: it does not repeat, or this was the last occurrence
 * (`repeatCount` used up, or the next date would fall after `repeatUntil` or after the project `deadline`).
 */
export function recurrenceOnCompletion(
  existing: Repeating,
  change: Partial<Node>,
  now: Date = new Date(),
  timeZone = 'UTC',
  deadline: Deadline | null = null,
): (Partial<Node> & { shiftDays: number | null }) | null {
  if (change.status !== NodeStatus.DONE || existing.status === NodeStatus.DONE) return null;
  const pick = <K extends keyof Repeating>(key: K): Repeating[K] =>
    (change[key as keyof Node] !== undefined ? change[key as keyof Node] : existing[key]) as Repeating[K];
  const merged: Repeating = {
    type: existing.type,
    status: existing.status,
    dueDate: pick('dueDate'),
    startDate: pick('startDate'),
    repeatMode: pick('repeatMode'),
    repeatAfter: pick('repeatAfter'),
    repeatWeekdays: pick('repeatWeekdays'),
    repeatUntil: pick('repeatUntil'),
    repeatCount: pick('repeatCount'),
    dueHasTime: pick('dueHasTime'),
    startHasTime: pick('startHasTime'),
    repeatZone: pick('repeatZone'),
    repeatAnchor: pick('repeatAnchor'),
  };
  if (typeof merged.repeatCount === 'number' && merged.repeatCount <= 1) return null;
  const next = nextOccurrence(merged, now, timeZone, deadline);
  if (!next) return null;
  return {
    ...change,
    status: NodeStatus.OPEN,
    percentDone: 0,
    dueDate: next.dueDate,
    ...(next.startDate ? { startDate: next.startDate } : {}),
    ...(typeof merged.repeatCount === 'number' ? { repeatCount: merged.repeatCount - 1 } : {}),
    repeatZone: next.repeatZone,
    repeatAnchor: next.repeatAnchor,
    shiftDays: next.shiftDays,
  };
}
