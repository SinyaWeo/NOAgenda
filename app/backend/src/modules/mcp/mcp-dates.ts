import { fromZoned, toZoned } from '../../common/zoned-time';

/**
 * Dates as agents read and write them, always in the user's time zone: "2027-03-05" is a whole day,
 * "2027-03-05T14:30" a time on that day. Agents never see the noon a whole day is stored as.
 */
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d)?$/;

export interface ParsedDate {
  iso: string;
  hasTime: boolean;
}

/** Where in the day a date without a time lands: noon is how the app stores it, the others bound a search. */
type WholeDayAs = 'noon' | 'start' | 'end';

/** Null when the text is not a real calendar date. */
export function parseLocalDate(text: string, timeZone: string, wholeDay: WholeDayAs = 'noon'): ParsedDate | null {
  if (!DATE_PATTERN.test(text)) return null;
  const [date, time] = text.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  const clock = time ?? { noon: '12:00', start: '00:00', end: '23:59' }[wholeDay];
  const [hour, minute] = clock.split(':').map(Number);
  const toEnd = time === undefined && wholeDay === 'end';
  const at = fromZoned({ year, month, day, hour, minute, second: toEnd ? 59 : 0, ms: toEnd ? 999 : 0 }, timeZone);
  return Number.isNaN(at.getTime()) ? null : { iso: at.toISOString(), hasTime: time !== undefined };
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export function formatLocalDate(
  value: string | Date | null | undefined,
  hasTime: boolean | undefined,
  timeZone: string,
): string | null {
  if (!value) return null;
  const z = toZoned(new Date(value), timeZone);
  const date = `${pad(z.year, 4)}-${pad(z.month)}-${pad(z.day)}`;
  return hasTime ? `${date}T${pad(z.hour)}:${pad(z.minute)}` : date;
}
