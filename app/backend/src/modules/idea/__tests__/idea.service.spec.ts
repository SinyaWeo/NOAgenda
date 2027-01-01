import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { asMock, locksGranted, validBody } from '../../../common/__tests__/test-utils';
import type { NodeService } from '../../node/node.service';
import type { NodeRevisionService } from '../../node-revision/node-revision.service';
import type { NodeAccessService } from '../../node/node-access.service';
import { Access } from '../../node/node-access.service';
import { NodeStatus, NodeType } from '../../node/node.entity';
import type { TaskService } from '../../task/task.service';
import type { DocumentService } from '../../document/document.service';
import type { ProjectService } from '../../project/project.service';
import { IdeaUpdateDto } from '../dto/idea.dto';
import { IdeaService } from '../idea.service';

const ME = 1;
const OTHER = 2;

interface Idea {
  id: number;
  createdBy: number;
  parentId: number | null;
  /** Users who can see it through a shared team. */
  sharedWith: number[];
  text?: string;
  inbox?: boolean;
  done?: boolean;
}

function build(ideas: Idea[], memberTeams: Record<number, number[]> = {}, level: Access = Access.READ, gone = false) {
  const rest = async (sql: string, args: unknown[] = []) =>
    sql.includes('FROM team_members') ? (memberTeams[args[0] as number] ?? []).map((teamId) => ({ teamId })) : [];
  // `gone`: by the time the row is locked, the idea is in the trash.
  const query = jest.fn(gone ? rest : locksGranted(rest));
  const insert = jest.fn();
  const manager = { query, getRepository: () => ({ insert }) };
  type Fill = (m: unknown, node: { id: number }) => Promise<void>;
  /** Stands in for the query builder: it keeps the bound parameters, which carry the visibility rule. */
  const listBuilder = () => {
    const params: Record<string, unknown> = {};
    const qb = {
      leftJoin: () => qb,
      select: () => qb,
      addSelect: () => qb,
      where: (_sql: string, p: Record<string, unknown>) => Object.assign(params, p) && qb,
      andWhere: (_sql: string, p: Record<string, unknown>) => Object.assign(params, p) && qb,
      orderBy: () => qb,
      addOrderBy: () => qb,
      limit: () => qb,
      offset: () => qb,
      getRawMany: async () =>
        ideas
          .filter(
            (i) =>
              (params.id === undefined || i.id === params.id) &&
              (i.createdBy === params.userId || i.sharedWith.includes(params.userId as number)),
          )
          .map((i) => ({
            id: i.id,
            text: i.text ?? 'x',
            createdAt: new Date(),
            createdBy: i.createdBy,
            parentId: i.parentId,
            status: i.done ? NodeStatus.DONE : null,
            inbox: i.inbox ? 1 : 0,
            username: `u${i.createdBy}`,
            name: null,
          })),
    };
    return qb;
  };
  const repo = {
    findOne: jest.fn(async ({ where }: { where: { id: number; type?: NodeType } }) => {
      const i = ideas.find((x) => x.id === where.id);
      return i && where.type === NodeType.IDEA
        ? { id: i.id, createdBy: i.createdBy, description: 'x', parentId: i.parentId }
        : null;
    }),
    findOneOrFail: jest.fn(async ({ where }: { where: { id: number } }) => {
      const i = ideas.find((x) => x.id === where.id)!;
      return { id: i.id, createdBy: i.createdBy, description: i.text ?? 'x', parentId: i.parentId, inbox: !!i.inbox };
    }),
    createQueryBuilder: jest.fn(listBuilder),
    update: jest.fn(),
    delete: jest.fn(),
    manager: { query, transaction: jest.fn(async (_level: string, fn: (m: unknown) => Promise<void>) => fn(manager)) },
  };
  const access = { level: jest.fn(async () => level), assertProject: jest.fn(), assertCanUseAsParent: jest.fn() };
  const nodeService = {
    create: jest.fn(async (d: { createdBy: number }) => ({ id: 99, ...d })),
    update: jest.fn(),
    remove: jest.fn(),
    announceTrashed: jest.fn(),
    restore: jest.fn(),
    purge: jest.fn(),
    findTrashed: jest.fn(async () => null as unknown),
    setInbox: jest.fn(),
  };
  const creates = (id: number) =>
    jest.fn(async (_data: object, _actor: number, fill: Fill) => {
      await fill(manager, { id });
      return { id };
    });
  const tasks = { create: creates(500) };
  const projects = { create: creates(600) };
  const revisions = { list: jest.fn(async () => ({ items: [], next: null })), findById: jest.fn() };
  const documents = { copyAll: jest.fn() };
  const svc = new IdeaService(
    asMock(repo),
    asMock<NodeAccessService>(access),
    asMock<NodeService>(nodeService),
    asMock<NodeRevisionService>(revisions),
    asMock<TaskService>(tasks),
    asMock<ProjectService>(projects),
    asMock<DocumentService>(documents),
  );
  return { svc, repo, access, nodeService, revisions, insert, query, tasks, projects, documents };
}

describe('IdeaService', () => {
  it('lists only own and team-shared ideas (the visibility rule is in the query arguments)', async () => {
    const { svc } = build([
      { id: 1, createdBy: ME, parentId: null, sharedWith: [] },
      { id: 2, createdBy: OTHER, parentId: null, sharedWith: [ME] },
      { id: 3, createdBy: OTHER, parentId: null, sharedWith: [] },
    ]);
    const list = await svc.list(ME);
    expect(list.map((i) => i.id)).toEqual([1, 2]);
    expect(list.map((i) => i.isMine)).toEqual([true, false]);
  });

  it('only names the project to viewers who can read it', async () => {
    const { svc } = build([{ id: 1, createdBy: ME, parentId: 10, sharedWith: [] }], {}, Access.NONE);
    expect((await svc.list(ME))[0].project).toBeNull();
  });

  it('a shared idea cannot be edited, deleted or re-shared by a team member (403); a stranger gets 404', async () => {
    const { svc } = build([{ id: 2, createdBy: OTHER, parentId: null, sharedWith: [ME] }]);
    await expect(svc.update(ME, 2, { text: 'y' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.remove(ME, 2)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.setTeams(ME, 2, [])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.remove(3, 2)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('shares only with teams the creator is a member of', async () => {
    const { svc } = build([{ id: 1, createdBy: ME, parentId: null, sharedWith: [] }], { [ME]: [5] });
    await expect(svc.setTeams(ME, 1, [5, 6])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.setTeams(ME, 1, [5])).resolves.toBeDefined();
  });

  it('checks the membership inside the transaction, locked, so leaving at the same moment cannot slip in between', async () => {
    const { svc, repo, query } = build([{ id: 1, createdBy: ME, parentId: null, sharedWith: [] }], { [ME]: [5] });
    await svc.setTeams(ME, 1, [5]);
    expect(repo.manager.transaction).toHaveBeenCalled();
    expect(query.mock.calls.some(([sql]) => /FROM team_members .* LOCK IN SHARE MODE$/.test(sql))).toBe(true);
  });

  it('null is a value only for the project: text, done and inbox are refused (400), not cleared', async () => {
    for (const field of ['text', 'done', 'inbox'])
      await expect(validBody(IdeaUpdateDto, { [field]: null })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validBody(IdeaUpdateDto, { projectId: null })).resolves.toEqual({ projectId: null });
    await expect(validBody(IdeaUpdateDto, {})).resolves.toEqual({});
  });

  it('attaching to a project requires read access to it', async () => {
    const { svc, access } = build([]);
    access.assertProject.mockRejectedValueOnce(new ForbiddenException());
    await expect(svc.create(ME, { text: 'x', projectId: 10 })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('create, update and delete go through NodeService (audit, revisions, trash) as the actor', async () => {
    const { svc, nodeService } = build([{ id: 99, createdBy: ME, parentId: null, sharedWith: [] }]);
    await svc.create(ME, { text: 'a' });
    expect(nodeService.create).toHaveBeenCalledWith(expect.objectContaining({ type: NodeType.IDEA }), ME);
    await svc.update(ME, 99, { text: 'b' });
    expect(nodeService.update).toHaveBeenCalledWith(99, { description: 'b' }, ME);
    await svc.remove(ME, 99);
    expect(nodeService.remove).toHaveBeenCalledWith(99, ME);
  });

  it('only the creator can restore, purge or read the history of an idea (404 otherwise)', async () => {
    const { svc, nodeService } = build([{ id: 1, createdBy: OTHER, parentId: null, sharedWith: [ME] }]);
    nodeService.findTrashed.mockResolvedValue({ id: 1, type: NodeType.IDEA, createdBy: OTHER, parentId: null });
    await expect(svc.restore(ME, 1)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.purge(ME, 1)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.history(ME, 1)).rejects.toBeInstanceOf(ForbiddenException);
    expect(nodeService.restore).not.toHaveBeenCalled();
    expect(nodeService.purge).not.toHaveBeenCalled();
  });

  it("restores the creator's own trashed idea", async () => {
    const { svc, nodeService } = build([{ id: 1, createdBy: ME, parentId: null, sharedWith: [] }]);
    nodeService.findTrashed.mockResolvedValue({ id: 1, type: NodeType.IDEA, createdBy: ME, parentId: null });
    await svc.restore(ME, 1);
    expect(nodeService.restore).toHaveBeenCalledWith(1, ME);
  });

  it('goes to the Inbox only when captured without a project', async () => {
    const { svc, nodeService } = build([{ id: 99, createdBy: ME, parentId: null, sharedWith: [] }]);
    await svc.create(ME, { text: 'a', inbox: true });
    expect(nodeService.create).toHaveBeenLastCalledWith(expect.objectContaining({ inbox: true }), ME);
    await svc.create(ME, { text: 'a', inbox: true, projectId: 10 });
    expect(nodeService.create).toHaveBeenLastCalledWith(expect.objectContaining({ inbox: false }), ME);
  });

  it('reports done, and the Inbox flag only to the creator', async () => {
    const { svc } = build([
      { id: 1, createdBy: ME, parentId: null, sharedWith: [], inbox: true },
      { id: 2, createdBy: OTHER, parentId: null, sharedWith: [ME], inbox: true, done: true },
    ]);
    const list = await svc.list(ME);
    expect(list.map((i) => [i.id, i.done, i.inbox])).toEqual([
      [1, false, true],
      [2, true, false],
    ]);
  });

  it('ticking off sets the status; sorting clears the Inbox flag; a team member can do neither', async () => {
    const { svc, nodeService } = build([
      { id: 1, createdBy: ME, parentId: null, sharedWith: [] },
      { id: 2, createdBy: OTHER, parentId: null, sharedWith: [ME] },
    ]);
    await svc.update(ME, 1, { done: true });
    expect(nodeService.update).toHaveBeenCalledWith(1, { status: NodeStatus.DONE }, ME);
    await svc.update(ME, 1, { inbox: false });
    expect(nodeService.setInbox).toHaveBeenCalledWith(1, false);
    await expect(svc.update(ME, 2, { done: true })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.update(ME, 2, { inbox: false })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('converts to a task in its project with the whole text as the description, trashing the idea with it', async () => {
    const text = 'Call the printer\nask about the paper';
    const { svc, tasks, insert, nodeService, access, query } = build([
      { id: 1, createdBy: ME, parentId: 10, sharedWith: [], text },
    ]);
    await expect(svc.convert(ME, 1, 'task')).resolves.toEqual({ type: 'task', id: 500 });
    expect(access.assertCanUseAsParent).toHaveBeenCalledWith(ME, 10, NodeType.TASK);
    expect(tasks.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Call the printer', description: text, parentId: 10, inbox: false }),
      ME,
      expect.any(Function),
    );
    expect(insert).toHaveBeenCalledWith({ node: { id: 500 }, user: { id: ME } });
    const trashed = query.mock.calls.find(([sql]) => sql.startsWith('UPDATE nodes SET deletedAt'));
    expect(trashed?.[1]).toEqual([expect.any(Date), ME, 1]);
    expect(nodeService.announceTrashed).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), ME);
  });

  it('an idea that somebody converted a moment ago is not converted again (404, nothing announced)', async () => {
    const { svc, nodeService, insert } = build(
      [{ id: 1, createdBy: ME, parentId: null, sharedWith: [] }],
      {},
      Access.READ,
      true,
    );
    await expect(svc.convert(ME, 1, 'task')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.convert(ME, 1, 'project')).rejects.toBeInstanceOf(NotFoundException);
    expect(insert).not.toHaveBeenCalled();
    expect(nodeService.announceTrashed).not.toHaveBeenCalled();
  });

  it('converts to a project with the text as the description; an Inbox idea gives an Inbox task', async () => {
    const { svc, projects, tasks } = build([
      { id: 1, createdBy: ME, parentId: null, sharedWith: [], text: 'Garden' },
      { id: 2, createdBy: ME, parentId: null, sharedWith: [], text: 'Buy seeds', inbox: true },
    ]);
    await svc.convert(ME, 1, 'project');
    expect(projects.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Garden', description: 'Garden', ownerId: ME }),
      ME,
      expect.any(Function),
    );
    await svc.convert(ME, 2, 'task');
    expect(tasks.create).toHaveBeenCalledWith(
      expect.objectContaining({ inbox: true, parentId: null }),
      ME,
      expect.any(Function),
    );
  });

  it('only the creator converts an idea', async () => {
    const { svc, tasks } = build([{ id: 2, createdBy: OTHER, parentId: null, sharedWith: [ME] }]);
    await expect(svc.convert(ME, 2, 'task')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.convert(3, 2, 'task')).rejects.toBeInstanceOf(NotFoundException);
    expect(tasks.create).not.toHaveBeenCalled();
  });

  it('a revision of another node cannot be restored onto an idea', async () => {
    const { svc, revisions, nodeService } = build([{ id: 1, createdBy: ME, parentId: null, sharedWith: [] }]);
    revisions.findById.mockResolvedValue({ id: 5, nodeId: 2, description: 'x' });
    await expect(svc.restoreRevision(ME, 1, 5)).rejects.toBeInstanceOf(NotFoundException);
    expect(nodeService.update).not.toHaveBeenCalled();
  });

  it('its documents are copied to what an idea becomes, and it keeps its own', async () => {
    for (const [to, id] of [
      ['task', 500],
      ['project', 600],
    ] as const) {
      const { svc, documents } = build([{ id: 1, createdBy: ME, parentId: null, sharedWith: [] }]);
      await svc.convert(ME, 1, to);
      expect(documents.copyAll).toHaveBeenCalledWith(expect.anything(), 1, id, ME);
    }
  });

  it('documents: whoever it is shared with may read, only the creator may write, a stranger finds nothing', async () => {
    const { svc } = build([{ id: 2, createdBy: OTHER, parentId: null, sharedWith: [ME] }]);
    await expect(svc.assertVisible(ME, 2)).resolves.toBe(false);
    await expect(svc.assertOwn(ME, 2)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.assertVisible(9, 2)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.assertOwn(9, 2)).rejects.toBeInstanceOf(NotFoundException);
  });
});
