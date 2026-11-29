import { buildCalendar, escapeText, foldLine } from '../ical';

describe('ical', () => {
  it('escapes text values', () => {
    expect(escapeText('a\\b; c, d\ne')).toBe('a\\\\b\\; c\\, d\\ne');
  });

  it('folds long lines at 75 octets without splitting a character', () => {
    const line = 'SUMMARY:' + 'ž'.repeat(60);
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    expect(Buffer.byteLength(parts[0], 'utf8')).toBeLessThanOrEqual(75);
    for (const p of parts.slice(1)) {
      expect(p.startsWith(' ')).toBe(true);
      expect(Buffer.byteLength(p, 'utf8')).toBeLessThanOrEqual(75);
    }
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(line);
    expect(foldLine('short')).toBe('short');
  });

  it('writes all-day events with an exclusive end, CRLF line endings', () => {
    const ics = buildCalendar(
      'My tasks',
      [
        {
          uid: 'task-1@noagenda',
          summary: 'Pay rent, now',
          start: { year: 2026, month: 12, day: 31 },
          end: { year: 2026, month: 12, day: 31 },
          description: 'Line 1\nLine 2',
          url: 'https://example.com/tasks/1',
          lastModified: new Date('2026-11-01T08:00:00Z'),
        },
      ],
      new Date('2026-11-29T10:20:30.456Z'),
    );
    expect(ics).toBe(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//NOAgenda//Calendar feed//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'X-WR-CALNAME:My tasks',
        'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
        'X-PUBLISHED-TTL:PT1H',
        'BEGIN:VEVENT',
        'UID:task-1@noagenda',
        'DTSTAMP:20261129T102030Z',
        'DTSTART;VALUE=DATE:20261231',
        'DTEND;VALUE=DATE:20270101',
        'SUMMARY:Pay rent\\, now',
        'TRANSP:TRANSPARENT',
        'DESCRIPTION:Line 1\\nLine 2',
        'URL:https://example.com/tasks/1',
        'LAST-MODIFIED:20261101T080000Z',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    );
  });

  it('writes a timed event in UTC', () => {
    const ics = buildCalendar(
      'C',
      [
        {
          uid: 'u',
          summary: 'Call',
          startAt: new Date('2026-12-05T13:00:00Z'),
          endAt: new Date('2026-12-05T13:30:00Z'),
        },
      ],
      new Date('2026-11-29T10:00:00Z'),
    );
    expect(ics).toContain('DTSTART:20261205T130000Z\r\nDTEND:20261205T133000Z\r\n');
    expect(ics).not.toContain('VALUE=DATE');
  });
});
