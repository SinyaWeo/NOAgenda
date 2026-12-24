import { nextOccurrence, occurrencesBetween as between } from '../node-recurrence';
import type { Node } from '../node.entity';
import { NodeStatus, NodeType, RepeatMode } from '../node.entity';

const d = (s: string) => new Date(s);
const task = (over: Record<string, unknown> = {}) =>
  ({
    type: NodeType.TASK,
    status: NodeStatus.OPEN,
    dueDate: d('2026-03-10T09:00:00Z'),
    startDate: null,
    repeatMode: RepeatMode.DEFAULT,
    repeatAfter: 7,
    dueHasTime: true,
    ...over,
  }) as unknown as Node;
const days = (list: { dueDate: Date }[]) => list.map((o) => o.dueDate.toISOString().slice(0, 10));
const FROM = d('2026-03-01T00:00:00Z');
const TO = d('2026-04-15T00:00:00Z');
/** Seen on 1 January 2026, before anything here is due, unless a test says otherwise. */
const occurrencesBetween = (t: Node, from: Date, to: Date, tz = 'UTC', max = 400, now = '2026-01-01T00:00:00Z') =>
  between(t, from, to, tz, max, null, d(now));

describe('occurrencesBetween', () => {
  it('default: every N days after the current due date, not the current one', () => {
    expect(days(occurrencesBetween(task(), FROM, TO))).toEqual([
      '2026-03-17',
      '2026-03-24',
      '2026-03-31',
      '2026-04-07',
      '2026-04-14',
    ]);
  });

  it('only returns dates inside the window', () => {
    expect(days(occurrencesBetween(task(), d('2026-03-25T00:00:00Z'), d('2026-04-08T00:00:00Z')))).toEqual([
      '2026-03-31',
      '2026-04-07',
    ]);
  });

  it('monthly counts from the original date (no drift after a clamp)', () => {
    const t = task({ repeatMode: RepeatMode.MONTHLY, repeatAfter: 1, dueDate: d('2026-01-31T09:00:00Z') });
    expect(days(occurrencesBetween(t, d('2026-02-01T00:00:00Z'), d('2026-05-01T00:00:00Z')))).toEqual([
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
  });

  it('month_end lands on the last day of each month', () => {
    const t = task({ repeatMode: RepeatMode.MONTH_END, repeatAfter: 1, dueDate: d('2026-01-31T09:00:00Z') });
    expect(days(occurrencesBetween(t, d('2026-02-01T00:00:00Z'), d('2026-04-30T23:00:00Z')))).toEqual([
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
  });

  it('monthly_weekday keeps "second Tuesday"', () => {
    const t = task({ repeatMode: RepeatMode.MONTHLY_WEEKDAY, repeatAfter: 1, dueDate: d('2026-03-10T09:00:00Z') });
    expect(days(occurrencesBetween(t, FROM, d('2026-06-30T00:00:00Z')))).toEqual([
      '2026-04-14',
      '2026-05-12',
      '2026-06-09',
    ]);
  });

  it('weekly: chosen weekdays, every N weeks', () => {
    // Tue 2026-03-10; Mon+Thu every 2 weeks
    const t = task({ repeatMode: RepeatMode.WEEKLY, repeatAfter: 2, repeatWeekdays: '1,4' });
    expect(days(occurrencesBetween(t, FROM, d('2026-04-10T00:00:00Z')))).toEqual([
      '2026-03-12',
      '2026-03-23',
      '2026-03-26',
      '2026-04-06',
      '2026-04-09',
    ]);
  });

  it('from_current_date projects N days from each previous date', () => {
    const t = task({ repeatMode: RepeatMode.FROM_CURRENT_DATE, repeatAfter: 10 });
    expect(days(occurrencesBetween(t, FROM, TO))).toEqual(['2026-03-20', '2026-03-30', '2026-04-09']);
  });

  it('keeps the local time of day across a clock change', () => {
    // 09:00 in Prague: +01:00 before 2026-03-29, +02:00 after
    const t = task({ repeatAfter: 7, dueDate: d('2026-03-24T08:00:00Z') });
    const out = occurrencesBetween(t, FROM, TO, 'Europe/Prague');
    expect(out[0].dueDate.toISOString()).toBe('2026-03-31T07:00:00.000Z');
  });

  it('stops at repeatUntil', () => {
    expect(days(occurrencesBetween(task({ repeatUntil: d('2026-03-25T00:00:00Z') }), FROM, TO))).toEqual([
      '2026-03-17',
      '2026-03-24',
    ]);
  });

  it('repeatCount counts the current occurrence', () => {
    expect(days(occurrencesBetween(task({ repeatCount: 3 }), FROM, TO))).toEqual(['2026-03-17', '2026-03-24']);
    expect(occurrencesBetween(task({ repeatCount: 1 }), FROM, TO)).toEqual([]);
  });

  it('shifts the start date with the due date', () => {
    const t = task({ startDate: d('2026-03-08T09:00:00Z') });
    expect(occurrencesBetween(t, FROM, TO)[0].startDate).toEqual(d('2026-03-15T09:00:00Z'));
  });

  it('yields nothing without a due date or repetition', () => {
    expect(occurrencesBetween(task({ dueDate: null }), FROM, TO)).toEqual([]);
    expect(occurrencesBetween(task({ repeatAfter: 0 }), FROM, TO)).toEqual([]);
    expect(occurrencesBetween(task({ type: NodeType.PROJECT }), FROM, TO)).toEqual([]);
  });

  it('honours the max guard', () => {
    expect(occurrencesBetween(task({ repeatAfter: 1 }), FROM, d('2027-01-01T00:00:00Z'), 'UTC', 5)).toHaveLength(5);
  });

  it('an overdue task shows no cycles that are over: completing it skips them', () => {
    const t = task({ repeatAfter: 1, dueDate: d('2026-03-01T12:00:00Z'), dueHasTime: false });
    const out = days(occurrencesBetween(t, FROM, d('2026-03-13T00:00:00Z'), 'UTC', 400, '2026-03-10T15:00:00Z'));
    expect(out).toEqual(['2026-03-10', '2026-03-11', '2026-03-12']);
    const limited = days(
      occurrencesBetween({ ...t, repeatCount: 3 } as Node, FROM, TO, 'UTC', 400, '2026-03-10T15:00:00Z'),
    );
    expect(limited).toEqual(['2026-03-10', '2026-03-11']); // three left, the overdue one included
  });

  it('an old task or a far window costs no more than a new one', () => {
    for (const repeatMode of Object.values(RepeatMode)) {
      const t = task({ repeatMode, repeatAfter: 1, dueDate: d('1900-01-05T12:00:00Z'), repeatWeekdays: null });
      const started = Date.now();
      const out = between(
        t,
        d('2150-01-01T00:00:00Z'),
        d('2150-03-31T00:00:00Z'),
        'Europe/Prague',
        400,
        null,
        d('2026-03-10T00:00:00Z'),
      );
      expect(out.length).toBeGreaterThan(1);
      expect(Date.now() - started).toBeLessThan(500); // stepping through them took up to 9 s
    }
  });

  describe('completing cycle by cycle gives the dates the calendar showed', () => {
    const ZONES = ['Europe/Prague', 'America/New_York', 'Australia/Lord_Howe', 'America/Santiago', 'UTC'];
    it.each(Object.values(RepeatMode))('%s', (repeatMode) => {
      for (const zone of ZONES)
        for (let i = 0; i < 40; i++) {
          // Every day of the month comes up, with a time in the hours clocks change and without one.
          const day = 1 + ((i * 7) % 31);
          const hour = i % 2 ? '12:00' : '02:30';
          const dueDate = d(new Date(Date.UTC(2027, i % 12, day)).toISOString().slice(0, 10) + `T${hour}:00Z`);
          const t = task({
            repeatMode,
            repeatAfter: 1 + (i % 3),
            repeatWeekdays: i % 4 ? '1,3,7' : null,
            dueDate,
            dueHasTime: i % 2 === 0,
          });
          const shown = between(t, dueDate, d('2099-01-01T00:00:00Z'), zone, 14, null, dueDate);
          let current: Node = t;
          for (const o of shown) {
            const next = nextOccurrence(current, new Date(current.dueDate as Date), zone);
            expect(next?.dueDate).toEqual(o.dueDate);
            current = { ...current, ...next } as Node;
          }
        }
    });
  });
});
