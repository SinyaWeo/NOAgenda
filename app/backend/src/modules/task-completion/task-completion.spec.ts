import { streakOf, successRateOf, SUCCESS_WINDOW } from './task-completion.service';

const at = (completed: string, due?: string) => ({
  completedAt: new Date(completed),
  dueDate: due ? new Date(due) : null,
  onTime: null as boolean | null,
});

describe('streakOf', () => {
  it('counts the latest completions made on time, newest first', () => {
    expect(
      streakOf([
        at('2026-03-10T10:00:00Z', '2026-03-10T12:00:00Z'),
        at('2026-03-03T10:00:00Z', '2026-03-03T12:00:00Z'),
        at('2026-02-27T10:00:00Z', '2026-02-24T12:00:00Z'), // late: breaks the streak
        at('2026-02-17T10:00:00Z', '2026-02-17T12:00:00Z'),
      ]),
    ).toBe(2);
  });
  it('goes by what was judged when the cycle was completed, if it was', () => {
    const early = at('2026-03-11T07:00:00Z', '2026-03-10T20:00:00Z'); // 11 h late, within the old 12 h
    expect(streakOf([early])).toBe(1);
    expect(streakOf([{ ...early, onTime: false }])).toBe(0);
  });
  it('a completion without a due date is on time, and an empty history has no streak', () => {
    expect(streakOf([at('2026-03-10T10:00:00Z')])).toBe(1);
    expect(streakOf([])).toBe(0);
  });
});

describe('successRateOf', () => {
  const cycle = (itemsDone: number | null, itemsTotal: number | null) => ({ itemsDone, itemsTotal });
  it('is ticked items over all items of the checklist cycles', () => {
    expect(successRateOf([cycle(3, 5), cycle(5, 5)])).toBe(0.8);
  });
  it('skips cycles without a checklist and is null when none had items', () => {
    expect(successRateOf([cycle(null, null), cycle(1, 2)])).toBe(0.5);
    expect(successRateOf([cycle(null, null)])).toBeNull();
    expect(successRateOf([cycle(0, 0)])).toBeNull();
    expect(successRateOf([])).toBeNull();
  });
  it(`looks at the latest ${SUCCESS_WINDOW} checklist cycles only`, () => {
    const rows = [...Array(SUCCESS_WINDOW).fill(cycle(1, 1)), cycle(0, 1)];
    expect(successRateOf(rows)).toBe(1);
  });
});
