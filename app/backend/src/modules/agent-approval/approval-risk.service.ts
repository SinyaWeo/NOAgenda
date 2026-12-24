import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { BULK_APPROVAL_OVER, type ApprovalKind } from '../../common/agent-approval';
import type { AuthRequest } from '../../common/auth-user';
import { usesLimitedToken } from '../../common/request-context';
import { sqlRunner } from '../../common/sql';
import { sha256 } from '../../common/tokens';
import { dateText, parseDate, toWholeDay } from '../../common/whole-day';
import { safeTimeZone } from '../../common/zoned-time';
import { Access, NodeAccessService } from '../node/node-access.service';
import { Node, NodeType } from '../node/node.entity';
import { normalizeParentRefs } from '../node/node-payload';
import { ownedSubtree, projectAncestors, projectIdsOf, subtreeIds } from '../node/node-sql';
import { TeamService } from '../team/team.service';
import { UserService } from '../user/user.service';
import type { ProposalBasis, ProposalSummary } from './agent-proposal.entity';

/** A request that must wait for the owner's approval. */
export interface Risk {
  kind: ApprovalKind;
  summary: ProposalSummary;
  /** What the summary is true for: it can be approved only while it is (`stillSo`). */
  versions: ProposalBasis;
}

/**
 * What a node says now, as one short value: a change to any of its own fields (not only `updatedAt`, which the
 * database keeps to the second) or its going to the trash gives another one.
 */
export function nodeVersion(n: Node): string {
  const own = Object.entries(n)
    .filter(([k, v]) => k !== 'updatedAt' && (v === null || typeof v !== 'object' || v instanceof Date))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]);
  return sha256(JSON.stringify(own));
}

/** Where something is: the top-level project above it, or null = personal (outside any project). */
type Place = { id: number; name: string } | null;

type Body = Record<string, unknown>;

/** Every route marked @NeedsApproval(), by method and path; a test checks the two lists match. */
export const APPROVAL_ROUTES = [
  'DELETE /nodes/:id',
  'DELETE /tasks/:id',
  'DELETE /projects/:id',
  'DELETE /ideas/:id',
  'PATCH /nodes/:id/move',
  'PUT /nodes/:id',
  'PUT /tasks/:id',
  'PUT /projects/:id',
  'PUT /ideas/:id',
  'POST /ideas/:id/convert',
  'POST /comments',
  'POST /tasks/bulk',
  'POST /tasks/schedule',
  'POST /tasks/:taskId/assignees',
] as const;
type ApprovalRoute = (typeof APPROVAL_ROUTES)[number];

const MAX_TITLES = 20;
const MAX_FIELD_TEXT = 500;

const idOf = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const bodyOf = (req: AuthRequest): Body =>
  req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Body) : {};
const titleOf = (n: Node) => n.name ?? n.title ?? '';
const clip = (v: unknown) =>
  typeof v === 'string' && v.length > MAX_FIELD_TEXT ? `${v.slice(0, MAX_FIELD_TEXT)}…` : v;
/** Whether `after` holds someone `before` does not. */
const addsTo = (after: Set<number>, before: Set<number>) => [...after].some((id) => !before.has(id));
/** A date in the summary: a whole day as "2027-03-05", a timed one as the instant. */
const when = (d: Date | null | undefined, hasTime: boolean) => (d ? dateText(new Date(d), hasTime) : null);

/**
 * Whether an API token's request to a route marked @NeedsApproval() is risky, and what its owner must be shown to
 * decide. It runs before the route (and before its validation), so it reads the body warily: anything malformed is
 * not risky here and is refused by the route itself. A risky request first gets the route's own access checks
 * (same answers: 404 for what the token cannot see, 403 for what it may not do), so only what the token could do
 * now becomes a proposal; they all run again when the approved request is carried out.
 */
@Injectable()
export class ApprovalRiskService {
  constructor(
    @InjectRepository(Node) private readonly nodes: Repository<Node>,
    private readonly access: NodeAccessService,
    private readonly teams: TeamService,
    private readonly users: UserService,
  ) {}

  /**
   * Whether everything the owner was shown still holds: nothing it is about has changed or gone, nothing was added
   * to (or taken from) what goes along, and nobody new can read it where it would end up. Someone who no longer can
   * does not matter. A basis stored in the older flat form (before this check existed) does not count as holding.
   */
  async stillSo(userId: number, basis: Partial<ProposalBasis> | null): Promise<boolean> {
    if (!basis?.nodes) return false;
    const ids = Object.keys(basis.nodes).map(Number);
    // Trashed ones too: their fingerprint differs, so they count as changed rather than as gone unnoticed.
    const found = ids.length ? await this.nodes.find({ where: { id: In(ids) }, withDeleted: true }) : [];
    const now = new Map(found.map((n) => [n.id, nodeVersion(n)]));
    if (Object.entries(basis.nodes).some(([id, version]) => now.get(Number(id)) !== version)) return false;
    if (basis.tree !== undefined && (await this.tree(ids)).version !== basis.tree) return false;
    if (!basis.readers) return true;
    const known = new Set(basis.readers.ids);
    try {
      const readers = await this.readersAt(userId, basis.readers.parentId, found);
      return [...readers].every((id) => known.has(id));
    } catch (error) {
      if (error instanceof NotFoundException) return false; // where it should go is gone
      throw error;
    }
  }

  async assess(kinds: readonly ApprovalKind[], req: AuthRequest): Promise<Risk | null> {
    const route = `${req.method.toUpperCase()} ${(req.route as { path?: string } | undefined)?.path ?? ''}`;
    if (!(APPROVAL_ROUTES as readonly string[]).includes(route)) {
      throw new InternalServerErrorException(`No approval rule for ${route}`);
    }
    const on = (kind: ApprovalKind) => kinds.includes(kind);
    const userId = req.user.userId;
    const body = bodyOf(req);
    const id = idOf((req.params as Record<string, string>).id);
    switch (route as ApprovalRoute) {
      case 'DELETE /nodes/:id':
      case 'DELETE /tasks/:id':
      case 'DELETE /projects/:id':
        return on('delete') && id ? this.deleteNode(userId, id) : null;
      case 'DELETE /ideas/:id':
        return on('delete') && id ? this.deleteIdea(userId, id) : null;
      case 'PATCH /nodes/:id/move':
        return on('move') && id ? this.moveNode(userId, id, body.parentId ?? null) : null;
      case 'PUT /nodes/:id':
      case 'PUT /tasks/:id':
      case 'PUT /projects/:id': {
        const parentId = normalizeParentRefs(body).parentId;
        return on('move') && id && parentId !== undefined ? this.moveNode(userId, id, parentId) : null;
      }
      case 'PUT /ideas/:id':
        return on('move') && id && body.projectId !== undefined ? this.moveIdea(userId, id, body.projectId) : null;
      case 'POST /ideas/:id/convert':
        return on('move') && id && body.to === 'task' ? this.convertIdea(userId, id) : null;
      case 'POST /comments': {
        const taskId = idOf(body.taskId);
        return on('comment') && taskId && typeof body.content === 'string'
          ? this.comment(userId, taskId, body.content)
          : null;
      }
      case 'POST /tasks/bulk':
        return this.bulk(userId, body, on('bulk'), on('move'));
      case 'POST /tasks/schedule':
        return on('bulk') ? this.schedule(userId, body) : null;
      case 'POST /tasks/:taskId/assignees': {
        const taskId = idOf((req.params as Record<string, string>).taskId);
        const person = idOf(body.userId);
        return on('share') && taskId && person ? this.assign(userId, taskId, person) : null;
      }
    }
  }

  private async deleteNode(userId: number, id: number): Promise<Risk | null> {
    const node = await this.node(id);
    await this.access.assertCanModify(userId, node);
    await this.access.assertCanRemove(userId, node);
    const tree = await this.tree([id]);
    // Projects of somebody else inside do not go with it (`NodeService.remove`).
    const goes = await ownedSubtree(sqlRunner(this.nodes.manager), [id], node.ownerId ?? null, { lock: false });
    return {
      kind: 'delete',
      summary: { item: this.item(node), below: goes.liveBelow },
      versions: { nodes: this.versions([node]), tree: tree.version },
    };
  }

  private async deleteIdea(userId: number, id: number): Promise<Risk | null> {
    const idea = await this.ownIdea(userId, id);
    return { kind: 'delete', summary: { item: this.item(idea) }, versions: { nodes: this.versions([idea]) } };
  }

  private async moveNode(userId: number, id: number, parent: unknown): Promise<Risk | null> {
    const parentId = parent === null ? null : idOf(parent);
    if (parent !== null && parentId === null) return null; // malformed: the route refuses it
    const node = await this.node(id);
    await this.access.assertCanModify(userId, node);
    if (parentId === (node.parentId ?? null)) return null;
    await this.access.assertCanReparent(userId, [node.id], parentId);
    const from = await this.placeOf(node.id);
    // A project taken to the top is its own place; a task taken out of everything is personal.
    const to =
      parentId !== null ? await this.placeOf(parentId) : node.type === NodeType.PROJECT ? this.place(node) : null;
    const readers = await this.readersAt(userId, parentId, [node]);
    const stays = from?.id === to?.id;
    // Within one place it is risky only if it opens the node to someone who cannot see it now.
    if (stays && !addsTo(readers, await this.readersOf(userId, node.id))) return null;
    return {
      kind: 'move',
      summary: {
        item: this.item(node),
        from,
        to: stays && parentId !== null ? this.place(await this.node(parentId)) : to,
        audience: readers.size,
      },
      versions: {
        nodes: this.versions([node]),
        tree: (await this.tree([node.id])).version,
        readers: { parentId, ids: [...readers] },
      },
    };
  }

  private async moveIdea(userId: number, id: number, project: unknown): Promise<Risk | null> {
    const projectId = project === null ? null : idOf(project);
    if (project !== null && projectId === null) return null;
    const idea = await this.ownIdea(userId, id);
    if (projectId === (idea.parentId ?? null)) return null;
    if (projectId !== null) await this.access.assertProject(userId, projectId, Access.READ);
    const from = idea.parentId != null ? await this.placeOf(idea.parentId) : null;
    const to = projectId !== null ? await this.placeOf(projectId) : null;
    if (from?.id === to?.id) return null;
    const readers = await this.readersAt(userId, projectId, [idea]);
    return {
      kind: 'move',
      summary: { item: this.item(idea), from, to, audience: readers.size },
      versions: { nodes: this.versions([idea]), readers: { parentId: projectId, ids: [...readers] } },
    };
  }

  /** The idea becomes a task in the project it is attached to: its text is then read there. */
  private async convertIdea(userId: number, id: number): Promise<Risk | null> {
    const idea = await this.ownIdea(userId, id);
    if (idea.parentId == null) return null;
    await this.access.assertCanUseAsParent(userId, idea.parentId, NodeType.TASK);
    const readers = await this.readersAt(userId, idea.parentId, [idea]);
    return {
      kind: 'move',
      summary: {
        item: this.item(idea),
        from: null,
        to: await this.placeOf(idea.parentId),
        audience: readers.size,
      },
      versions: { nodes: this.versions([idea]), readers: { parentId: idea.parentId, ids: [...readers] } },
    };
  }

  private async comment(userId: number, taskId: number, text: string): Promise<Risk | null> {
    await this.access.assertWrite(userId, taskId);
    const task = await this.node(taskId);
    const readers = await this.readersOf(userId, taskId);
    if (!readers.size) return null;
    return {
      kind: 'comment',
      summary: { item: this.item(task), text, audience: readers.size },
      // The task's version is not kept: a comment does not depend on what the task says.
      versions: { nodes: {}, readers: { parentId: taskId, ids: [...readers] } },
    };
  }

  /**
   * Assigning a top-level personal task to someone who cannot see it opens it, and all below it, to them. Everything
   * else the route allows shares nothing; what it refuses (400: TaskAssigneeController.add) is left to it.
   */
  private async assign(userId: number, taskId: number, personId: number): Promise<Risk | null> {
    const task = await this.node(taskId);
    if (task.type !== NodeType.TASK) throw new NotFoundException();
    await this.access.assertWrite(userId, taskId);
    if ((await this.access.level(personId, taskId)) >= Access.READ) return null;
    const allowed =
      task.parentId == null &&
      !usesLimitedToken() &&
      (await this.access.level(userId, taskId)) >= Access.ADMIN &&
      (await this.teams.isSelfOrManagedTeamMember(userId, personId));
    if (!allowed) return null;
    await this.users.assertActive(personId);
    const person = await this.users.findByIdSafe(personId);
    if (!person) return null;
    const tree = await this.tree([taskId]);
    return {
      kind: 'share',
      summary: {
        item: this.item(task),
        below: tree.below,
        person: { id: person.id, username: person.username, name: person.name ?? null },
      },
      versions: { nodes: this.versions([task]), tree: tree.version },
    };
  }

  private async bulk(userId: number, body: Body, bulkOn: boolean, moveOn: boolean): Promise<Risk | null> {
    const ids = Array.isArray(body.ids) ? body.ids.map(idOf) : [];
    if (!ids.length || ids.some((id) => id === null)) return null;
    const data = body.data !== null && typeof body.data === 'object' ? (body.data as Body) : {};
    const parent = normalizeParentRefs(data).parentId;
    const many = bulkOn && ids.length > BULK_APPROVAL_OVER;
    if (!many && !(moveOn && parent !== undefined)) return null;
    const tasks = await this.visible(userId, ids as number[]);
    let to: Place | undefined;
    let readers: Set<number> | undefined;
    let parentId: number | null = null;
    if (parent !== undefined) {
      parentId = parent === null ? null : idOf(parent);
      if (parent !== null && parentId === null) return null;
      await this.access.assertCanReparent(
        userId,
        tasks.map((t) => t.id),
        parentId,
      );
      to = parentId !== null ? await this.placeOf(parentId) : null;
      readers = await this.readersAt(userId, parentId, tasks);
      let leaving = false;
      let opening = false;
      // Tasks under one parent are in one place with the same readers: look once.
      for (const t of new Map(tasks.map((x) => [x.parentId != null ? `p${x.parentId}` : `t${x.id}`, x])).values()) {
        if ((await this.placeOf(t.id))?.id !== to?.id) leaving = true;
        else if (addsTo(readers, await this.readersOf(userId, t.id))) opening = true;
      }
      if (!many && !leaving && !opening) return null;
      if (!leaving && opening && parentId !== null) to = this.place(await this.node(parentId));
    }
    const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, clip(v)]));
    return {
      kind: many ? 'bulk' : 'move',
      summary: {
        item: this.item(tasks[0]),
        count: tasks.length,
        titles: tasks.slice(0, MAX_TITLES).map(titleOf),
        fields,
        ...(to !== undefined ? { to, audience: readers?.size } : {}),
      },
      versions: {
        nodes: this.versions(tasks),
        ...(readers
          ? {
              tree: (await this.tree(tasks.map((t) => t.id))).version,
              readers: { parentId, ids: [...readers] },
            }
          : {}),
      },
    };
  }

  private async schedule(userId: number, body: Body): Promise<Risk | null> {
    const changes = Array.isArray(body.changes) ? (body.changes as unknown[]) : [];
    if (changes.length <= BULK_APPROVAL_OVER) return null;
    const asked = changes.map((c) => (c !== null && typeof c === 'object' ? (c as Body) : {}));
    const ids = asked.map((c) => idOf(c.id));
    if (ids.some((id) => id === null)) return null;
    const tasks = await this.visible(userId, ids as number[]);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const zone = await this.timeZone(userId);
    const newDate = (v: unknown, hasTime: boolean) =>
      typeof v === 'string' ? when(hasTime ? parseDate(v) : toWholeDay(v, zone), hasTime) : null;
    return {
      kind: 'bulk',
      summary: {
        item: this.item(tasks[0]),
        count: tasks.length,
        titles: tasks.slice(0, MAX_TITLES).map(titleOf),
        dates: asked.slice(0, MAX_TITLES).map((c) => {
          const t = byId.get(idOf(c.id)!)!;
          return {
            id: t.id,
            title: titleOf(t),
            from: { start: when(t.startDate, t.startHasTime), due: when(t.dueDate, t.dueHasTime) },
            to: { start: newDate(c.startDate, t.startHasTime), due: newDate(c.dueDate, t.dueHasTime) },
          };
        }),
      },
      versions: { nodes: this.versions(tasks) },
    };
  }

  /** The tasks, in the order asked, every one of which the caller may change (like the route: 404, 403). */
  private async visible(userId: number, ids: number[]): Promise<Node[]> {
    const unique = [...new Set(ids)];
    const found = new Map((await this.nodes.findBy({ id: In(unique) })).map((n) => [n.id, n]));
    const out: Node[] = [];
    for (const id of unique) {
      const n = found.get(id);
      if (!n || n.type !== NodeType.TASK) throw new NotFoundException();
      await this.access.assertWrite(userId, id);
      out.push(n);
    }
    return out;
  }

  private async node(id: number): Promise<Node> {
    const node = await this.nodes.findOneBy({ id });
    if (!node) throw new NotFoundException();
    return node;
  }

  /** Only the creator may change or delete an idea (IdeaService.assertOwn): anyone else gets 404, like the route. */
  private async ownIdea(userId: number, id: number): Promise<Node> {
    const idea = await this.nodes.findOneBy({ id, type: NodeType.IDEA });
    if (!idea || idea.createdBy !== userId) throw new NotFoundException();
    return idea;
  }

  /** The top-level project above the node (itself for a top-level project), or null when it is in none. */
  private async placeOf(id: number): Promise<Place> {
    const q = sqlRunner(this.nodes.manager);
    const projectId = (await projectIdsOf(q, [id])).get(id);
    if (projectId === undefined) return null;
    const chain = await projectAncestors(q, [projectId]);
    const top = chain.length ? chain[chain.length - 1].id : projectId;
    return this.place(await this.node(top));
  }

  private place(n: Node): Place {
    return { id: n.id, name: titleOf(n) };
  }

  /** What is live at and below the nodes: how much besides them, and a fingerprint of exactly which. */
  private async tree(ids: number[]): Promise<{ below: number; version: string }> {
    const all = await subtreeIds(sqlRunner(this.nodes.manager), ids, 'live');
    return { below: all.length - ids.length, version: sha256(all.sort((a, b) => a - b).join(',')) };
  }

  /**
   * Who besides the user could read `nodes` once they are under `parentId` (null: at the top level, where only what a
   * node itself is shared with counts). Only their number is ever shown: the share list itself is for Managers.
   */
  private async readersAt(userId: number, parentId: number | null, nodes: Node[]): Promise<Set<number>> {
    const people = parentId === null ? new Set<number>() : await this.readersOf(userId, parentId);
    // A project keeps its own grants wherever it goes; a task's creator and assignees count only at the top.
    const projects = nodes.filter((n) => n.type === NodeType.PROJECT);
    await this.addProjectPeople(people, projects);
    if (parentId === null) {
      await this.addTaskPeople(
        people,
        nodes.filter((n) => n.type === NodeType.TASK),
      );
    }
    people.delete(userId);
    return people;
  }

  /**
   * Who besides the user can read this task or project now: the owners and people and teams given access to its
   * project or a project above it, or for a personal task the creator and the assignees of its top-level task.
   */
  private async readersOf(userId: number, id: number): Promise<Set<number>> {
    const q = sqlRunner(this.nodes.manager);
    const people = new Set<number>();
    const projectId = (await projectIdsOf(q, [id])).get(id);
    if (projectId !== undefined) {
      await this.addProjectPeople(people, await projectAncestors(q, [projectId]));
    } else {
      let top = await this.node(id);
      for (let depth = 0; top.parentId != null && depth < 64; depth++) top = await this.node(top.parentId);
      await this.addTaskPeople(people, [top]);
    }
    people.delete(userId);
    return people;
  }

  private async addProjectPeople(
    people: Set<number>,
    projects: { id: number; ownerId?: number | null }[],
  ): Promise<void> {
    if (!projects.length) return;
    for (const p of projects) if (p.ownerId != null) people.add(p.ownerId);
    const ids = [...new Set(projects.map((p) => p.id))];
    const marks = ids.map(() => '?').join(',');
    const rows = await sqlRunner(this.nodes.manager)<{ userId: number }>(
      `SELECT userId FROM project_users WHERE projectId IN (${marks})
       UNION SELECT tm.userId FROM project_teams pt JOIN team_members tm ON tm.teamId = pt.teamId
        WHERE pt.projectId IN (${marks})`,
      [...ids, ...ids],
    );
    for (const r of rows) people.add(Number(r.userId));
  }

  private async addTaskPeople(people: Set<number>, tasks: Node[]): Promise<void> {
    if (!tasks.length) return;
    for (const t of tasks) if (t.createdBy != null) people.add(t.createdBy);
    const rows = await sqlRunner(this.nodes.manager)<{ userId: number }>(
      `SELECT userId FROM task_assignees WHERE nodeId IN (${tasks.map(() => '?').join(',')})`,
      tasks.map((t) => t.id),
    );
    for (const r of rows) people.add(Number(r.userId));
  }

  private async timeZone(userId: number): Promise<string> {
    const [user] = await sqlRunner(this.nodes.manager)<{ timezone: string | null }>(
      'SELECT timezone FROM users WHERE id = ?',
      [userId],
    );
    return safeTimeZone(user?.timezone);
  }

  private item(n: Node): { id: number; type: string; title: string } {
    return { id: n.id, type: n.type, title: titleOf(n) };
  }

  private versions(nodes: Node[]): Record<string, string> {
    return Object.fromEntries(nodes.map((n) => [String(n.id), nodeVersion(n)]));
  }
}
