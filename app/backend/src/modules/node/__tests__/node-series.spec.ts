import { isOnTime, nextOccurrence, seriesFields } from '../node-recurrence';
import type { Node } from '../node.entity';
import { NodeStatus, NodeType, RepeatMode } from '../node.entity';

const d = (s: string) => new Date(s);
const PRAGUE = 'Europe/Prague';
const task = (over: Record<string, unknown> = {}) =>
  ({
    type: NodeType.TASK,
    status: NodeStatus.OPEN,
    dueDate: d('2027-01-31T12:00:00Z'),
    dueHasTime: false,
    startDate: null,
    repeatMode: RepeatMode.MONTHLY,
    repeatAfter: 1,
    ...over,
  }) as unknown as Node;

/** Complete the task `n` times, each on its due date, as the service stores it; the due days in between. */
function complete(t: Node, n: number, zone = 'UTC'): string[] {
  const out: string[] = [];
  let current = t;
  for (let i = 0; i < n; i++) {
    const next = nextOccurrence(current, new Date(current.dueDate as Date), zone);
    current = { ...current, ...next } as Node;
    out.push((current.dueDate as Date).toISOString().slice(0, 16));
  }
  return out;
}
const days = (list: string[]) => list.map((s) => s.slice(0, 10));

describe('a series keeps the day it started on', () => {
  it('the 31st comes back after a shorter month', () => {
    expect(days(complete(task(), 4))).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  });
  it('29 February comes back in the next leap year', () => {
    const t = task({ repeatAfter: 12, dueDate: d('2028-02-29T12:00:00Z') });
    expect(days(complete(t, 4))).toEqual(['2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });
  it('"last Friday" stays the last one', () => {
    const t = task({ repeatMode: RepeatMode.MONTHLY_WEEKDAY, dueDate: d('2027-01-29T12:00:00Z') });
    expect(days(complete(t, 6))).toEqual([
      '2027-02-26',
      '2027-03-26',
      '2027-04-30',
      '2027-05-28',
      '2027-06-25',
      '2027-07-30',
    ]);
  });
  it('a time skipped by a clock change comes back the day after', () => {
    const t = task({ repeatMode: RepeatMode.DEFAULT, dueHasTime: true, dueDate: d('2027-03-27T01:30:00Z') }); // 02:30
    expect(complete(t, 2, PRAGUE)).toEqual(['2027-03-28T01:30', '2027-03-29T00:30']); // 03:30 CEST, then 02:30 CEST
  });
  it('a date moved by hand to another day starts the series anew', () => {
    const moved = task({ dueDate: d('2027-04-15T12:00:00Z'), repeatAnchor: '2027-01-31T12:00', repeatZone: 'UTC' });
    expect(days(complete(moved, 2))).toEqual(['2027-05-15', '2027-06-15']);
  });
  it('a damaged anchor is ignored', () => {
    expect(days(complete(task({ repeatAnchor: 'x' }), 1))).toEqual(['2027-02-28']);
  });
});

describe('the zone of the series', () => {
  const monday = task({
    repeatMode: RepeatMode.WEEKLY,
    repeatWeekdays: '1',
    dueHasTime: true,
    dueDate: d('2027-01-11T07:00:00Z'), // Monday 08:00 in Prague, still Sunday in Honolulu
    repeatZone: PRAGUE,
  });
  it('counts, not that of whoever completes it', () => {
    expect(nextOccurrence(monday, d('2027-01-11T07:30:00Z'), 'Pacific/Honolulu')?.dueDate).toEqual(
      d('2027-01-18T07:00:00Z'),
    );
  });
  it('is that of whoever sets the date or makes the task repeat, and nothing else changes it', () => {
    const hnl = 'Pacific/Honolulu';
    expect(seriesFields(monday, { title: 'x' }, hnl)).toEqual({});
    expect(seriesFields(monday, { dueDate: monday.dueDate, repeatCount: 3 }, hnl)).toEqual({});
    expect(seriesFields(monday, { dueDate: d('2027-01-12T07:00:00Z') }, hnl)).toEqual({ repeatZone: hnl });
    expect(seriesFields(task({ repeatAfter: null }), { repeatAfter: 1 }, hnl)).toEqual({
      repeatZone: hnl,
      repeatAnchor: null,
    });
    expect(seriesFields(null, { type: NodeType.TASK, repeatAfter: 1 }, hnl)).toEqual({ repeatZone: hnl });
    expect(seriesFields(task({ repeatAfter: null }), { dueDate: monday.dueDate }, hnl)).toEqual({});
  });
  it('another kind of rule starts from the current date', () => {
    const t = task({ repeatZone: PRAGUE, repeatAnchor: '2027-01-31T12:00' });
    expect(seriesFields(t, { repeatMode: RepeatMode.MONTHLY_WEEKDAY }, PRAGUE)).toEqual({ repeatAnchor: null });
  });
});

describe('whole-day tasks are due until the day ends', () => {
  const daily = task({ repeatMode: RepeatMode.DEFAULT, dueDate: d('2027-05-09T12:00:00Z') });
  it.each(['2027-05-10T08:00:00Z', '2027-05-10T12:00:00Z', '2027-05-10T21:00:00Z'])(
    'an overdue one completed at %s is due today',
    (now) => expect(nextOccurrence(daily, d(now), PRAGUE)?.dueDate).toEqual(d('2027-05-10T12:00:00Z')),
  );
  it('and tomorrow once today is over', () => {
    expect(nextOccurrence(daily, d('2027-05-10T22:30:00Z'), PRAGUE)?.dueDate).toEqual(d('2027-05-11T12:00:00Z'));
  });
  it('one completed on its day goes to the next', () => {
    expect(nextOccurrence(daily, d('2027-05-09T06:00:00Z'), PRAGUE)?.dueDate).toEqual(d('2027-05-10T12:00:00Z'));
  });
});

it('the start date keeps its time of day across a clock change', () => {
  const t = task({
    repeatMode: RepeatMode.DEFAULT,
    dueHasTime: true,
    dueDate: d('2027-03-27T09:00:00Z'), // 10:00 CET
    startHasTime: true,
    startDate: d('2027-03-26T08:00:00Z'), // 09:00 CET the day before
  });
  const next = nextOccurrence({ ...t, repeatAfter: 2 } as Node, d('2027-03-27T09:00:00Z'), PRAGUE);
  expect(next?.dueDate).toEqual(d('2027-03-29T08:00:00Z')); // 10:00 CEST
  expect(next?.startDate).toEqual(d('2027-03-28T07:00:00Z')); // 09:00 CEST
});

describe('isOnTime', () => {
  const on = (due: string, dueHasTime: boolean, done: string) =>
    isOnTime({ dueDate: d(due), dueHasTime, repeatZone: PRAGUE }, d(done), 'UTC');
  it('a timed task by its time, a whole-day one by the end of its day in the series zone', () => {
    expect(on('2027-05-10T18:00:00Z', true, '2027-05-10T18:00:00Z')).toBe(true);
    expect(on('2027-05-10T18:00:00Z', true, '2027-05-11T05:00:00Z')).toBe(false);
    expect(on('2027-05-10T12:00:00Z', false, '2027-05-10T21:59:00Z')).toBe(true);
    expect(on('2027-05-10T12:00:00Z', false, '2027-05-10T22:01:00Z')).toBe(false);
    expect(isOnTime({ dueDate: undefined, dueHasTime: false }, d('2027-05-10T10:00:00Z'), 'UTC')).toBe(true);
  });
});
