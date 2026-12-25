import { isSaneYear } from '../../../common/is-sane-date';
import { wholeDay } from '../../../common/whole-day';
import { fromZoned } from '../../../common/zoned-time';

/** The date, or null when it is invalid or in an absurd year. */
export function saneDate(d: Date): Date | null {
  const year = d.getUTCFullYear();
  return isSaneYear(year) ? d : null;
}

const SLASHES = /^(\d{1,2})\/(\d{1,2})\/\d{4}(?:\s|$)/;
/** A day, and maybe a time of day after it: "2026-12-05 14:00", "5.12.2026 9:30:00", "12/05/2026 2:00 PM". */
const DAY_AND_TIME =
  /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})|(\d{1,2})\/(\d{1,2})\/(\d{4}))(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s?([ap])\.?m\.?)?)?$/i;

/** The same day in the forms only `rewriteDay` reads: 05/12/27, 05-12-2027. */
const TWO_NUMBERS = /^(\d{1,2})(?:\/(\d{1,2})\/(?:\d{4}|\d{2})|-(\d{1,2})-\d{4})(?![\d:])/;

/** What comes first in dates like 05/12/2027 ('day' or 'month'), told by those that can be read only one way. */
export function slashOrder(values: string[]): 'day' | 'month' | null {
  let days = 0;
  let months = 0;
  for (const v of values) {
    const m = TWO_NUMBERS.exec(v.trim());
    if (m && +m[1] > 12) days++;
    else if (m && +(m[2] ?? m[3]) > 12) months++;
  }
  return days === months ? null : days > months ? 'day' : 'month';
}

/** A date with slashes that reads as two different days, depending on what comes first. */
export function isAmbiguousDate(value: string): boolean {
  const m = SLASHES.exec(value.trim());
  return !!m && +m[1] <= 12 && +m[2] <= 12 && +m[1] !== +m[2];
}

interface DayAndTime {
  day: { year: number; month: number; day: number };
  time: { hour: number; minute: number; second: number } | null;
}

/** The parts of a `DAY_AND_TIME` text. Midnight is how spreadsheets write a day without a time, so it is none. */
function readDayAndTime(text: string, dayFirst: boolean): DayAndTime | null {
  const m = DAY_AND_TIME.exec(text);
  if (!m) return null;
  const n = (i: number) => Number(m[i]);
  let day: DayAndTime['day'];
  if (m[1]) day = { year: n(1), month: n(2), day: n(3) };
  else if (m[4]) day = { year: n(6), month: n(5), day: n(4) };
  else day = dayFirst ? { year: n(9), month: n(8), day: n(7) } : { year: n(9), month: n(7), day: n(8) };
  if (!m[10]) return { day, time: null };
  let hour = n(10);
  if (m[13]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[13].toLowerCase() === 'p' ? 12 : 0);
  }
  const time = { hour, minute: n(11), second: Number(m[12] ?? 0) };
  if (time.hour > 23 || time.minute > 59 || time.second > 59) return null;
  return { day, time: time.hour || time.minute || time.second ? time : null };
}

/**
 * A date from an export. A full timestamp ("2026-12-05T09:00:00Z") is taken as is (without an offset it is read in the
 * user's zone, like "5.12.2026 14:00"); a bare day ("2026-12-05", "5.12.2026", "12/05/2026" read as month/day unless
 * `dayFirst`) is that whole day (`wholeDay`). Anything else gives null.
 */
export function parseExportDate(value: unknown, timeZone: string, dayFirst = false): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const v = value.trim();
  const written = readDayAndTime(v, dayFirst);
  if (written) {
    const { year, month, day } = written.day;
    const whole = bareDay(year, month, day);
    if (!whole || !written.time) return whole;
    return fromZoned({ ...written.day, ...written.time, ms: 0 }, timeZone);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
    // Vikunja writes "0001-01-01T00:00:00Z" for "no date".
    if (/(Z|[+-]\d{2}:?\d{2})$/i.test(v)) return saneDate(new Date(v));
    // Without an offset it is the user's own clock, not the server's.
    const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(v);
    if (!local) return null;
    const [year, month, day, hour, minute, second] = local.slice(1).map((p) => Number(p ?? 0));
    if (hour > 23 || minute > 59 || second > 59 || !bareDay(year, month, day)) return null;
    return fromZoned({ year, month, day, hour, minute, second, ms: 0 }, timeZone);
  }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = `(${MONTHS.join('|')})[a-z]*\\.?`;
/** "Saturday, " or "Sat " in front of a day. */
const WEEKDAY = /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i;
/**
 * What may follow a day: the end, or a time with its zone ("9:30 AM", "14:00:00 GMT", "14:00+01:00", "14:00:00.123+00",
 * "14:00:00 +0000 UTC"). Of a zone that only has a name ("EST") the day is enough.
 */
const TIME_AFTER =
  /^(?:(?:,?\s+(?:at\s+)?|t)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:\s?([ap])\.?m\.?)?(?:\s?(z|gmt|utc|[+-]\d{2}(?::?\d{2})?))?(?:\s\(?([a-z]{2,4}t|utc|gmt|msk)\)?)?)?$/i;
/** Days as other tools write them, and where the year, month and day are. Two numbers with slashes or dashes: see `dayFirst`. */
const OTHER_DAYS: { pattern: RegExp; parts: readonly [number, number, number] | null }[] = [
  { pattern: /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/, parts: [1, 2, 3] },
  { pattern: new RegExp(`^${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`, 'i'), parts: [3, 1, 2] },
  { pattern: new RegExp(`^(\\d{1,2})[\\s-]${MONTH}[\\s,-]\\s?(\\d{4}|\\d{2})(?!\\d|:)`, 'i'), parts: [3, 2, 1] },
  { pattern: /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?!\d|:)/, parts: [3, 2, 1] },
  { pattern: /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d|:)/, parts: null },
  { pattern: /^(\d{1,2})-(\d{1,2})-(\d{4})/, parts: null },
];

/**
 * A day written in some other way ("5-Dec-26", "05.12.26", "12/5/26", "Sat, 05 Dec 2026 14:00:00 GMT"), in a form that
 * `parseExportDate` reads; null when it is none.
 */
export function rewriteDay(value: string, dayFirst: boolean): string | null {
  const text = value.trim().replace(WEEKDAY, '');
  for (const { pattern, parts } of OTHER_DAYS) {
    const m = pattern.exec(text);
    const after = m && TIME_AFTER.exec(text.slice(m[0].length));
    if (!m || !after) continue;
    const [y, mo, d] = (parts ?? (dayFirst ? [3, 2, 1] : [3, 1, 2])).map((i) => m[i]);
    const named = MONTHS.indexOf(mo.toLowerCase()) + 1;
    const two = (v: string | number) => String(v).padStart(2, '0');
    const day = `${y.length === 2 ? `20${y}` : y}-${two(named || mo)}-${two(d)}`;
    if (!after[1]) return day;
    const [, hour, minute, second = '00', half, zone, zoneName] = after;
    if (!zone && zoneName) return day;
    if (!zone) return `${day} ${hour}:${minute}:${second}${half ? ` ${half}m` : ''}`;
    if (half) return day;
    return `${day}T${two(hour)}:${minute}:${second}${/\d/.test(zone) ? (zone.length === 3 ? `${zone}:00` : zone) : 'Z'}`;
  }
  return null;
}

/** Did the export give a time of day ("2026-12-05T09:00:00Z", "5.12.2026 14:00"), rather than a bare day? */
export function exportHasTime(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) || !!readDayAndTime(v, false)?.time;
}

function bareDay(year: number, month: number, day: number): Date | null {
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return saneDate(probe) && wholeDay({ year, month, day });
}
