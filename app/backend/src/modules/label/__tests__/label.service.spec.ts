import { LabelService, canUseLabel, syncBuiltinLabels } from '../label.service';
import { BUILTIN_LABELS } from '../label.builtins';
import type { Label } from '../label.entity';
import type { Repository } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';

function fakeRepo(rows: Partial<Label>[]) {
  return {
    findBy: jest.fn(async () => rows),
    find: jest.fn(async ({ where }: { where: Partial<Label> }) =>
      'builtinKey' in where ? rows.filter((r) => r.builtinKey) : rows.filter((r) => r.createdBy === where.createdBy),
    ),
    create: jest.fn((x: Partial<Label>) => x),
    save: jest.fn(async (x: Partial<Label>) => ({ id: 100, ...x })),
    update: jest.fn(),
  };
}

describe('LabelService', () => {
  it('syncBuiltinLabels creates missing built-ins and refreshes changed ones', async () => {
    const repo = fakeRepo([
      { id: 1, builtinKey: 'urgent', title: 'Old', color: '#000' },
      { id: 2, builtinKey: 'bug', title: 'Bug', color: '#e11d48' },
    ]);
    const out = await syncBuiltinLabels(asMock<Repository<Label>>(repo));
    expect(out.map((l) => l.builtinKey)).toEqual(BUILTIN_LABELS.map((b) => b.key));
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update).toHaveBeenCalledWith(1, { title: 'Urgent', color: '#ef4444' });
    expect(repo.save).toHaveBeenCalledTimes(BUILTIN_LABELS.length - 2);
  });

  it('findAll lists built-ins first, in pack order, then the user own labels', async () => {
    const repo = fakeRepo([
      { id: 5, builtinKey: 'idea', title: 'Idea' },
      { id: 4, builtinKey: 'urgent', title: 'Urgent' },
      { id: 9, title: 'mine', createdBy: 3, builtinKey: null },
      { id: 10, title: 'theirs', createdBy: 4, builtinKey: null },
    ]);
    const svc = new LabelService(asMock<Repository<Label>>(repo));
    const ids = (await svc.findAll(3)).map((l) => l.id);
    expect(ids).toEqual([4, 5, 9]);
  });

  it('canUseLabel: built-ins for everyone, personal labels for their owner only', () => {
    expect(canUseLabel({ createdBy: undefined, builtinKey: 'urgent' }, 3)).toBe(true);
    expect(canUseLabel({ createdBy: 3, builtinKey: null }, 3)).toBe(true);
    expect(canUseLabel({ createdBy: 4, builtinKey: null }, 3)).toBe(false);
  });
});
