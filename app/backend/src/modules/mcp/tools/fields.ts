import { z } from 'zod';
import { NodeStatus, RepeatMode } from '../../node/node.entity';
import { DATE_PATTERN, parseLocalDate } from '../mcp-dates';
import { McpInputError } from '../mcp-tool';

export const id = (what: string) => z.int().min(1).describe(what);

export const status = z.enum(NodeStatus);

export const date = z
  .string()
  .regex(DATE_PATTERN, 'Use YYYY-MM-DD for a whole day or YYYY-MM-DDTHH:MM for a time')
  .describe("YYYY-MM-DD for a whole day, or YYYY-MM-DDTHH:MM for a time, in the user's time zone");

export const priority = z.int().min(0).max(5).describe('0 = none, 1 (lowest) to 5 (highest)');

export const repeat = z
  .strictObject({
    mode: z
      .enum(RepeatMode)
      .describe(
        'default: every N days from the due date; from_current_date: N days after completion; ' +
          'weekly: every N weeks on `weekdays`; monthly: every N months on the same day; ' +
          'monthly_weekday: every N months on the same weekday position (second Tuesday); ' +
          'month_end: every N months on the last day',
      ),
    every: z.int().min(1).max(1000).describe('N in the mode above'),
    weekdays: z
      .array(z.int().min(1).max(7))
      .min(1)
      .max(7)
      .optional()
      .describe('Only for weekly: 1 = Monday to 7 = Sunday'),
    until: date.optional().describe('YYYY-MM-DD, the last possible due date'),
    count: z.int().min(1).max(1000).optional().describe('How many occurrences are left, this one included'),
  })
  .describe('How the task repeats. Completing a repeating task reopens it with the next due date.');

export const page = z.int().min(1).max(10000).default(1);

/** One page of a list the REST API returns whole. */
export function pageOf<T>(all: T[], pageNumber: number, limit: number) {
  const start = (pageNumber - 1) * limit;
  return { items: all.slice(start, start + limit), page: pageNumber, total: all.length };
}

const parsed = (text: string, timeZone: string, wholeDay?: 'noon' | 'start' | 'end') => {
  const value = parseLocalDate(text, timeZone, wholeDay);
  if (!value) throw new McpInputError(`"${text}" is not a valid date`);
  return value;
};

/** The ISO instant of a moment that needs a time of day. */
export function instant(text: string, timeZone: string): string {
  const { iso, hasTime } = parsed(text, timeZone);
  if (!hasTime) throw new McpInputError('Give a time too: YYYY-MM-DDTHH:MM');
  return iso;
}

/** The ISO instant that bounds a search: a whole day counts from its start, or up to its end. */
export const boundary = (text: string | undefined, timeZone: string, wholeDay: 'start' | 'end') =>
  text === undefined ? undefined : parsed(text, timeZone, wholeDay).iso;

export interface DateInput {
  startDate?: string | null;
  dueDate?: string | null;
}

/** The dates as the REST API takes them; null clears one, a missing one stays as it was. */
export function dateFields(input: DateInput, timeZone: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, flag] of [
    ['startDate', 'startHasTime'],
    ['dueDate', 'dueHasTime'],
  ] as const) {
    const value = input[field];
    if (value === undefined) continue;
    const at = value === null ? null : parsed(value, timeZone);
    out[field] = at?.iso ?? null;
    out[flag] = at?.hasTime ?? false;
  }
  return out;
}

/** The repeat rule as the REST API takes it; every field is sent, so a new rule replaces the old one whole. */
export function repeatFields(rule: z.output<typeof repeat> | null | undefined, timeZone: string) {
  if (rule === undefined) return {};
  if (rule?.weekdays && rule.mode !== RepeatMode.WEEKLY) throw new McpInputError('weekdays need the mode weekly');
  return {
    repeatMode: rule?.mode ?? null,
    repeatAfter: rule?.every ?? null,
    repeatWeekdays: rule?.weekdays ? [...new Set(rule.weekdays)].sort().join(',') : null,
    repeatUntil: rule?.until ? parsed(rule.until, timeZone).iso : null,
    repeatCount: rule?.count ?? null,
  };
}
