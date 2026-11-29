import { dayDiff, fromZoned, safeTimeZone, toZoned } from './zoned-time';

/**
 * A project's due date as a deadline for what is inside it. Without a time of day it is a whole day
 * (stored as its noon in the user's zone) and lasts until that day ends.
 */
export interface Deadline {
  date: Date;
  hasTime: boolean;
}

/** The last moment a deadline still allows: the instant itself, or the end of its day in `timeZone`. */
export function deadlineEnd(deadline: Deadline, timeZone: string): Date {
  if (deadline.hasTime) return deadline.date;
  const tz = safeTimeZone(timeZone);
  return fromZoned({ ...toZoned(deadline.date, tz), hour: 23, minute: 59, second: 59, ms: 999 }, tz);
}

/**
 * Is a due date past the deadline? Two timed values compare as instants; otherwise by calendar day in
 * `timeZone` (a whole-day task is due all day, and a timed task meets a whole-day deadline until that day ends).
 */
export function exceedsDeadline(due: Date, dueHasTime: boolean, deadline: Deadline, timeZone: string): boolean {
  if (dueHasTime && deadline.hasTime) return due.getTime() > deadline.date.getTime();
  const tz = safeTimeZone(timeZone);
  return dayDiff(toZoned(deadline.date, tz), toZoned(due, tz)) > 0;
}

/** The strictest of several deadlines (the one that ends first), or null when there is none. */
export function earliestDeadline<T extends Deadline>(deadlines: (T | null | undefined)[], timeZone: string): T | null {
  let best: T | null = null;
  for (const d of deadlines) {
    if (!d) continue;
    if (!best || deadlineEnd(d, timeZone).getTime() < deadlineEnd(best, timeZone).getTime()) best = d;
  }
  return best;
}
