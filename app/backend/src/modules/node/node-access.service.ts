import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Node, NodeType } from './node.entity';
import { Permission } from '../project-user/project-user.entity';
import { currentUser, tokenLimitOf } from '../../common/request-context';
import { sqlRunner } from '../../common/sql';
import { grantCovers, TOKEN_LIMITED, type TokenGrant } from '../../common/token-limit';
import type { TokenScope } from '../../common/token-scope';
import { type ArchivedRoot, archivedRootsOf, personalRootsOf, projectAncestors, projectIdsOf } from './node-sql';

/** Access levels, ordered. */
export enum Access {
  NONE = 0,
  READ = 1,
  WRITE = 2,
  ADMIN = 3,
}

const PERMISSION_LEVEL: Record<string, Access> = {
  read: Access.READ,
  write: Access.WRITE,
  admin: Access.ADMIN,
};

/** The permission name for an access level; undefined for NONE. */
export function permissionName(level: Access): Permission | undefined {
  if (level === Access.ADMIN) return Permission.ADMIN;
  if (level === Access.WRITE) return Permission.WRITE;
  return level === Access.READ ? Permission.READ : undefined;
}

/** The fields of a project that its access check needs. */
type ProjectRef = { id: number; ownerId?: number | null };

const MAX_DEPTH = 32;

/** Fields a client may never set directly on a node (identity / ownership / bookkeeping). */
const PROTECTED_NODE_FIELDS = [
  // Not a stored field: which cycle a tick is for, read by PUT /tasks/:id itself.
  'cycleDue',
  // Nor this one: the text an edit started from (NodeService.update).
  'descriptionWas',
  'repeatZone',
  'repeatAnchor',
  'id',
  'ownerId',
  'createdBy',
  'parent',
  'children',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'deletedBy',
  // The creator's Inbox flag: set and cleared only by the dedicated paths (task create/update, ideas).
  'inbox',
  // Changed only through the archive/unarchive endpoints (an archived subtree is read-only).
  'isArchived',
] as const;

/** What a move does to who can read the node, the mover aside. */
export interface AudienceChange {
  opens: boolean;
  closes: boolean;
}

/** Message of the 409 a change to an archived node (or anything below one) gets. */
export const ARCHIVED_MESSAGE = 'This item is archived. Restore it before making changes.';
/** Message of the 403 when a move would hand someone else's task to other owners. */
export const MOVE_NEEDS_OWNER =
  'Only the project owner can move a task to a project with another owner or out of the project';
/** Message of the 409 when unarchiving something whose archived parent keeps it read-only. */
export const ARCHIVED_PARENT_MESSAGE = 'This item is inside an archived project. Restore that project instead.';

/**
 * Single source of truth for "who may do what to a node (project or task)".
 *
 * - A project: owner => ADMIN; otherwise the best permission granted through
 *   `project_users` or through a team (`project_teams` + `team_members`). A subproject inherits:
 *   what the user has on any project above it counts too (owning a parent => ADMIN), so sharing
 *   a project shares its subprojects, and a subproject can add grants but never take them away.
 * - A task inside a project: exactly the access the user has on that project
 *   (being the task's creator adds nothing, so removing someone from a project
 *   also removes their access to what they created there).
 * - A personal task (no project above it): the creator of its top-level task => ADMIN, for the whole tree;
 *   a user assigned to the top-level task (`task_assignees`) => WRITE (also on subtasks they created).
 * - An idea: always NONE here (see IdeaService); a parent project never grants access to it.
 * - Anything else (including nodes with no owner / creator and no grant): NONE.
 *   Missing ownership information never grants access.
 *
 * A request with an API token limited to chosen projects gets the lower of this and what the token may do in the
 * project (`withinToken`): the closest listed project at or above it decides, and anything outside is NONE.
 */
@Injectable()
export class NodeAccessService {
  constructor(
    @InjectRepository(Node)
    private readonly nodeRepository: Repository<Node>,
  ) {}

  /** Highest access `userId` has on the node, or NONE (also when the node does not exist). */
  async level(userId: number, nodeId: number, withDeleted = false): Promise<Access> {
    const start = await this.nodeRepository.findOne({ where: { id: nodeId }, withDeleted });
    if (!start) return Access.NONE;
    // Ideas are private to their creator (and teams they are shared with) and are checked only in IdeaService:
    // here they never grant access, not even through the project they hang under.
    if (start.type === NodeType.IDEA) return Access.NONE;

    // Climb to the closest project; its grants decide. Creator-ADMIN applies only
    // to personal tasks whose chain verifiably ends at a root without a project.
    let cur: Node | null = start;
    for (let depth = 0; cur && depth < MAX_DEPTH; depth++) {
      if (cur.type === NodeType.PROJECT) return (await this.projectLevels(userId, [cur.id])).get(cur.id) ?? Access.NONE;
      if (cur.parentId == null) {
        if (start.type !== NodeType.TASK) return Access.NONE;
        const personal = tokenLimitOf(userId)?.limit.personal;
        // Only the creator of the top-level task owns the tree: someone who created a subtask in it (an assignee)
        // gets only what assignment gives, and loses it with the assignment.
        if (cur.type === NodeType.TASK && cur.createdBy != null && cur.createdBy === userId)
          return this.withinToken(userId, Access.ADMIN, personal);
        // A personal task's assignee may work on it (and its subtasks): WRITE, never ADMIN.
        return cur.type === NodeType.TASK && (await this.isAssignee(userId, cur.id))
          ? this.withinToken(userId, Access.WRITE, personal)
          : Access.NONE;
      }
      cur = await this.nodeRepository.findOne({ where: { id: cur.parentId }, withDeleted });
    }
    return Access.NONE; // broken or over-deep chain: fail closed
  }

  /**
   * `level()` for many nodes at once, in a fixed number of queries. Unknown ids and ideas are NONE.
   */
  async levels(userId: number, ids: number[]): Promise<Map<number, Access>> {
    const unique = [...new Set(ids)];
    const out = new Map<number, Access>(unique.map((id) => [id, Access.NONE]));
    if (!unique.length) return out;
    const nodes = await this.nodeRepository.find({ where: { id: In(unique) }, select: { id: true, type: true } });
    const live = nodes.filter((n) => n.type !== NodeType.IDEA);
    const projectOf = await projectIdsOf(
      sqlRunner(this.nodeRepository.manager),
      live.map((n) => n.id),
    );
    const projectIds = [...new Set(projectOf.values())];
    const byProject = await this.projectLevels(userId, projectIds);
    const personal = await this.personalLevels(
      userId,
      live.filter((n) => !projectOf.has(n.id)).map((n) => n.id),
    );
    for (const n of live) {
      const pid = projectOf.get(n.id);
      out.set(n.id, (pid != null ? byProject.get(pid) : personal.get(n.id)) ?? Access.NONE);
    }
    return out;
  }

  /** The personal part of `level()` for tasks outside any project: ADMIN for the creator of the top-level task, WRITE for its assignee. */
  private async personalLevels(userId: number, ids: number[]): Promise<Map<number, Access>> {
    if (!ids.length) return new Map();
    const q = sqlRunner(this.nodeRepository.manager);
    const roots = await personalRootsOf(q, ids);
    const foreign = [...new Set([...roots.values()].filter((r) => r.createdBy !== userId).map((r) => r.id))];
    const assigned = new Set(
      foreign.length
        ? (
            await q<{ nodeId: number }>(
              `SELECT nodeId FROM task_assignees WHERE userId = ? AND nodeId IN (${foreign.map(() => '?').join(',')})`,
              [userId, ...foreign],
            )
          ).map((r) => Number(r.nodeId))
        : [],
    );
    const grant = tokenLimitOf(userId)?.limit.personal;
    return new Map(
      [...roots].map(([id, root]) => {
        const level = root.createdBy === userId ? Access.ADMIN : assigned.has(root.id) ? Access.WRITE : Access.NONE;
        return [id, level === Access.NONE ? level : this.withinToken(userId, level, grant)];
      }),
    );
  }

  /** `assertWrite` for many tasks at once, answering like a check of one after the other; anything but a task is a 404. */
  async assertWriteTasks(userId: number, ids: number[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const tasks = await this.nodeRepository.find({
      where: { id: In(unique), type: NodeType.TASK },
      select: { id: true },
    });
    const known = new Set(tasks.map((t) => t.id));
    const levels = await this.levels(userId, [...known]);
    const archived = await archivedRootsOf(sqlRunner(this.nodeRepository.manager), [...known]);
    for (const id of unique) {
      if (!known.has(id)) throw new NotFoundException();
      this.check(levels.get(id) ?? Access.NONE, Access.WRITE);
      if (archived.has(id)) throw new ConflictException(ARCHIVED_MESSAGE);
    }
  }

  /**
   * The user's own level, lowered to what the limited API token of this request (if any) may do there. With a
   * grant that does not cover what the route needs, the token may still read. A route that only reads reports
   * the level of someone who could change things only to a token that can.
   */
  private withinToken(userId: number, level: Access, grant: TokenGrant | null | undefined): Access {
    const token = tokenLimitOf(userId);
    if (!token) return level;
    if (!grant) return Access.NONE;
    const covered = grantCovers(grant, token.need === 'read' ? 'write' : token.need);
    return covered ? level : (Math.min(level, Access.READ) as Access);
  }

  /** What the limited token may do in each of the projects: the closest listed one at or above it decides. */
  private async tokenGrants(userId: number, projectIds: number[]): Promise<Map<number, TokenGrant>> {
    const out = new Map<number, TokenGrant>();
    const token = tokenLimitOf(userId);
    if (!token || !projectIds.length) return out;
    const chain = await projectAncestors(sqlRunner(this.nodeRepository.manager), [...new Set(projectIds)]);
    for (const r of chain) {
      const grant = token.limit.projects.get(r.id);
      if (grant && !out.has(r.start)) out.set(r.start, grant); // ordered from the project upwards
    }
    return out;
  }

  /** The scope a limited API token has in each project; null when the request does not use such a token. */
  async tokenScopes(userId: number, projectIds: number[]): Promise<Map<number, TokenScope> | null> {
    if (!tokenLimitOf(userId)) return null;
    return new Map([...(await this.tokenGrants(userId, projectIds))].map(([id, g]) => [id, g.scope]));
  }

  /**
   * For routes whose change needs only read access from a person (reactions): a limited API token must have
   * what the route needs in the very project.
   */
  async assertTokenCovers(userId: number, nodeId: number): Promise<void> {
    const token = tokenLimitOf(userId);
    if (!token) return;
    const projectId = (await projectIdsOf(sqlRunner(this.nodeRepository.manager), [nodeId])).get(nodeId);
    const grant =
      projectId === undefined ? token.limit.personal : (await this.tokenGrants(userId, [projectId])).get(projectId);
    if (!grant || !grantCovers(grant, token.need)) throw new ForbiddenException(TOKEN_LIMITED);
  }

  /**
   * Deleting, restoring, archiving or moving a project takes everything below it along, so a limited API token
   * also needs the right in each subproject that has its own, lower permission.
   */
  private async assertTokenCoversBelow(userId: number, projectId: number): Promise<void> {
    const token = tokenLimitOf(userId);
    if (!token) return;
    const lower = [...token.limit.projects].filter(([, g]) => !grantCovers(g, token.need)).map(([id]) => id);
    const chain = await projectAncestors(sqlRunner(this.nodeRepository.manager), lower);
    if (chain.some((r) => r.id === projectId)) throw new ForbiddenException(TOKEN_LIMITED);
  }

  /** Which of the projects other people can see too: someone else's, or shared (itself or a project above it). */
  async sharedProjects(userId: number, projectIds: number[]): Promise<Set<number>> {
    const out = new Set<number>();
    const q = sqlRunner(this.nodeRepository.manager);
    const chain = await projectAncestors(q, [...new Set(projectIds)]);
    const ids = [...new Set(chain.map((r) => r.id))];
    if (!ids.length) return out;
    const marks = ids.map(() => '?').join(',');
    const rows = await q<{ projectId: number }>(
      `SELECT projectId FROM project_users WHERE projectId IN (${marks})
       UNION SELECT projectId FROM project_teams WHERE projectId IN (${marks})`,
      [...ids, ...ids],
    );
    const shared = new Set(rows.map((r) => Number(r.projectId)));
    for (const r of chain) if (r.ownerId !== userId || shared.has(r.id)) out.add(r.start);
    return out;
  }

  private async isAssignee(userId: number, taskId: number): Promise<boolean> {
    const rows: unknown[] = await this.nodeRepository.manager.query(
      'SELECT 1 FROM task_assignees WHERE nodeId = ? AND userId = ? LIMIT 1',
      [taskId, userId],
    );
    return rows.length > 0;
  }

  /**
   * The caller's access to each of the given projects, as a permission name (`read | write | admin`),
   * so clients can tell which projects they may change before trying. Same rules as `level()`.
   */
  async projectPermissions(userId: number, projects: ProjectRef[]): Promise<Map<number, Permission>> {
    const out = new Map<number, Permission>();
    const levels = await this.projectLevels(
      userId,
      projects.map((p) => p.id),
    );
    for (const [id, level] of levels) {
      const name = permissionName(level);
      if (name) out.set(id, name);
    }
    return out;
  }

  /**
   * The user's level on each project: the best of what they own or were granted (directly or through a
   * team) on the project itself or on any project above it. Two queries, whatever the number of projects.
   */
  private async projectLevels(userId: number, projectIds: number[]): Promise<Map<number, Access>> {
    const out = new Map<number, Access>(projectIds.map((id) => [id, Access.NONE]));
    if (!projectIds.length) return out;
    const q = sqlRunner(this.nodeRepository.manager);
    const chain = await projectAncestors(q, [...new Set(projectIds)]);
    const related = [...new Set(chain.map((r) => r.id))];
    const granted = new Map<number, Access>();
    if (related.length) {
      const rows = await q<{ projectId: number; permission: string }>(
        `SELECT g.projectId, g.permission FROM (
           SELECT projectId, userId, permission FROM project_users
           UNION ALL
           SELECT pt.projectId, tm.userId, pt.permission FROM project_teams pt JOIN team_members tm ON tm.teamId = pt.teamId
         ) g
         WHERE g.userId = ? AND g.projectId IN (${related.map(() => '?').join(',')})`,
        [userId, ...related],
      );
      for (const r of rows) {
        const level = PERMISSION_LEVEL[r.permission] ?? Access.NONE;
        granted.set(Number(r.projectId), Math.max(granted.get(Number(r.projectId)) ?? Access.NONE, level) as Access);
      }
    }
    for (const r of chain) {
      const level = r.ownerId != null && r.ownerId === userId ? Access.ADMIN : (granted.get(r.id) ?? Access.NONE);
      out.set(r.start, Math.max(out.get(r.start) ?? Access.NONE, level) as Access);
    }
    if (tokenLimitOf(userId)) {
      const grants = await this.tokenGrants(userId, projectIds);
      for (const [id, level] of out) out.set(id, this.withinToken(userId, level, grants.get(id)));
    }
    return out;
  }

  /** Access to a node in the trash: what the user had before it was deleted (it is still hidden from `assert`). */
  async assertTrashed(userId: number, node: Node): Promise<void> {
    const needed = node.type === NodeType.PROJECT ? Access.ADMIN : Access.WRITE;
    this.check(await this.level(userId, node.id, true), needed);
    if (node.type === NodeType.PROJECT) await this.assertTokenCoversBelow(userId, node.id);
  }

  /** Restoring a trashed node: refused while it would land inside an archived (read-only) subtree. */
  async assertCanRestore(node: Node): Promise<void> {
    const root = await this.archivedRoot(node.id);
    if (root && root.id !== node.id) throw new ConflictException(ARCHIVED_MESSAGE);
  }

  /** The archived node that makes this one read-only (itself or the topmost archived one above it), or null. */
  async archivedRoot(nodeId: number): Promise<ArchivedRoot | null> {
    const roots = await archivedRootsOf(sqlRunner(this.nodeRepository.manager), [nodeId]);
    const root = roots.get(nodeId) ?? null;
    // It may be a project above what the caller can read (a subproject grant, or a limited API token): such a caller
    // learns only that it is archived, not its name.
    const user = currentUser();
    if (root && user && (await this.level(user.userId, root.id)) === Access.NONE) {
      return { ...root, title: null };
    }
    return root;
  }

  /** 409 when the node is archived or sits below an archived node: an archived subtree is read-only. */
  async assertNotArchived(nodeId: number): Promise<void> {
    if (await this.archivedRoot(nodeId)) throw new ConflictException(ARCHIVED_MESSAGE);
  }

  /** Archiving: the rights of `assertCanModify`, and the node must not already be in an archived subtree. */
  async assertCanArchive(userId: number, node: Node): Promise<void> {
    this.check(await this.level(userId, node.id), this.modifyLevel(node));
    if (node.type === NodeType.PROJECT) await this.assertTokenCoversBelow(userId, node.id);
    await this.assertNotArchived(node.id);
  }

  /**
   * Unarchiving: the rights of `assertCanModify`; only the archived root itself can be unarchived
   * (a node below an archived project stays read-only until that project is restored).
   */
  async assertCanUnarchive(userId: number, node: Node): Promise<void> {
    this.check(await this.level(userId, node.id), this.modifyLevel(node));
    if (node.type === NodeType.PROJECT) await this.assertTokenCoversBelow(userId, node.id);
    const root = await this.archivedRoot(node.id);
    if (root && root.id !== node.id) throw new ConflictException(ARCHIVED_PARENT_MESSAGE);
  }

  private modifyLevel(node: Pick<Node, 'type'>): Access {
    return node.type === NodeType.PROJECT ? Access.ADMIN : Access.WRITE;
  }

  /**
   * 404 when the node does not exist *or* the user cannot see it (so ids cannot be probed),
   * 403 only when the user can see it but lacks the needed level. A write (WRITE or ADMIN) to an
   * archived node or anything below one is a 409: an archived subtree is read-only until it is restored.
   */
  async assert(userId: number, nodeId: number, needed: Access): Promise<void> {
    const node = await this.nodeRepository.findOne({ where: { id: nodeId }, select: { id: true } });
    if (!node) throw new NotFoundException();
    this.check(await this.level(userId, nodeId), needed);
    if (needed >= Access.WRITE) await this.assertNotArchived(node.id);
  }

  /** Like assert(), but the node must be a *project* (404 for tasks / unknown / invisible ids). */
  async assertProject(userId: number, projectId: number, needed: Access): Promise<void> {
    const node = await this.nodeRepository.findOne({
      where: { id: Number(projectId) },
      select: { id: true, type: true },
    });
    if (!node || node.type !== NodeType.PROJECT) throw new NotFoundException();
    this.check(await this.level(userId, node.id), needed);
    if (needed >= Access.WRITE) await this.assertNotArchived(node.id);
  }

  private check(level: Access, needed: Access): void {
    if (level === Access.NONE) throw new NotFoundException();
    if (level < needed) throw new ForbiddenException();
  }

  assertRead(userId: number, nodeId: number) {
    return this.assert(userId, nodeId, Access.READ);
  }
  assertWrite(userId: number, nodeId: number) {
    return this.assert(userId, nodeId, Access.WRITE);
  }
  /**
   * Taking a copy that outlives the access (duplicating a project, saving a template): needs WRITE, so someone
   * who may only read does not get the whole thing as their own. An archived node may be copied: it does not change.
   */
  async assertCanCopy(userId: number, nodeId: number): Promise<void> {
    this.check(await this.level(userId, nodeId), Access.WRITE);
  }
  assertAdmin(userId: number, nodeId: number) {
    return this.assert(userId, nodeId, Access.ADMIN);
  }

  /**
   * Needed access to modify a node (archive: `assertCanArchive`/`assertCanUnarchive`): ADMIN for a project (owner, ancestor owner or a
   * Manager grant), WRITE for a task. Deleting and moving a project need more: `assertCanRemove`,
   * `assertCanReparent`.
   */
  async assertCanModify(userId: number, node: Node): Promise<void> {
    await this.assert(userId, node.id, this.modifyLevel(node));
  }

  /**
   * Whether the user owns the project or any project above it. Owner-only actions on a project
   * (delete, purge, move) need this: a "Manager" (`admin`) grant may edit, archive and share a
   * project, but not destroy it or take it into another tree. Sees trashed rows too.
   */
  async ownsProjectTree(userId: number, projectId: number): Promise<boolean> {
    const chain = await projectAncestors(sqlRunner(this.nodeRepository.manager), [projectId]);
    return chain.some((r) => r.ownerId != null && r.ownerId === userId);
  }

  /**
   * Who owns a live project or task: the closest project it belongs to (whose owner, or the owner of a
   * project above it, owns it), or for a personal task the creator of its top-level task. Null for an
   * unknown, trashed (unless `withDeleted`) or idea node, or a broken chain.
   */
  async ownerContext(
    nodeId: number,
    withDeleted = false,
  ): Promise<{
    node: Node;
    projectId: number | null;
    personalOwner: number | null;
    personalRoot: number | null;
  } | null> {
    const node = await this.nodeRepository.findOne({ where: { id: nodeId }, withDeleted });
    if (!node || node.type === NodeType.IDEA) return null;
    let cur: Node | null = node;
    for (let depth = 0; cur && depth < MAX_DEPTH; depth++) {
      if (cur.type === NodeType.PROJECT) return { node, projectId: cur.id, personalOwner: null, personalRoot: null };
      if (cur.parentId == null) {
        return cur.type === NodeType.TASK
          ? { node, projectId: null, personalOwner: cur.createdBy ?? null, personalRoot: cur.id }
          : null;
      }
      cur = await this.nodeRepository.findOne({ where: { id: cur.parentId }, withDeleted });
    }
    return null;
  }

  /**
   * Whether the user owns the node: a project or a task in a project needs `ownsProjectTree` of that
   * project; a personal task needs having created its top-level task (an assignee who added a subtask
   * does not own it). Publishing a node outside the app (share links) needs this.
   */
  async ownsNode(userId: number, nodeId: number, withDeleted = false): Promise<boolean> {
    const ctx = await this.ownerContext(nodeId, withDeleted);
    if (!ctx) return false;
    if (ctx.projectId !== null) return this.ownsProjectTree(userId, ctx.projectId);
    return ctx.personalOwner !== null && ctx.personalOwner === userId;
  }

  /**
   * Everybody who can read a task or project: the owners of its project and the projects above it and the people and
   * teams these are shared with, or for a personal task the creator and the assignees of its top-level task.
   */
  async readersOf(nodeId: number): Promise<Set<number>> {
    const ctx = await this.ownerContext(nodeId);
    if (!ctx) return new Set();
    const q = sqlRunner(this.nodeRepository.manager);
    if (ctx.projectId !== null) return this.projectReaders(ctx.projectId);
    const rows = await q<{ userId: number }>('SELECT userId FROM task_assignees WHERE nodeId = ?', [ctx.personalRoot]);
    const people = new Set(rows.map((r) => Number(r.userId)));
    if (ctx.personalOwner !== null) people.add(ctx.personalOwner);
    return people;
  }

  /**
   * Who could read `nodes` once they are under `parentId` (null: at the top level, where only what a node itself is
   * shared with counts).
   */
  async readersAt(parentId: number | null, nodes: Node[]): Promise<Set<number>> {
    const people = parentId === null ? new Set<number>() : await this.readersOf(parentId);
    // A project keeps its own grants wherever it goes; a task's creator and assignees count only at the top.
    const projects = nodes.filter((n) => n.type === NodeType.PROJECT);
    for (const id of await this.projectPeople(projects)) people.add(id);
    const tasks = parentId === null ? nodes.filter((n) => n.type === NodeType.TASK) : [];
    for (const t of tasks) if (t.createdBy != null) people.add(t.createdBy);
    if (tasks.length) {
      const rows = await sqlRunner(this.nodeRepository.manager)<{ userId: number }>(
        `SELECT userId FROM task_assignees WHERE nodeId IN (${tasks.map(() => '?').join(',')})`,
        tasks.map((t) => t.id),
      );
      for (const r of rows) people.add(Number(r.userId));
    }
    return people;
  }

  /**
   * Whether moving the node under `parentId` lets somebody else see it, or takes it from somebody who sees it now.
   * Only yes or no: who that is, is for Managers.
   */
  async audienceChange(userId: number, node: Node, parentId: number | null): Promise<AudienceChange> {
    const before = await this.readersOf(node.id);
    const after = await this.readersAt(parentId, [node]);
    const gains = (to: Set<number>, from: Set<number>) => [...to].some((id) => id !== userId && !from.has(id));
    return { opens: gains(after, before), closes: gains(before, after) };
  }

  /** Whether this very project is shared with the user directly. */
  async hasOwnGrant(userId: number, projectId: number): Promise<boolean> {
    const rows = await sqlRunner(this.nodeRepository.manager)<{ one: number }>(
      'SELECT 1 AS one FROM project_users WHERE userId = ? AND projectId = ? LIMIT 1',
      [userId, projectId],
    );
    return rows.length > 0;
  }

  /** Everybody who can read a project, or could before it went to the trash. */
  async projectReaders(projectId: number): Promise<Set<number>> {
    return this.projectPeople(await projectAncestors(sqlRunner(this.nodeRepository.manager), [projectId]));
  }

  /** The owners of these very projects and everybody they are shared with. */
  async projectPeople(projects: { id: number; ownerId?: number | null }[]): Promise<Set<number>> {
    const people = new Set<number>();
    if (!projects.length) return people;
    for (const p of projects) if (p.ownerId != null) people.add(p.ownerId);
    const ids = [...new Set(projects.map((p) => p.id))];
    const marks = ids.map(() => '?').join(',');
    const rows = await sqlRunner(this.nodeRepository.manager)<{ userId: number }>(
      `SELECT userId FROM project_users WHERE projectId IN (${marks})
       UNION SELECT tm.userId FROM project_teams pt JOIN team_members tm ON tm.teamId = pt.teamId
        WHERE pt.projectId IN (${marks})`,
      [...ids, ...ids],
    );
    for (const r of rows) people.add(Number(r.userId));
    return people;
  }

  /**
   * Whether the user is a member of a team the project, or any project above it, is shared with.
   * Only the owner (`ownsProjectTree`) may give anyone else access to the project.
   */
  async inProjectTeams(userId: number, projectId: number): Promise<boolean> {
    const q = sqlRunner(this.nodeRepository.manager);
    const ids = [...new Set((await projectAncestors(q, [projectId])).map((r) => r.id))];
    if (!ids.length) return false;
    const rows = await q<{ one: number }>(
      `SELECT 1 AS one FROM project_teams pt JOIN team_members tm ON tm.teamId = pt.teamId
        WHERE tm.userId = ? AND pt.projectId IN (${ids.map(() => '?').join(',')}) LIMIT 1`,
      [userId, ...ids],
    );
    return rows.length > 0;
  }

  /**
   * Whether the team already has a grant on the project or on a project above it. A Manager may give a team
   * access only then (raise what it has, or repeat it on a subproject); bringing in any other team needs the
   * owner (`ownsProjectTree`), because a team's own managers can add anyone to it afterwards.
   */
  async teamInProjectTeams(teamId: number, projectId: number): Promise<boolean> {
    const q = sqlRunner(this.nodeRepository.manager);
    const ids = [...new Set((await projectAncestors(q, [projectId])).map((r) => r.id))];
    if (!ids.length) return false;
    const rows = await q<{ one: number }>(
      `SELECT 1 AS one FROM project_teams WHERE teamId = ? AND projectId IN (${ids.map(() => '?').join(',')}) LIMIT 1`,
      [teamId, ...ids],
    );
    return rows.length > 0;
  }

  /**
   * Needed access to delete a node: for a project, owning it or a
   * project above it; for a task, the same as `assertCanModify` (call that first).
   */
  async assertCanRemove(userId: number, node: Pick<Node, 'id' | 'type'>): Promise<void> {
    if (node.type !== NodeType.PROJECT) return;
    if (!(await this.ownsProjectTree(userId, node.id))) throw new ForbiddenException();
    await this.assertTokenCoversBelow(userId, node.id);
  }

  /**
   * Deleting a trashed node for good (call `assertTrashed` first): only whoever owns it (`ownsNode`). Others who may
   * delete it only move it to the trash, so the owner can always bring it back.
   */
  async assertCanPurge(userId: number, node: Pick<Node, 'id' | 'type'>): Promise<void> {
    if (!(await this.ownsNode(userId, node.id, true))) throw new ForbiddenException();
    if (node.type === NodeType.PROJECT) await this.assertTokenCoversBelow(userId, node.id);
  }

  /**
   * Check the caller may place a node under `parentId` (create / move / re-parent).
   * `null`/`undefined` parent is allowed (top level, owned by the caller), except that a limited API token
   * creates no top-level projects (they would be outside its reach) and personal tasks only with that right.
   */
  async assertCanUseAsParent(
    userId: number,
    parentId: number | null | undefined,
    type: NodeType = NodeType.PROJECT,
  ): Promise<void> {
    if (parentId === null || parentId === undefined) return this.assertTokenAtTop(userId, type);
    await this.assertWrite(userId, Number(parentId));
  }

  private assertTokenAtTop(userId: number, type: NodeType): void {
    const token = tokenLimitOf(userId);
    if (!token) return;
    const { personal } = token.limit;
    if (type !== NodeType.TASK || !personal || !grantCovers(personal, token.need)) {
      throw new ForbiddenException(TOKEN_LIMITED);
    }
  }

  /**
   * Check the caller may move existing node(s) under `parentId` (null = top level). Besides
   * `assertCanUseAsParent` (write on the target, no cycle): a node in personal space may leave its
   * personal tree (into a project, under another personal task, or to the top level, where it would
   * become its creator's own task) only with ADMIN on it, i.e. only the top-level task's creator may,
   * since the move changes who owns it. An assignee may still re-nest it within the same tree. A task in
   * a project moves with WRITE (checked by the caller via `assertCanModify`/`assertWrite`) only to where the
   * same people own it; anywhere else (a project with other owners, personal space) needs owning the project
   * it leaves, or a collaborator could take the owner's tasks away.
   * Moving a project needs ownership of it or of a project above it (`ownsProjectTree`): its new
   * parent's owner gains ADMIN over it, so a Manager grant must not be able to carry it off.
   */
  async assertCanReparent(userId: number, nodeIds: number[], parentId: number | null): Promise<void> {
    if (parentId !== null) await this.assertWrite(userId, Number(parentId));
    const moving = await this.nodeRepository.find({ where: { id: In(nodeIds) }, select: { id: true, type: true } });
    const projects = moving.filter((n) => n.type === NodeType.PROJECT);
    if (projects.length) await this.assertProjectParent(parentId);
    for (const p of projects) {
      if (!(await this.ownsProjectTree(userId, p.id))) throw new ForbiddenException();
      await this.assertTokenCoversBelow(userId, p.id);
    }
    if (parentId === null) for (const n of moving) this.assertTokenAtTop(userId, n.type);
    for (const id of nodeIds) if (parentId !== null) await this.assertNoCycle(id, Number(parentId));
    const projectOf = await projectIdsOf(
      sqlRunner(this.nodeRepository.manager),
      parentId === null ? nodeIds : [...nodeIds, Number(parentId)],
    );
    const target = parentId === null ? undefined : projectOf.get(Number(parentId));
    const targetRoot = parentId === null || target !== undefined ? null : await this.personalRootOf(Number(parentId));
    const isProject = new Set(projects.map((p) => p.id));
    const owners = await this.projectOwners([...new Set(projectOf.values())]);
    for (const id of nodeIds) {
      if (isProject.has(id)) continue; // checked above
      const source = projectOf.get(id);
      if (source !== undefined) {
        const sameOwners = target !== undefined && owners.get(target) === owners.get(source);
        if (!sameOwners && !(await this.ownsProjectTree(userId, source)))
          throw new ForbiddenException(MOVE_NEEDS_OWNER);
        continue;
      }
      const root = await this.personalRootOf(id);
      if (targetRoot === null || root === null || root !== targetRoot) await this.assert(userId, id, Access.ADMIN);
    }
  }

  /** Who owns each project, itself or through a project above it, as a comparable key. */
  private async projectOwners(projectIds: number[]): Promise<Map<number, string>> {
    const owners = new Map<number, Set<number | null>>();
    for (const r of await projectAncestors(sqlRunner(this.nodeRepository.manager), projectIds)) {
      owners.set(r.start, (owners.get(r.start) ?? new Set()).add(r.ownerId));
    }
    return new Map([...owners].map(([id, set]) => [id, [...set].map(String).sort().join()]));
  }

  /** The top-level task of a personal node's tree; null when a project is above it (or the chain is broken). */
  private async personalRootOf(nodeId: number): Promise<number | null> {
    return (await this.ownerContext(nodeId))?.personalRoot ?? null;
  }

  /** A project goes at the top level or under another project, never under a task (400 otherwise). */
  async assertProjectParent(parentId: number | null | undefined): Promise<void> {
    if (parentId === null || parentId === undefined) return;
    const parent = await this.nodeRepository.findOne({
      where: { id: Number(parentId) },
      select: { id: true, type: true },
    });
    if (parent?.type !== NodeType.PROJECT)
      throw new BadRequestException('A project can only be placed under a project');
  }

  /**
   * Reject a re-parenting that would make a node its own ancestor (or that sits
   * deeper than access checks can follow). Walks up from the new parent.
   */
  async assertNoCycle(nodeId: number, newParentId: number): Promise<void> {
    if (newParentId === nodeId) throw new BadRequestException('A node cannot be its own parent');
    const seen = new Set<number>();
    let cur: number | null = newParentId;
    for (let depth = 0; cur != null; depth++) {
      if (cur === nodeId) throw new BadRequestException('A node cannot be moved under its own descendant');
      if (seen.has(cur) || depth >= MAX_DEPTH - 1) throw new BadRequestException('Invalid or too deeply nested parent');
      seen.add(cur);
      const n: Pick<Node, 'id' | 'parentId'> | null = await this.nodeRepository.findOne({
        where: { id: cur },
        select: { id: true, parentId: true },
      });
      cur = n?.parentId ?? null;
    }
  }

  /** Remove identity/ownership fields a client must not control. */
  sanitize<T extends object>(data: T): Partial<T> {
    const copy: Record<string, unknown> = { ...(data as Record<string, unknown>) };
    for (const f of PROTECTED_NODE_FIELDS) delete copy[f];
    return copy as Partial<T>;
  }
}
