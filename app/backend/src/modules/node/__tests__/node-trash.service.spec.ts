import type { Repository } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';
import type { Node } from '../node.entity';
import { Access, type NodeAccessService } from '../node-access.service';
import type { NodeService } from '../node.service';
import { NodeTrashService, trashRetentionDays } from '../node-trash.service';

describe('the list of the trash', () => {
  const row = (id: number, over: object = {}) => ({
    id,
    type: 'task',
    name: null,
    title: `T${id}`,
    parentId: null,
    deletedAt: new Date(),
    deletedBy: 1,
    deletedByName: 'me',
    parentDeletedAt: null,
    parentTitle: null,
    ...over,
  });

  it('says what must come back first, naming it only to who can read it', async () => {
    const inTrash = { parentDeletedAt: new Date(), parentTitle: 'Parent' };
    const rows = [
      row(1, { parentId: 10, ...inTrash }),
      row(2, { parentId: 11, ...inTrash }),
      row(3, { parentId: 12, parentTitle: 'Live' }),
      row(4),
    ];
    const access = {
      level: jest.fn(async (_u: number, id: number) => (id === 11 ? Access.NONE : Access.WRITE)),
      ownsNode: jest.fn(async () => true),
    };
    const svc = new NodeTrashService(
      asMock<Repository<Node>>({ manager: { query: jest.fn(async () => rows) } }),
      asMock<NodeService>({}),
      asMock<NodeAccessService>(access),
    );
    expect((await svc.list(1)).map((e) => e.trashedParent)).toEqual([
      { id: 10, title: 'Parent' },
      { id: 11, title: null },
      null,
      null,
    ]);
  });
});

describe('trashRetentionDays', () => {
  it('defaults to 30 days', () => {
    expect(trashRetentionDays(undefined)).toBe(30);
    expect(trashRetentionDays('')).toBe(30);
  });
  it('takes a positive number from the environment, rounded down', () => {
    expect(trashRetentionDays('7')).toBe(7);
    expect(trashRetentionDays('2.9')).toBe(2);
  });
  it('ignores nonsense', () => {
    expect(trashRetentionDays('0')).toBe(30);
    expect(trashRetentionDays('-3')).toBe(30);
    expect(trashRetentionDays('abc')).toBe(30);
  });
});
