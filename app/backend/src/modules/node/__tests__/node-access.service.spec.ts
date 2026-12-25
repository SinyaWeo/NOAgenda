import { asMock } from '../../../common/__tests__/test-utils';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Access, NodeAccessService } from '../node-access.service';
import { runInRequest } from '../../../common/request-context';
import type { TokenGrant, TokenNeed } from '../../../common/token-limit';
import type { TokenScope } from '../../../common/token-scope';
import { UserRole } from '../../user/user-role.enum';
import { type Node, NodeType } from '../node.entity';

type N = {
  id: number;
  type: NodeType;
  ownerId?: number | null;
  createdBy?: number | null;
  parentId?: number | null;
  isArchived?: boolean;
};

function build(nodes: N[], grants: Record<number, string[]> = {}, assigned: [number, number][] = []) {
  const repo = {
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => nodes.find((n) => n.id === where.id) ?? null),
    findOneBy: jest.fn(async (where: { id: number }) => nodes.find((n) => n.id === where.id) ?? null),
    // levels(): find({ where: { id: In([...]) } })
    find: jest.fn(async ({ where }: { where: { id: { value: number[] }; type?: NodeType } }) =>
      nodes.filter((n) => where.id.value.includes(n.id) && (!where.type || n.type === where.type)),
    ),
    manager: {
      // args: [projectId, userId, projectId, userId]
      query: jest.fn(async (sql: string, args: number[]) =>
        sql.includes('isArchived')
          ? // archivedRootsOf: archived nodes at or above each start node, nearest first
            args.flatMap((start) => {
              const out: { start: number; id: number; type: string; title: string; name: null }[] = [];
              for (let cur = nodes.find((n) => n.id === start); cur; cur = nodes.find((n) => n.id === cur?.parentId)) {
                if (cur.isArchived) out.push({ start, id: cur.id, type: cur.type, title: `A${cur.id}`, name: null });
              }
              return out;
            })
          : sql.includes('ownerId')
            ? // projectAncestors: each start project and every project above it
              args.flatMap((start) => {
                const out: { start: number; id: number; ownerId: number | null }[] = [];
                let cur = nodes.find((n) => n.id === start && n.type === NodeType.PROJECT);
                while (cur) {
                  out.push({ start, id: cur.id, ownerId: cur.ownerId ?? null });
                  cur = nodes.find((n) => n.id === cur?.parentId && n.type === NodeType.PROJECT);
                }
                return out;
              })
            : sql.includes('n.createdBy')
              ? // personalRootsOf: the top-level task above each start task, unless a project comes first
                args.flatMap((start) => {
                  let cur = nodes.find((n) => n.id === start && n.type === NodeType.TASK);
                  while (cur?.parentId != null)
                    cur = nodes.find((n) => n.id === cur?.parentId && n.type === NodeType.TASK);
                  return cur ? [{ start, id: cur.id, createdBy: cur.createdBy ?? null }] : [];
                })
              : sql.startsWith('SELECT nodeId FROM task_assignees')
                ? assigned
                    .filter(([t, u]) => u === args[0] && args.slice(1).includes(t))
                    .map(([nodeId]) => ({ nodeId }))
                : sql.includes('WITH RECURSIVE')
                  ? // projectIdsOf: the closest project above each start node
                    args.flatMap((start) => {
                      let cur = nodes.find((n) => n.id === start);
                      while (cur && cur.type !== NodeType.PROJECT) cur = nodes.find((n) => n.id === cur?.parentId);
                      return cur ? [{ start, projectId: cur.id }] : [];
                    })
                  : sql.includes('task_assignees')
                    ? assigned.filter(([t, u]) => t === args[0] && u === args[1]).map(() => ({ 1: 1 }))
                    : // grants: [userId, ...projectIds]
                      args
                        .slice(1)
                        .flatMap((projectId) =>
                          (grants[projectId * 1000 + args[0]] ?? []).map((permission) => ({ projectId, permission })),
                        ),
      ),
    },
  };
  return new NodeAccessService(asMock(repo));
}

const ME = 1;
const OTHER = 2;
const project = (id: number, ownerId: number | null, parentId: number | null = null): N => ({
  id,
  type: NodeType.PROJECT,
  ownerId,
  parentId,
});
const task = (id: number, parentId: number | null, createdBy: number | null): N => ({
  id,
  type: NodeType.TASK,
  parentId,
  createdBy,
});

describe('NodeAccessService', () => {
  it("projectPermissions names the caller's level per project and leaves out projects without access", async () => {
    const projects = [project(10, ME), project(20, OTHER), project(30, OTHER), project(40, OTHER)];
    const svc = build(projects, { [20 * 1000 + ME]: ['read'], [30 * 1000 + ME]: ['read', 'write'] });
    const perms = await svc.projectPermissions(ME, projects);
    expect(Object.fromEntries(perms)).toEqual({ 10: 'admin', 20: 'read', 30: 'write' });
  });

  it('levels() agrees with level() for every node, checking each project only once', async () => {
    const nodes = [
      project(10, ME),
      task(11, 10, OTHER),
      task(12, 11, OTHER),
      project(20, OTHER),
      task(21, 20, OTHER),
      project(30, OTHER),
      task(31, 30, OTHER),
      task(40, null, ME),
      task(41, null, OTHER),
      task(42, null, OTHER),
      { id: 50, type: NodeType.IDEA, parentId: 10, createdBy: ME },
    ];
    const svc = build(nodes, { [20 * 1000 + ME]: ['read'], [30 * 1000 + ME]: ['write'] }, [[42, ME]]);
    const ids = [...nodes.map((n) => n.id), 999];
    const many = await svc.levels(ME, ids);
    for (const id of ids) expect([id, many.get(id)]).toEqual([id, await svc.level(ME, id)]);
    expect(Object.fromEntries(many)).toMatchObject({ 10: 3, 12: 3, 21: 1, 31: 2, 40: 3, 41: 0, 42: 2, 50: 0, 999: 0 });
  });

  it('assertWriteTasks answers for the first task refused, in a fixed number of queries', async () => {
    const mine = Array.from({ length: 50 }, (_, i) => task(100 + i, null, ME));
    const nodes = [
      ...mine,
      project(20, OTHER),
      task(21, 20, OTHER),
      { ...project(30, ME), isArchived: true },
      task(31, 30, ME),
      task(41, null, OTHER),
    ];
    const svc = build(nodes, { [20 * 1000 + ME]: ['read'] });
    const query = jest.spyOn(
      (svc as unknown as { nodeRepository: { manager: { query: jest.Mock } } }).nodeRepository.manager,
      'query',
    );
    await expect(
      svc.assertWriteTasks(
        ME,
        mine.map((n) => n.id),
      ),
    ).resolves.toBeUndefined();
    expect(query.mock.calls.length).toBeLessThan(6);
    await expect(svc.assertWriteTasks(ME, [100, 21])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.assertWriteTasks(ME, [100, 31])).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.assertWriteTasks(ME, [100, 41, 21])).rejects.toBeInstanceOf(NotFoundException); // not visible
    await expect(svc.assertWriteTasks(ME, [100, 999])).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.assertWriteTasks(ME, [100, 30])).rejects.toBeInstanceOf(NotFoundException); // a project
    await expect(svc.assertWriteTasks(ME, [21, 41])).rejects.toBeInstanceOf(ForbiddenException); // the first one decides
  });

  it('levels() of nothing is empty', async () => {
    expect((await build([]).levels(ME, [])).size).toBe(0);
  });

  it('an idea never grants access through level(), not even to its creator or a project member', async () => {
    const idea: N = { id: 13, type: NodeType.IDEA, parentId: 10, createdBy: ME };
    const svc = build([project(10, OTHER), idea], { [10 * 1000 + ME]: ['admin'] });
    expect(await svc.level(ME, 13)).toBe(Access.NONE);
    expect(await svc.level(OTHER, 13)).toBe(Access.NONE);
  });

  it('an assignee of a personal task gets WRITE (not ADMIN), also on its subtasks; others NONE', async () => {
    const svc = build([task(11, null, OTHER), task(12, 11, OTHER)], {}, [[11, ME]]);
    expect(await svc.level(ME, 11)).toBe(Access.WRITE);
    expect(await svc.level(ME, 12)).toBe(Access.WRITE);
    expect(await svc.level(3, 11)).toBe(Access.NONE);
  });

  it("the top-level creator owns the whole personal tree, also an assignee's subtask; the assignee only writes", async () => {
    // 11: OTHER's personal task assigned to me; 12: a subtask I created in it; 13: a subtask of that, by OTHER
    const nodes = [task(11, null, OTHER), task(12, 11, ME), task(13, 12, OTHER)];
    const svc = build(nodes, {}, [[11, ME]]);
    expect(await svc.level(OTHER, 12)).toBe(Access.ADMIN);
    expect(await svc.level(OTHER, 13)).toBe(Access.ADMIN);
    expect(await svc.level(ME, 12)).toBe(Access.WRITE);
    // Unassigned: nothing is left, not even on the subtask I created.
    const after = build(nodes);
    expect(await after.level(ME, 12)).toBe(Access.NONE);
    await expect(after.assertRead(ME, 12)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('owner has ADMIN on project and on its tasks/subtasks', async () => {
    const svc = build([project(10, ME), task(11, 10, OTHER), task(12, 11, OTHER)]);
    expect(await svc.level(ME, 10)).toBe(Access.ADMIN);
    expect(await svc.level(ME, 11)).toBe(Access.ADMIN);
    expect(await svc.level(ME, 12)).toBe(Access.ADMIN);
  });

  it("a stranger has NONE on someone else's project, tasks and subtasks, and gets 404 like for a missing id", async () => {
    const svc = build([project(10, OTHER), task(11, 10, OTHER), task(12, 11, OTHER)]);
    for (const id of [10, 11, 12]) expect(await svc.level(ME, id)).toBe(Access.NONE);
    await expect(svc.assertRead(ME, 11)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.assertWrite(ME, 11)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.assertProject(ME, 10, Access.READ)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.assertRead(ME, 999)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('missing owner/creator never grants access (fail closed)', async () => {
    const svc = build([project(10, null), task(11, 10, null), task(12, null, null)]);
    expect(await svc.level(ME, 10)).toBe(Access.NONE);
    expect(await svc.level(ME, 11)).toBe(Access.NONE);
    expect(await svc.level(ME, 12)).toBe(Access.NONE);
  });

  it('project member permission is honoured: read cannot write', async () => {
    const svc = build([project(10, OTHER), task(11, 10, OTHER)], { [10 * 1000 + ME]: ['read'] });
    await expect(svc.assertRead(ME, 11)).resolves.toBeUndefined();
    await expect(svc.assertWrite(ME, 11)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.assertProject(ME, 10, Access.WRITE)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('write member can write tasks but is not admin of the project', async () => {
    const svc = build([project(10, OTHER), task(11, 10, OTHER)], { [10 * 1000 + ME]: ['write'] });
    await expect(svc.assertWrite(ME, 11)).resolves.toBeUndefined();
    await expect(svc.assertAdmin(ME, 10)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("a task creator gets no extra access inside someone else's project", async () => {
    const svc = build([project(10, OTHER), task(11, 10, ME)]);
    expect(await svc.level(ME, 11)).toBe(Access.NONE);
    expect(await svc.level(ME, 10)).toBe(Access.NONE);
  });

  it('a creator downgraded to read cannot write what they created', async () => {
    const svc = build([project(10, OTHER), task(11, 10, ME)], { [10 * 1000 + ME]: ['read'] });
    expect(await svc.level(ME, 11)).toBe(Access.READ);
  });

  it('the creator of a personal task (no project above it) is ADMIN', async () => {
    const svc = build([task(11, null, ME), task(12, 11, ME)]);
    expect(await svc.level(ME, 11)).toBe(Access.ADMIN);
    expect(await svc.level(ME, 12)).toBe(Access.ADMIN);
    expect(await svc.level(OTHER, 11)).toBe(Access.NONE);
  });

  it('rejects re-parenting a node under itself or its descendant', async () => {
    const svc = build([project(10, ME), task(11, 10, ME), task(12, 11, ME)]);
    await expect(svc.assertNoCycle(11, 11)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.assertNoCycle(11, 12)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.assertNoCycle(12, 10)).resolves.toBeUndefined();
  });

  describe('subprojects inherit access from the projects above them', () => {
    // 10 (OTHER's, shared with me read) > 11 (OTHER's, shared with me write) > 12 (OTHER's) > task 13
    const nodes = [project(10, OTHER), project(11, OTHER, 10), project(12, OTHER, 11), task(13, 12, OTHER)];
    const grants = { [10 * 1000 + ME]: ['read'], [11 * 1000 + ME]: ['write'] };

    it('takes the best grant on the project or any project above it', async () => {
      const svc = build(nodes, grants);
      expect(await svc.level(ME, 10)).toBe(Access.READ);
      expect(await svc.level(ME, 11)).toBe(Access.WRITE);
      expect(await svc.level(ME, 12)).toBe(Access.WRITE);
      expect(await svc.level(ME, 13)).toBe(Access.WRITE);
      expect(Object.fromEntries(await svc.levels(ME, [10, 11, 12, 13]))).toEqual({ 10: 1, 11: 2, 12: 2, 13: 2 });
    });

    it("owning a parent project makes you ADMIN of its subprojects, but not of the parent's parent", async () => {
      const svc = build([project(10, OTHER), project(11, ME, 10), project(12, OTHER, 11)]);
      expect(await svc.level(ME, 12)).toBe(Access.ADMIN);
      expect(await svc.level(ME, 10)).toBe(Access.NONE);
    });

    it('projectPermissions names the inherited level', async () => {
      const svc = build(nodes, grants);
      const perms = await svc.projectPermissions(ME, [{ id: 10 }, { id: 12 }]);
      expect(Object.fromEntries(perms)).toEqual({ 10: 'read', 12: 'write' });
    });

    it('a project can only be placed under a project', async () => {
      const svc = build([project(10, ME), task(11, 10, ME), project(12, ME)]);
      await expect(svc.assertCanReparent(ME, [12], 11)).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.assertCanReparent(ME, [12], 10)).resolves.toBeUndefined();
      await expect(svc.assertProjectParent(null)).resolves.toBeUndefined();
    });
  });

  describe('assertCanReparent', () => {
    // 10: my project; 20: OTHER's project where I may write; 11: my personal task; 12: OTHER's personal task assigned to me
    const nodes = [project(10, ME), project(20, OTHER), task(11, null, ME), task(12, null, OTHER), task(21, 20, OTHER)];
    const grants = { [20 * 1000 + ME]: ['write'] };
    const assigned: [number, number][] = [[12, ME]];

    it('lets the creator move a personal task into a writable project and back', async () => {
      const svc = build(nodes, grants, assigned);
      await expect(svc.assertCanReparent(ME, [11], 20)).resolves.toBeUndefined();
      await expect(svc.assertCanReparent(ME, [11], null)).resolves.toBeUndefined();
    });

    it("refuses an assignee moving someone else's personal task into a project", async () => {
      const svc = build(nodes, grants, assigned);
      await expect(svc.assertCanReparent(ME, [12], 10)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("refuses an assignee taking someone else's task into another personal tree or to the top level", async () => {
      // 14: my personal task; 15: a subtask of 12 (OTHER's task assigned to me) that I created; 16: another one
      const svc = build([...nodes, task(14, null, ME), task(15, 12, ME), task(16, 12, OTHER)], grants, assigned);
      await expect(svc.assertCanReparent(ME, [12], 14)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanReparent(ME, [15], 14)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanReparent(ME, [15], null)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanReparent(ME, [15], 10)).rejects.toBeInstanceOf(ForbiddenException);
      // Re-nesting inside the shared task stays open to the assignee.
      await expect(svc.assertCanReparent(ME, [15], 16)).resolves.toBeUndefined();
      await expect(svc.assertCanReparent(ME, [15], 12)).resolves.toBeUndefined();
      // The owner may take it anywhere.
      await expect(svc.assertCanReparent(OTHER, [15], null)).resolves.toBeUndefined();
    });

    it("refuses a collaborator taking someone else's project task to other owners or out of projects", async () => {
      // 22: my subproject inside OTHER's project; 23: my own task in OTHER's project
      const svc = build([...nodes, project(22, ME, 20), task(23, 20, ME)], grants, assigned);
      for (const target of [10, 11, 22, null])
        await expect(svc.assertCanReparent(ME, [21], target)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanReparent(ME, [23], 10)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets a collaborator move a project task where the same people own it', async () => {
      // 24: OTHER's subproject of 20; 25: another project of OTHER's where I may write
      const more = [...nodes, project(24, OTHER, 20), project(25, OTHER)];
      const svc = build(more, { ...grants, [25 * 1000 + ME]: ['write'] }, assigned);
      for (const target of [24, 25]) await expect(svc.assertCanReparent(ME, [21], target)).resolves.toBeUndefined();
    });

    it('lets the owner move a project task anywhere they may write', async () => {
      const svc = build([...nodes, task(26, 10, OTHER)], grants, assigned);
      for (const target of [20, 11, null])
        await expect(svc.assertCanReparent(ME, [26], target)).resolves.toBeUndefined();
    });

    it('refuses a target project without write access and a move under a descendant', async () => {
      const svc = build([...nodes, task(13, 11, ME)], { [20 * 1000 + ME]: ['read'] }, assigned);
      await expect(svc.assertCanReparent(ME, [11], 20)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanReparent(ME, [11], 13)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('a Manager grant edits a project but cannot delete or move it', () => {
    // 10: OTHER's project, I am Manager (admin) there; 11: OTHER's subproject of it; 30: my own project
    const nodes = [project(10, OTHER), project(11, OTHER, 10), project(30, ME), project(31, OTHER, 30)];
    const grants = { [10 * 1000 + ME]: ['admin'] };

    it('may modify, but not remove', async () => {
      const svc = build(nodes, grants);
      await expect(svc.assertCanModify(ME, { id: 10, type: NodeType.PROJECT } as never)).resolves.toBeUndefined();
      await expect(svc.assertCanRemove(ME, { id: 10, type: NodeType.PROJECT })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(svc.assertCanRemove(ME, { id: 11, type: NodeType.PROJECT })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('cannot carry the project (or a subproject) into a tree they own, or out to the top level', async () => {
      const svc = build(nodes, grants);
      await expect(svc.assertCanReparent(ME, [10], 30)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanReparent(ME, [11], 30)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanReparent(ME, [11], null)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('the owner of the project, or of a project above it, may remove and move it', async () => {
      const svc = build(nodes, grants);
      await expect(svc.assertCanRemove(ME, { id: 30, type: NodeType.PROJECT })).resolves.toBeUndefined();
      await expect(svc.assertCanRemove(ME, { id: 31, type: NodeType.PROJECT })).resolves.toBeUndefined();
      await expect(svc.assertCanReparent(ME, [31], null)).resolves.toBeUndefined();
      expect(await svc.ownsProjectTree(OTHER, 30)).toBe(false);
    });

    it('only the owner deletes something from the trash for good', async () => {
      const more = [...nodes, task(12, 10, ME), task(40, null, OTHER), task(41, 40, ME)];
      const svc = build(more, grants, [[40, ME]]);
      for (const [id, type] of [
        [10, NodeType.PROJECT],
        [12, NodeType.TASK],
        [40, NodeType.TASK],
        [41, NodeType.TASK],
      ] as const) {
        await expect(svc.assertCanPurge(ME, { id, type })).rejects.toBeInstanceOf(ForbiddenException);
        await expect(svc.assertCanPurge(OTHER, { id, type })).resolves.toBeUndefined();
      }
    });

    it('a task is removed with plain write access', async () => {
      const svc = build(nodes, grants);
      await expect(svc.assertCanRemove(ME, { id: 99, type: NodeType.TASK })).resolves.toBeUndefined();
    });
  });

  describe('audienceChange: does a move change who can see the item', () => {
    const change = async (before: number[], after: number[]) => {
      const svc = build([]);
      jest.spyOn(svc, 'readersOf').mockResolvedValue(new Set(before));
      jest.spyOn(svc, 'readersAt').mockResolvedValue(new Set(after));
      return svc.audienceChange(ME, asMock<Node>(task(11, null, ME)), 20);
    };
    it('says only whether somebody is added or loses it, never counting the mover', async () => {
      expect(await change([ME], [ME])).toEqual({ opens: false, closes: false });
      expect(await change([ME, 3], [3])).toEqual({ opens: false, closes: false });
      expect(await change([ME], [ME, OTHER])).toEqual({ opens: true, closes: false });
      expect(await change([ME, OTHER], [ME])).toEqual({ opens: false, closes: true });
      expect(await change([ME, OTHER], [ME, 3])).toEqual({ opens: true, closes: true });
    });
  });

  describe('ownsNode (publishing outside the app)', () => {
    const nodes = [
      project(20, ME),
      project(21, OTHER, 20),
      task(22, 21, OTHER),
      task(23, 22, OTHER),
      project(30, OTHER),
      task(31, 30, ME),
      task(40, null, ME),
      task(41, 40, OTHER),
      { id: 50, type: NodeType.IDEA, createdBy: ME, parentId: null },
    ];
    const grants = { [30 * 1000 + ME]: ['admin'] };

    it('a project or anything in it belongs to the owner of it or of a project above it', async () => {
      const svc = build(nodes, grants);
      for (const id of [20, 21, 22, 23]) expect(await svc.ownsNode(ME, id)).toBe(true);
      expect(await svc.ownsNode(OTHER, 23)).toBe(true);
    });

    it('a Manager grant or having created a task in the project is not ownership', async () => {
      const svc = build(nodes, grants);
      expect(await svc.ownsNode(ME, 30)).toBe(false);
      expect(await svc.ownsNode(ME, 31)).toBe(false);
    });

    it('a personal task and its subtasks belong to the creator of the top-level task', async () => {
      const svc = build(nodes, grants);
      expect(await svc.ownsNode(ME, 40)).toBe(true);
      expect(await svc.ownsNode(ME, 41)).toBe(true);
      expect(await svc.ownsNode(OTHER, 41)).toBe(false);
    });

    it('ideas and unknown ids are owned by nobody', async () => {
      const svc = build(nodes, grants);
      expect(await svc.ownsNode(ME, 50)).toBe(false);
      expect(await svc.ownsNode(ME, 999)).toBe(false);
    });
  });

  it('inProjectTeams looks for team membership on the project and every project above it', async () => {
    // The mock answers the team query like a grant query: [userId, ...projectIds].
    const svc = build([project(20, OTHER), project(21, OTHER, 20), project(30, OTHER)], { [20 * 1000 + ME]: ['team'] });
    expect(await svc.inProjectTeams(ME, 21)).toBe(true);
    expect(await svc.inProjectTeams(ME, 30)).toBe(false);
    expect(await svc.inProjectTeams(3, 21)).toBe(false);
  });

  it('teamInProjectTeams looks for a grant of that team on the project and every project above it', async () => {
    // The mock answers the team query like a grant query: [teamId, ...projectIds].
    const svc = build([project(20, OTHER), project(21, OTHER, 20), project(30, OTHER)], { [20 * 1000 + 7]: ['write'] });
    expect(await svc.teamInProjectTeams(7, 21)).toBe(true);
    expect(await svc.teamInProjectTeams(7, 30)).toBe(false);
    expect(await svc.teamInProjectTeams(8, 21)).toBe(false);
  });

  it('rejects a parent chain that already loops', async () => {
    const svc = build([task(11, 12, ME), task(12, 11, ME), task(13, null, ME)]);
    await expect(svc.assertNoCycle(13, 11)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('unknown nodes are 404', async () => {
    await expect(build([]).assertRead(ME, 99)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sanitize strips identity and ownership fields', () => {
    const svc = build([]);
    const out = svc.sanitize({
      id: 5,
      ownerId: 9,
      createdBy: 9,
      parent: {},
      children: [],
      createdAt: 1,
      updatedAt: 2,
      title: 'ok',
    });
    expect(out).toEqual({ title: 'ok' });
  });

  it('cannot use a foreign project as a parent', async () => {
    const svc = build([project(10, OTHER)]);
    await expect(svc.assertCanUseAsParent(ME, 10)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.assertCanUseAsParent(ME, null)).resolves.toBeUndefined();
  });
  describe('an archived node and everything below it is read-only', () => {
    const archived = (n: N): N => ({ ...n, isArchived: true });
    const tree = () =>
      build(
        [archived(project(10, ME)), project(12, ME, 10), task(11, 10, OTHER), task(13, 12, OTHER), project(20, ME)],
        {},
      );

    it("names the archived project only to someone who can read it (not to a subproject's grantee)", async () => {
      // 30: OTHER's archived project; 31: a subproject in it shared with me
      const svc = build([archived(project(30, OTHER)), project(31, OTHER, 30)], { [31 * 1000 + ME]: ['read'] });
      const as = (userId: number) =>
        runInRequest({ user: { userId, username: 'u', role: UserRole.USER } }, () => svc.archivedRoot(31));
      await expect(as(ME)).resolves.toMatchObject({ id: 30, title: null });
      await expect(as(OTHER)).resolves.toMatchObject({ id: 30, title: 'A30' });
    });

    it('still reads, but refuses writes to the archived node and anything inside', async () => {
      const svc = tree();
      await expect(svc.assertRead(ME, 11)).resolves.toBeUndefined();
      await expect(svc.assertWrite(ME, 11)).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.assertWrite(ME, 13)).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.assertProject(ME, 10, Access.ADMIN)).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.assertProject(ME, 12, Access.WRITE)).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.assertWrite(ME, 20)).resolves.toBeUndefined();
    });

    it('may be copied by someone who could write to it, not by a reader', async () => {
      const grants = { [10 * 1000 + OTHER]: ['read'], [20 * 1000 + OTHER]: ['write'] };
      const svc = build([archived(project(10, ME)), task(11, 10, ME), project(20, ME)], grants);
      await expect(svc.assertCanCopy(ME, 10)).resolves.toBeUndefined();
      await expect(svc.assertCanCopy(OTHER, 20)).resolves.toBeUndefined();
      for (const id of [10, 11]) await expect(svc.assertCanCopy(OTHER, id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.assertCanCopy(OTHER, 999)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses creating or moving anything into it', async () => {
      const svc = tree();
      await expect(svc.assertCanUseAsParent(ME, 10)).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.assertCanReparent(ME, [11], 20)).resolves.toBeUndefined(); // the caller also checks the node itself
      await expect(svc.assertCanReparent(ME, [20], 12)).rejects.toBeInstanceOf(ConflictException);
    });

    it('unarchives only at the archived root, and archives only outside an archive', async () => {
      const svc = tree();
      const node = (id: number, type = NodeType.PROJECT) =>
        ({ id, type }) as Parameters<typeof svc.assertCanArchive>[1];
      await expect(svc.assertCanUnarchive(ME, node(10))).resolves.toBeUndefined();
      await expect(svc.assertCanUnarchive(ME, node(12))).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.assertCanArchive(ME, node(11, NodeType.TASK))).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.assertCanArchive(ME, node(20))).resolves.toBeUndefined();
    });

    it('still answers 404, not 409, to someone who cannot see it', async () => {
      const svc = tree();
      await expect(svc.assertWrite(OTHER, 11)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('with an API token limited to chosen projects', () => {
    const grant = (scope: TokenScope, comment = false) => ({ scope, comment });
    /** Run as ME with a token that has these projects, on a route that needs `need`. */
    const as = <T>(
      need: TokenNeed,
      projects: Record<number, TokenGrant>,
      fn: () => Promise<T>,
      personal: TokenGrant | null = null,
    ) =>
      runInRequest(
        {
          user: {
            userId: ME,
            username: 'ann',
            role: UserRole.USER,
            viaApiToken: true,
            apiTokenNeed: need,
            apiTokenLimit: {
              projects: new Map(Object.entries(projects).map(([id, g]) => [Number(id), g])),
              personal,
              ideas: null,
            },
          },
        },
        fn,
      );
    // 10 > 11 > 12, and 20 beside them, all mine; tasks 13 (in 12), 21 (in 20), 30 (personal).
    const tree = () =>
      build(
        [
          project(10, ME),
          project(11, ME, 10),
          project(12, ME, 11),
          project(20, ME),
          task(13, 12, ME),
          task(21, 20, ME),
          task(30, null, ME),
        ],
        { [20 * 1000 + OTHER]: ['write'] },
      );

    it('reaches the chosen project and what is below it, nothing beside or above it', async () => {
      const svc = tree();
      await as('write', { 11: grant('write') }, async () => {
        expect(await svc.level(ME, 11)).toBe(Access.ADMIN);
        expect(await svc.level(ME, 13)).toBe(Access.ADMIN);
        for (const id of [10, 20, 21, 30])
          await expect(svc.assertRead(ME, id)).rejects.toBeInstanceOf(NotFoundException);
        expect([...(await svc.levels(ME, [13, 21, 30])).values()]).toEqual([Access.ADMIN, Access.NONE, Access.NONE]);
      });
    });

    it('a token with nothing left reaches nothing', async () => {
      const svc = tree();
      await as('read', {}, async () => {
        for (const id of [10, 13, 30]) expect(await svc.level(ME, id)).toBe(Access.NONE);
      });
    });

    it('answers 403 for what it may only read, by what the route needs', async () => {
      const svc = tree();
      await as('add', { 10: grant('add') }, () => svc.assertWrite(ME, 13));
      for (const need of ['write', 'delete', 'comment'] as const)
        await as(need, { 10: grant('add') }, () =>
          expect(svc.assertWrite(ME, 13)).rejects.toBeInstanceOf(ForbiddenException),
        );
      await as('comment', { 10: grant('read', true) }, () => svc.assertWrite(ME, 13));
    });

    it('the closest chosen project decides, whether it allows less or more', async () => {
      const svc = tree();
      const projects = { 10: grant('write'), 11: grant('read'), 12: grant('delete') };
      await as('write', projects, async () => {
        expect(await svc.level(ME, 10)).toBe(Access.ADMIN);
        expect(await svc.level(ME, 11)).toBe(Access.READ);
        expect(await svc.level(ME, 13)).toBe(Access.ADMIN);
      });
      expect(await as('read', projects, () => svc.tokenScopes(ME, [10, 11, 12]))).toEqual(
        new Map([
          [10, 'write'],
          [11, 'read'],
          [12, 'delete'],
        ]),
      );
    });

    it('does not delete, archive, restore or move a project over a subproject with less', async () => {
      const svc = tree();
      const whole = { id: 10, type: NodeType.PROJECT } as Node;
      const projects = { 10: grant('delete'), 12: grant('read') };
      for (const run of [
        () => svc.assertCanRemove(ME, whole),
        () => svc.assertCanArchive(ME, whole),
        () => svc.assertCanUnarchive(ME, whole),
        () => svc.assertTrashed(ME, whole),
        () => svc.assertCanReparent(ME, [10], 20),
      ])
        await as('delete', { ...projects, 20: grant('delete') }, () =>
          expect(run()).rejects.toBeInstanceOf(ForbiddenException),
        );
      await as('delete', { 10: grant('delete') }, () => svc.assertCanRemove(ME, whole));
    });

    it('never gives more than the user has, and does not change what is asked about others', async () => {
      const svc = build([project(10, OTHER)], { [10 * 1000 + ME]: ['read'] });
      await as('delete', { 10: grant('delete') }, async () => {
        expect(await svc.level(ME, 10)).toBe(Access.READ);
        expect(await svc.level(OTHER, 10)).toBe(Access.ADMIN);
      });
    });

    it('creates or moves to the top level only personal tasks, and only with that right', async () => {
      const svc = tree();
      const top = (type: NodeType, personal: TokenGrant | null) =>
        as('add', { 10: grant('delete') }, () => svc.assertCanUseAsParent(ME, null, type), personal);
      await expect(top(NodeType.PROJECT, grant('delete'))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(top(NodeType.TASK, null)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(top(NodeType.TASK, grant('read'))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(top(NodeType.TASK, grant('add'))).resolves.toBeUndefined();
      await as('write', { 10: grant('write') }, () =>
        expect(svc.assertCanReparent(ME, [13], null)).rejects.toBeInstanceOf(ForbiddenException),
      );
    });

    it('a reaction needs the right in the very project', async () => {
      const svc = tree();
      const projects = { 10: grant('read'), 20: grant('write') };
      await as('write', projects, () => svc.assertTokenCovers(ME, 21));
      await as('write', projects, () =>
        expect(svc.assertTokenCovers(ME, 13)).rejects.toBeInstanceOf(ForbiddenException),
      );
    });
  });
});
