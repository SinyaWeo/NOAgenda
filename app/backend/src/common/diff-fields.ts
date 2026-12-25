import { dateText, parseDate } from './whole-day';

const IGNORED = new Set([
  'id',
  'createdAt',
  'updatedAt',
  'position',
  'createdBy',
  'ownerId',
  'type',
  'parent',
  'children',
  'inbox',
  'repeatZone',
  'repeatAnchor',
]);
export const MAX_TEXT = 200;

export type FieldChanges = Record<string, { from: unknown; to: unknown }>;

/** Dates (or date strings from the API) compare by instant; null and undefined are the same. */
function comparable(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(value)) {
    const t = parseDate(value).getTime();
    return Number.isNaN(t) ? value : t;
  }
  return value;
}

function shown(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > MAX_TEXT) return value.slice(0, MAX_TEXT) + '…';
  return value;
}

/** Task and project dates, with the flag that says whether they have a time (null: always a whole day). */
const DATE_FLAGS: Record<string, string | null> = {
  dueDate: 'dueHasTime',
  startDate: 'startHasTime',
  repeatUntil: null,
};

/** A date as history shows it: a whole day as "2027-03-05", so nobody reads it in a time zone. */
function shownDate(value: unknown, field: string, row: Record<string, unknown>): unknown {
  const date = value ? parseDate(value as string | Date) : null;
  if (!date || Number.isNaN(date.getTime())) return shown(value);
  const flag = DATE_FLAGS[field];
  return dateText(date, flag !== null && !!row[flag]);
}

/** The fields of `change` that differ from `before`: `{ field: { from, to } }`. Long text is shortened for display only. */
export function diffFields(before: object, change: object): FieldChanges {
  const out: FieldChanges = {};
  const old = before as Record<string, unknown>;
  for (const [key, value] of Object.entries(change as Record<string, unknown>)) {
    if (IGNORED.has(key) || value === undefined) continue;
    // No priority is 0 or null.
    const plain = (v: unknown) => (key === 'priority' && v === 0 ? null : comparable(v));
    const a = plain(old[key]);
    const b = plain(value);
    if (a === b || JSON.stringify(a) === JSON.stringify(b)) continue;
    out[key] =
      key in DATE_FLAGS
        ? { from: shownDate(old[key], key, old), to: shownDate(value, key, { ...old, ...change }) }
        : { from: shown(old[key]), to: shown(value) };
  }
  return out;
}

/**
 * The old values `diffFields` shortened, in full, so a change can be undone exactly (`DomainEvent.undo.before`).
 * Undefined when nothing was shortened.
 */
export function fullOldTexts(before: object, changes: FieldChanges): Record<string, string> | undefined {
  const old = before as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of Object.keys(changes)) {
    const value = old[key];
    if (typeof value === 'string' && value.length > MAX_TEXT) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Whether a stored value is what an activity entry shows as `to` (texts compared as shortened, dates by instant). */
export function matchesShown(current: unknown, shownValue: unknown): boolean {
  const a = comparable(shown(current));
  const b = comparable(shownValue);
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
