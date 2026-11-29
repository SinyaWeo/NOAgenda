import { deadlineEnd, earliestDeadline, exceedsDeadline } from '../deadline';

const day = (iso: string) => ({ date: new Date(iso), hasTime: false });
const at = (iso: string) => ({ date: new Date(iso), hasTime: true });

describe('exceedsDeadline', () => {
  // A whole-day deadline on 10 Jan in Prague (stored as its noon there).
  const wholeDay = day('2030-01-10T11:00:00Z');

  it('a whole-day task is fine on the deadline day and late the day after', () => {
    expect(exceedsDeadline(new Date('2030-01-10T11:00:00Z'), false, wholeDay, 'Europe/Prague')).toBe(false);
    expect(exceedsDeadline(new Date('2030-01-11T11:00:00Z'), false, wholeDay, 'Europe/Prague')).toBe(true);
  });

  it('a timed task meets a whole-day deadline until that day ends in the user zone', () => {
    expect(exceedsDeadline(new Date('2030-01-10T22:30:00Z'), true, wholeDay, 'Europe/Prague')).toBe(false); // 23:30 local
    expect(exceedsDeadline(new Date('2030-01-10T23:30:00Z'), true, wholeDay, 'Europe/Prague')).toBe(true); // 00:30 next day
  });

  it('two timed values compare as instants', () => {
    const deadline = at('2030-01-10T15:00:00Z');
    expect(exceedsDeadline(new Date('2030-01-10T15:00:00Z'), true, deadline, 'UTC')).toBe(false);
    expect(exceedsDeadline(new Date('2030-01-10T15:01:00Z'), true, deadline, 'UTC')).toBe(true);
  });

  it('a whole-day task on the day of a timed deadline is not late (only a later day is)', () => {
    const deadline = at('2030-01-10T09:00:00Z');
    expect(exceedsDeadline(new Date('2030-01-10T12:00:00Z'), false, deadline, 'UTC')).toBe(false);
    expect(exceedsDeadline(new Date('2030-01-11T12:00:00Z'), false, deadline, 'UTC')).toBe(true);
  });

  it('counts days across a clock change', () => {
    // 30 Mar 2030 is the night Prague moves to summer time.
    const deadline = day('2030-03-31T10:00:00Z');
    expect(exceedsDeadline(new Date('2030-03-31T21:59:00Z'), true, deadline, 'Europe/Prague')).toBe(false); // 23:59 CEST
    expect(exceedsDeadline(new Date('2030-03-31T22:00:00Z'), true, deadline, 'Europe/Prague')).toBe(true);
  });
});

describe('earliestDeadline', () => {
  it('picks the one that ends first; a timed deadline beats the same whole day', () => {
    const a = day('2030-01-10T12:00:00Z');
    const b = at('2030-01-10T15:00:00Z');
    const c = day('2030-01-12T12:00:00Z');
    expect(earliestDeadline([c, a, null, b], 'UTC')).toBe(b);
    expect(earliestDeadline([c, a], 'UTC')).toBe(a);
    expect(earliestDeadline([null, undefined], 'UTC')).toBeNull();
  });

  it('deadlineEnd: a whole day lasts until its last millisecond', () => {
    expect(deadlineEnd(day('2030-01-10T12:00:00Z'), 'UTC').toISOString()).toBe('2030-01-10T23:59:59.999Z');
  });
});
