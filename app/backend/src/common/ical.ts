/**
 * A minimal RFC 5545 writer for read-only calendar subscriptions: all-day events (a task without a time of
 * day) and timed ones in UTC. Text is escaped, lines are folded at 75 octets without splitting a UTF-8
 * character, and every line ends with CRLF.
 */

/** A calendar day. */
export interface IcalDay {
  year: number;
  month: number; // 1-12
  day: number;
}

interface IcalEventBase {
  uid: string;
  summary: string;
  description?: string | null;
  url?: string | null;
  lastModified?: Date | null;
}

/** All day: from `start` to `end`, both inclusive (the same day for a one-day event). */
export interface IcalAllDayEvent extends IcalEventBase {
  start: IcalDay;
  end: IcalDay;
}

/** At a time: from `startAt` to `endAt`. */
export interface IcalTimedEvent extends IcalEventBase {
  startAt: Date;
  endAt: Date;
}

export type IcalEvent = IcalAllDayEvent | IcalTimedEvent;

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

function date(d: IcalDay): string {
  return `${pad(d.year, 4)}${pad(d.month)}${pad(d.day)}`;
}

function nextDay(d: IcalDay): IcalDay {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + 1));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

function stamp(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** Escape a TEXT value (RFC 5545 3.3.11). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Fold one content line into chunks of at most 75 octets, continuation lines starting with a space. */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    // The first line holds 75 octets; continuation lines 74 plus the leading space.
    const limit = out.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

/** A complete VCALENDAR document. */
export function buildCalendar(name: string, events: IcalEvent[], now: Date): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NOAgenda//Calendar feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${stamp(now)}`,
      ...('startAt' in e
        ? [`DTSTART:${stamp(e.startAt)}`, `DTEND:${stamp(e.endAt)}`]
        : [`DTSTART;VALUE=DATE:${date(e.start)}`, `DTEND;VALUE=DATE:${date(nextDay(e.end))}`]),
      `SUMMARY:${escapeText(e.summary)}`,
      'TRANSP:TRANSPARENT',
    );
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    if (e.lastModified) lines.push(`LAST-MODIFIED:${stamp(e.lastModified)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
