import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { BULK_APPROVAL_OVER, type ApprovalKind } from '../../common/agent-approval';
import type { AuthRequest } from '../../common/auth-user';
import { sqlRunner } from '../../common/sql';
import { sha256 } from '../../common/tokens';
import { Access, NodeAccessService } from '../node/node-access.service';
import { Node, NodeType } from '../node/node.entity';
import { normalizeParentRefs } from '../node/node-payload';
import { projectAncestors, projectIdsOf, subtreeIds } from '../node/node-sql';
import type { ProposalSummary } from './agent-proposal.entity';

/** A request that must wait for the owner's approval. */
export interface Risk {
  kind: ApprovalKind;
  summary: ProposalSummary;
  /** A fingerprint of each task, project or idea it is about (`nodeVersion`), by id. */
  versions: Record<string, string>;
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
const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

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
  ) {}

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
    }
  }

  private async deleteNode(userId: number, id: number): Promise<Risk | null> {
    const node = await this.node(id);
    await this.access.assertCanModify(userId, node);
    await this.access.assertCanRemove(userId, node);
    const below = (await subtreeIds(sqlRunner(this.nodes.manager), [id], 'live')).length - 1;
    return { kind: 'delete', summary: { item: this.item(node), below }, versions: this.versions([node]) };
  }

  private async deleteIdea(userId: number, id: number): Promise<Risk | null> {
    const idea = await this.ownIdea(userId, id);
    return { kind: 'delete', summary: { item: this.item(idea) }, versions: this.versions([idea]) };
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
    if (from?.id === to?.id) return null;
    return {
      kind: 'move',
      summary: { item: this.item(node), from, to, audience: await this.audienceOfParent(userId, parentId) },
      versions: this.versions([node]),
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
    return {
      kind: 'move',
      summary: { item: this.item(idea), from, to, audience: await this.audienceOfParent(userId, projectId) },
      versions: this.versions([idea]),
    };
  }

  /** The idea becomes a task in the project it is attached to: its text is then read there. */
  private async convertIdea(userId: number, id: number): Promise<Risk | null> {
    const idea = await this.ownIdea(userId, id);
    if (idea.parentId == null) return null;
    await this.access.assertCanUseAsParent(userId, idea.parentId, NodeType.TASK);
    return {
      kind: 'move',
      summary: {
        item: this.item(idea),
        from: null,
        to: await this.placeOf(idea.parentId),
        audience: await this.audienceOfParent(userId, idea.parentId),
      },
      versions: this.versions([idea]),
    };
  }

  private async comment(userId: number, taskId: number, text: string): Promise<Risk | null> {
    await this.access.assertWrite(userId, taskId);
    const task = await this.node(taskId);
    const audience = await this.audienceOfParent(userId, taskId);
    if (!audience) return null;
    // The task's version is not kept: a comment does not depend on what the task says.
    return { kind: 'comment', summary: { item: this.item(task), text, audience }, versions: {} };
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
    let audience: number | undefined;
    if (parent !== undefined) {
      const parentId = parent === null ? null : idOf(parent);
      if (parent !== null && parentId === null) return null;
      await this.access.assertCanReparent(
        userId,
        tasks.map((t) => t.id),
        parentId,
      );
      to = parentId !== null ? await this.placeOf(parentId) : null;
      const places = await Promise.all(tasks.map((t) => this.placeOf(t.id)));
      const leaving = places.some((p) => p?.id !== to?.id);
      if (!many && !leaving) return null;
      if (leaving) audience = await this.audienceOfParent(userId, parentId);
    }
    const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, clip(v)]));
    return {
      kind: many ? 'bulk' : 'move',
      summary: {
        item: this.item(tasks[0]),
        count: tasks.length,
        titles: tasks.slice(0, MAX_TITLES).map(titleOf),
        fields,
        ...(to !== undefined ? { to, audience } : {}),
      },
      versions: this.versions(tasks),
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
    const date = (v: unknown) => (typeof v === 'string' ? v : null);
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
            from: { start: iso(t.startDate), due: iso(t.dueDate) },
            to: { start: date(c.startDate), due: date(c.dueDate) },
          };
        }),
      },
      versions: this.versions(tasks),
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

  /**
   * How many people besides the user can see what is put under `parentId` (null: personal, nobody): the owners and
   * people and teams given access to its project or a project above it, or for a personal task the creator and the
   * assignees of its top-level task. Only a number: the share list itself is for Managers.
   */
  private async audienceOfParent(userId: number, parentId: number | null): Promise<number> {
    if (parentId === null) return 0;
    const q = sqlRunner(this.nodes.manager);
    const people = new Set<number>();
    const projectId = (await projectIdsOf(q, [parentId])).get(parentId);
    if (projectId !== undefined) {
      const chain = await projectAncestors(q, [projectId]);
      const ids = [...new Set(chain.map((r) => r.id))];
      for (const r of chain) if (r.ownerId != null) people.add(r.ownerId);
      if (ids.length) {
        const marks = ids.map(() => '?').join(',');
        const rows = await q<{ userId: number }>(
          `SELECT userId FROM project_users WHERE projectId IN (${marks})
           UNION SELECT tm.userId FROM project_teams pt JOIN team_members tm ON tm.teamId = pt.teamId
            WHERE pt.projectId IN (${marks})`,
          [...ids, ...ids],
        );
        for (const r of rows) people.add(Number(r.userId));
      }
    } else {
      let top = await this.node(parentId);
      for (let depth = 0; top.parentId != null && depth < 64; depth++) top = await this.node(top.parentId);
      if (top.createdBy != null) people.add(top.createdBy);
      const rows = await q<{ userId: number }>('SELECT userId FROM task_assignees WHERE nodeId = ?', [top.id]);
      for (const r of rows) people.add(Number(r.userId));
    }
    people.delete(userId);
    return people.size;
  }

  private item(n: Node): { id: number; type: string; title: string } {
    return { id: n.id, type: n.type, title: titleOf(n) };
  }

  private versions(nodes: Node[]): Record<string, string> {
    return Object.fromEntries(nodes.map((n) => [String(n.id), nodeVersion(n)]));
  }
}
