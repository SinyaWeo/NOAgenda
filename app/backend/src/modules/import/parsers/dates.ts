import { isSaneYear } from '../../../common/is-sane-date';
import { fromZoned } from '../../../common/zoned-time';

/** The date, or null when it is invalid or in an absurd year. */
export function saneDate(d: Date): Date | null {
  const year = d.getUTCFullYear();
  return isSaneYear(year) ? d : null;
}

/**
 * A date from an export. A full timestamp ("2026-12-05T09:00:00Z") is taken as is (without an offset it is read in the user's zone); a bare day
 * ("2026-12-05", "5.12.2026", "12/05/2026" read as month/day) becomes noon of that day in the user's zone,
 * like the app's date pickers store it. Anything else gives null.
 */
export function parseExportDate(value: unknown, timeZone: string): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const v = value.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (m) return noon(+m[1], +m[2], +m[3], timeZone);
  m = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})$/.exec(v);
  if (m) return noon(+m[3], +m[2], +m[1], timeZone);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) return noon(+m[3], +m[1], +m[2], timeZone);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
    // Vikunja writes "0001-01-01T00:00:00Z" for "no date".
    if (/(Z|[+-]\d{2}:?\d{2})$/i.test(v)) return saneDate(new Date(v));
    // Without an offset it is the user's own clock, not the server's.
    const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(v);
    if (!local) return null;
    const [year, month, day, hour, minute, second] = local.slice(1).map((p) => Number(p ?? 0));
    if (hour > 23 || minute > 59 || second > 59 || !noon(year, month, day, timeZone)) return null;
    return fromZoned({ year, month, day, hour, minute, second, ms: 0 }, timeZone);
  }
  return null;
}

/** Did the export give a time of day ("2026-12-05T09:00:00Z"), rather than a bare day? */
export function exportHasTime(value: unknown): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value.trim());
}

function noon(year: number, month: number, day: number, timeZone: string): Date | null {
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  if (!saneDate(probe)) return null;
  return fromZoned({ year, month, day, hour: 12, minute: 0, second: 0, ms: 0 }, timeZone);
}
