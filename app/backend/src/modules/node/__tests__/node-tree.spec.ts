import { asMock, listsNothing } from '../../../common/__tests__/test-utils';
import { type Node, NodeType } from '../node.entity';
import { NodeService } from '../node.service';

type Row = { id: number; parentId: number | null; type: NodeType };

function build(rows: Row[]) {
  const repo = listsNothing();
  const queries: number[][] = [];
  repo.createQueryBuilder.mockImplementation(() => {
    const qb: Record<string, jest.Mock> = {};
    let parents: number[] = [];
    for (const k of ['select', 'addSelect', 'andWhere', 'orderBy', 'addOrderBy']) qb[k] = jest.fn(() => qb);
    qb.where = jest.fn((_sql: string, p: { parentIds?: number[]; id?: number }) => {
      parents = p.parentIds ?? [p.id as number];
      return qb;
    });
    const found = () => {
      queries.push(parents);
      return rows.filter((r) => r.parentId !== null && parents.includes(r.parentId)).map((r) => ({ ...r }));
    };
    qb.getMany = jest.fn(async () => found());
    qb.getRawAndEntities = jest.fn(async () => ({ entities: found(), raw: [] }));
    return qb;
  });
  const findOne = jest.fn(async ({ where }: { where: { id: number } }) => {
    const row = rows.find((r) => r.id === where.id);
    return row ? { ...row } : null;
  });
  const args = [{ ...repo, findOne }, ...Array<unknown>(12).fill({})] as unknown as ConstructorParameters<
    typeof NodeService
  >;
  return { svc: asMock<NodeService>(new NodeService(...args)), queries };
}

const task = (id: number, parentId: number | null): Row => ({ id, parentId, type: NodeType.TASK });
const project = (id: number, parentId: number | null = null): Row => ({ id, parentId, type: NodeType.PROJECT });
type Shape = [number, Shape[]];
const shape = (n: Node): Shape => [n.id, (n.children ?? []).map(shape)];

describe('NodeService.findTree', () => {
  it('nests everything below the node with one query per level, however many nodes a level has', async () => {
    const wide = Array.from({ length: 100 }, (_, i) => task(100 + i, 1));
    const { svc, queries } = build([project(1), ...wide, task(300, 100), task(301, 199), task(400, 301)]);
    const tree = (await svc.findTree(1)) as Node;
    expect(tree.children).toHaveLength(100);
    expect(shape(tree.children?.[0] as Node)).toEqual([100, [[300, []]]]);
    expect(shape(tree.children?.[99] as Node)).toEqual([199, [[301, [[400, []]]]]]);
    expect(queries).toHaveLength(4); // three levels and the empty one below
  });

  it('visits each node once when the data has a loop', async () => {
    const { svc } = build([task(1, 3), task(2, 1), task(3, 2)]);
    expect(shape((await svc.findTree(1, { full: true })) as Node)).toEqual([1, [[2, [[3, []]]]]]);
  });
});

describe('NodeService.findById', () => {
  it('gives a task with its subtasks, but a project without its children (there may be thousands)', async () => {
    const { svc, queries } = build([project(1), task(2, 1), task(3, 2)]);
    expect((await svc.findById(2))?.children?.map((c) => c.id)).toEqual([3]);
    expect(await svc.findById(1)).not.toHaveProperty('children');
    expect(queries).toHaveLength(1);
  });
});
