import { addDaysZoned, dayDiff, fromZoned, toZoned, type Zoned } from './zoned-time';

/**
 * Whole days. A date without a time of day is a calendar day, the same one for everybody: it is stored as noon UTC of
 * that day and always read in UTC. Only a date with a time is an instant whose day depends on the reader's zone. What
 * "today" is still depends on the zone, so a whole day is overdue once it has ended where the reader is.
 */

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** A date and whether it has a time of day. */
export interface TaskDate {
  date: Date;
  hasTime: boolean;
}

type Day = Pick<Zoned, 'year' | 'month' | 'day'>;

/** The zone to read a date in: a whole day is the same day everywhere. */
export const dateZone = (hasTime: boolean | null | undefined, timeZone: string): string => (hasTime ? timeZone : 'UTC');

/** The calendar day of a date: its own for a whole day, the one it falls on in `timeZone` for a timed one. */
export const dayOf = (date: Date, hasTime: boolean | null | undefined, timeZone: string): Zoned =>
  toZoned(date, dateZone(hasTime, timeZone));

/** A calendar day as it is stored. */
export const wholeDay = (day: Day): Date => new Date(Date.UTC(day.year, day.month - 1, day.day, 12));

/** Is this instant how a whole day is stored? */
export const isWholeDay = (date: Date): boolean => date.getTime() === wholeDay(toZoned(date, 'UTC')).getTime();

/** A date from a request: "2027-03-05" is that day, anything else the instant it says. */
export const parseDate = (value: string | Date): Date =>
  typeof value === 'string' && DAY_ONLY.test(value) ? new Date(`${value}T12:00:00.000Z`) : new Date(value);

/**
 * The whole day meant by a value of a date without a time: a bare day or noon UTC is taken as it is, any other
 * instant (local noon or midnight, as API clients send) as the day it falls on in the sender's zone.
 */
export function toWholeDay(value: string | Date, timeZone: string): Date {
  const date = parseDate(value);
  return Number.isNaN(date.getTime()) || isWholeDay(date) ? date : wholeDay(toZoned(date, timeZone));
}

/** What the clock in `timeZone` reads at `instant`, as if it were UTC: bounds a search among whole days. */
export function clockAsUtc(instant: Date, timeZone: string): Date {
  const z = toZoned(instant, timeZone);
  return new Date(Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second, z.ms));
}

/** A date for display and history: "2027-03-05" for a whole day, the ISO instant for a timed one. */
export const dateText = (date: Date, hasTime: boolean | null | undefined): string =>
  !hasTime && isWholeDay(date) ? date.toISOString().slice(0, 10) : date.toISOString();

/** Would a task start after it is due? By calendar day; on the same day only when both have a time. */
export function startsAfterDue(start: TaskDate, due: TaskDate, timeZone: string): boolean {
  const days = dayDiff(dayOf(due.date, due.hasTime, timeZone), dayOf(start.date, start.hasTime, timeZone));
  if (days !== 0) return days > 0;
  return start.hasTime && due.hasTime && start.date.getTime() > due.date.getTime();
}

/** `days` calendar days before the day something is due, at `time` ("HH:MM") in `timeZone`. */
export function daysBeforeAt(due: TaskDate, days: number, time: string, timeZone: string): Date {
  const [hour, minute] = time.split(':').map(Number);
  const day = addDaysZoned(dayOf(due.date, due.hasTime, timeZone), -days);
  return fromZoned({ ...day, hour, minute, second: 0, ms: 0 }, timeZone);
}
