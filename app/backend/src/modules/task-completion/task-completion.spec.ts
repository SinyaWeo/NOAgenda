import { streakOf, successRateOf, SUCCESS_WINDOW } from './task-completion.service';

describe('streakOf', () => {
  const done = (...onTime: (boolean | null)[]) => onTime.map((v) => ({ onTime: v }));
  it('counts the latest completions made on time, newest first', () => {
    expect(streakOf(done(true, true, false, true))).toBe(2);
    expect(streakOf(done(false, true))).toBe(0);
  });
  it('a completion without a due date is on time, and an empty history has no streak', () => {
    expect(streakOf(done(null))).toBe(1);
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
