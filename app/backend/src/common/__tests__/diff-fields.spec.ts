import { diffFields, matchesShown } from '../diff-fields';

describe('diffFields', () => {
  it('lists only the fields that really change', () => {
    expect(diffFields({ title: 'a', priority: 1, status: 'open' }, { title: 'b', priority: 1 })).toEqual({
      title: { from: 'a', to: 'b' },
    });
  });

  it('treats null and undefined as the same, and ignores identity and position fields', () => {
    expect(diffFields({ description: null }, { description: undefined, position: 3, id: 9, ownerId: 4 })).toEqual({});
  });

  it('compares dates by instant whether they are Dates or ISO strings', () => {
    const d = new Date('2026-05-01T10:00:00.000Z');
    expect(diffFields({ dueDate: d }, { dueDate: '2026-05-01T10:00:00.000Z' })).toEqual({});
    expect(diffFields({ dueDate: d, dueHasTime: true }, { dueDate: '2026-05-02T10:00:00.000Z' })).toEqual({
      dueDate: { from: '2026-05-01T10:00:00.000Z', to: '2026-05-02T10:00:00.000Z' },
    });
  });

  it('shows whole days as days, by the flag before and after, and undo can compare them', () => {
    const day = new Date('2026-05-01T12:00:00.000Z');
    const at = new Date('2026-05-01T07:00:00.000Z');
    expect(diffFields({ dueDate: day, dueHasTime: false }, { dueDate: at, dueHasTime: true })).toEqual({
      dueDate: { from: '2026-05-01', to: '2026-05-01T07:00:00.000Z' },
      dueHasTime: { from: false, to: true },
    });
    expect(diffFields({ repeatUntil: null }, { repeatUntil: day })).toEqual({
      repeatUntil: { from: null, to: '2026-05-01' },
    });
    expect(matchesShown(day, '2026-05-01')).toBe(true);
    expect(matchesShown(day, '2026-05-02')).toBe(false);
  });

  it('no priority is no priority, stored as 0 or as nothing', () => {
    expect(diffFields({ priority: null }, { priority: 0 })).toEqual({});
    expect(diffFields({ priority: 0 }, { priority: 3 })).toEqual({ priority: { from: 0, to: 3 } });
  });

  it('notices a change after the shortened part of long text, and shortens only what it shows', () => {
    const base = 'x'.repeat(300);
    const out = diffFields({ description: base }, { description: base + 'y' });
    expect((out.description.from as string).length).toBe(201);
    expect((out.description.to as string).endsWith('…')).toBe(true);
  });
});
