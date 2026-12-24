import { clockAsUtc, dateText, dayOf, daysBeforeAt, isWholeDay, parseDate, toWholeDay } from '../whole-day';
import { deadlineEnd, earliestDeadline, exceedsDeadline } from '../deadline';

const d = (s: string) => new Date(s);
const NOON = d('2026-12-24T12:00:00Z');
const PRAGUE = 'Europe/Prague';
const AUCKLAND = 'Pacific/Auckland'; // UTC+13 in December
const HONOLULU = 'Pacific/Honolulu'; // UTC-10
const FAR = ['Pacific/Kiritimati', AUCKLAND, PRAGUE, 'UTC', HONOLULU, 'Pacific/Pago_Pago'];

describe('whole days', () => {
  it.each(FAR)('are the same day in %s', (zone) => {
    expect(dayOf(NOON, false, zone)).toMatchObject({ year: 2026, month: 12, day: 24 });
  });

  it.each(FAR)('a bare day, noon UTC, or local noon and midnight sent from %s all mean that day', (zone) => {
    const localNoon = d(new Date(NOON.getTime() - (clockAsUtc(NOON, zone).getTime() - NOON.getTime())).toISOString());
    expect(toWholeDay('2026-12-24', zone)).toEqual(NOON);
    expect(toWholeDay(NOON, zone)).toEqual(NOON);
    expect(toWholeDay(localNoon.toISOString(), zone)).toEqual(NOON);
    const midnight = new Date(localNoon.getTime() - 11.5 * 3600_000);
    expect(toWholeDay(midnight, zone)).toEqual(NOON);
  });

  it('timed dates stay instants', () => {
    expect(dayOf(NOON, true, AUCKLAND)).toMatchObject({ day: 25, hour: 1 });
    expect(parseDate('2026-12-24T12:00:00+01:00')).toEqual(d('2026-12-24T11:00:00Z'));
    expect(isWholeDay(d('2026-12-24T11:00:00Z'))).toBe(false);
  });

  it('are written as a bare day, timed ones and odd old values as the instant', () => {
    expect(dateText(NOON, false)).toBe('2026-12-24');
    expect(dateText(NOON, true)).toBe('2026-12-24T12:00:00.000Z');
    expect(dateText(d('2026-12-24T11:00:00Z'), false)).toBe('2026-12-24T11:00:00.000Z');
  });
});

describe('a whole-day deadline', () => {
  const deadline = { date: NOON, hasTime: false };
  it('ends with its day where the reader is', () => {
    expect(deadlineEnd(deadline, AUCKLAND)).toEqual(d('2026-12-24T10:59:59.999Z'));
    expect(deadlineEnd(deadline, HONOLULU)).toEqual(d('2026-12-25T09:59:59.999Z'));
  });
  it('is met by a timed task until then, and by a whole-day one on the same day', () => {
    expect(exceedsDeadline(d('2026-12-24T10:30:00Z'), true, deadline, AUCKLAND)).toBe(false);
    expect(exceedsDeadline(d('2026-12-24T11:30:00Z'), true, deadline, AUCKLAND)).toBe(true);
    expect(exceedsDeadline(NOON, false, deadline, AUCKLAND)).toBe(false);
    expect(exceedsDeadline(NOON, false, { date: d('2026-12-24T18:00:00Z'), hasTime: true }, HONOLULU)).toBe(false);
  });
  it('is compared with a timed one by when it ends', () => {
    const evening = { date: d('2026-12-24T10:30:00Z'), hasTime: true };
    expect(earliestDeadline([deadline, evening], AUCKLAND)).toBe(evening);
  });
});

describe('daysBeforeAt', () => {
  it('counts calendar days before the due day in the given zone, at the given local time', () => {
    const due = { date: d('2026-03-10T12:00:00Z'), hasTime: false };
    expect(daysBeforeAt(due, 2, '09:30', PRAGUE).toISOString()).toBe('2026-03-08T08:30:00.000Z');
    // 09:30 on the 8th in Auckland (UTC+13) is still the 7th in UTC.
    expect(daysBeforeAt(due, 2, '09:30', AUCKLAND).toISOString()).toBe('2026-03-07T20:30:00.000Z');
  });

  it('uses the due day as it falls in that zone, across a DST change', () => {
    // 2026-03-30 00:30 in Prague is still 03-29 in UTC; 0 days before at 08:00 Prague (CEST, UTC+2).
    const due = { date: d('2026-03-29T22:30:00Z'), hasTime: true };
    expect(daysBeforeAt(due, 0, '08:00', 'Europe/Prague').toISOString()).toBe('2026-03-30T06:00:00.000Z');
    // One day before lands on the DST day itself, still at 08:00 local.
    expect(daysBeforeAt(due, 1, '08:00', 'Europe/Prague').toISOString()).toBe('2026-03-29T06:00:00.000Z');
  });
});
