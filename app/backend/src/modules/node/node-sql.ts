import type { SqlRunner } from '../../common/sql';

/**
 * Every hand-written SQL statement on the `nodes` table lives here, and nowhere else (a test enforces
 * it: see `__tests__/no-raw-nodes-sql.spec.ts`). Raw SQL does not get TypeORM's soft-delete filter, so
 * each function says whether it sees trashed rows. Anything that can use the repository or a query
 * builder should, because they hide trashed nodes by themselves.
 */

const CHUNK = 500;
const MAX_TREE_DEPTH = 64;
const marks = (n: number) => Array(n).fill('?').join(',');
function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Condition for a query builder over `node` with the parameter `:uid`: the node is at or below a
 * project the user owns or was granted (directly or via a team), or below a personal top-level task
 * they created or are assigned to. Same rules as NodeAccessService.level(); any depth; cycle-safe.
 * Trashed rows are skipped on the way down, so a trashed subtree never grants anything.
 */
export const VISIBLE_TO_USER_SQL = `node.id IN (
  WITH RECURSIVE tree (id) AS (
    SELECT p.id FROM nodes p
     WHERE p.deletedAt IS NULL AND ((p.type = 'project' AND (
              p.ownerId = :uid
              OR EXISTS (SELECT 1 FROM project_users pu WHERE pu.projectId = p.id AND pu.userId = :uid)
              OR EXISTS (SELECT 1 FROM project_teams pt JOIN team_members tm ON tm.teamId = pt.teamId
                          WHERE pt.projectId = p.id AND tm.userId = :uid)))
        OR (p.type = 'task' AND p.parentId IS NULL AND (
              p.createdBy = :uid
              OR EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.nodeId = p.id AND ta.userId = :uid))))
    UNION
    SELECT c.id FROM nodes c JOIN tree t ON c.parentId = t.id WHERE c.type <> 'idea' AND c.deletedAt IS NULL
  )
  SELECT id FROM tree
)`;

/**
 * Condition for a query builder over `node`, on top of VISIBLE_TO_USER_SQL, for an API token limited to chosen
 * projects: the node is at or below one of `:...tokenProjects`, or (`:tokenPersonal` = 1) belongs to a task
 * outside any project. Trashed rows are skipped on the way down.
 */
export const IN_TOKEN_REACH_SQL = `node.id IN (
  WITH RECURSIVE reach (id) AS (
    SELECT r.id FROM nodes r
     WHERE r.deletedAt IS NULL AND ((r.type = 'project' AND r.id IN (:...tokenProjects))
        OR (:tokenPersonal = 1 AND r.type = 'task' AND r.parentId IS NULL))
    UNION
    SELECT c.id FROM nodes c JOIN reach t ON c.parentId = t.id WHERE c.type <> 'idea' AND c.deletedAt IS NULL
  )
  SELECT id FROM reach
)`;

/**
 * Condition for a query builder over `node`: the node is archived itself or sits below an archived node
 * (archive covers a whole subtree, but only the archived root carries `isArchived`). Live rows only.
 */
export const UNDER_ARCHIVED_SQL = `node.id IN (
  WITH RECURSIVE arch (id) AS (
    SELECT a.id FROM nodes a WHERE a.isArchived = true AND a.deletedAt IS NULL
    UNION
    SELECT c.id FROM nodes c JOIN arch t ON c.parentId = t.id WHERE c.type <> 'idea' AND c.deletedAt IS NULL
  )
  SELECT id FROM arch
)`;

/** An archived node that makes others read-only: the node itself or one above it. */
export interface ArchivedRoot {
  id: number;
  type: string;
  title: string | null;
}

/**
 * For each given node, the topmost archived node among itself and its ancestors (an archived subtree
 * is read-only, and only that root can be unarchived). Nodes outside any archive are not in the result.
 * Sees trashed rows too (a node restored from the trash lands back under its old parents). Cycle-safe.
 */
export async function archivedRootsOf(q: SqlRunner, ids: number[]): Promise<Map<number, ArchivedRoot>> {
  const out = new Map<number, ArchivedRoot>();
  for (const part of chunks(ids)) {
    const rows = await q<{ start: number; id: number; type: string; title: string | null; name: string | null }>(
      `WITH RECURSIVE up (start, id, parentId, isArchived, depth) AS (
         SELECT n.id, n.id, n.parentId, n.isArchived, 0 FROM nodes n WHERE n.id IN (${marks(part.length)})
         UNION ALL
         SELECT u.start, p.id, p.parentId, p.isArchived, u.depth + 1 FROM up u JOIN nodes p ON p.id = u.parentId
          WHERE u.depth < ${MAX_TREE_DEPTH}
       )
       SELECT up.start, n.id, n.type, n.title, n.name FROM up JOIN nodes n ON n.id = up.id
        WHERE up.isArchived = true ORDER BY up.depth ASC`,
      part,
    );
    // Ordered from the node upwards: the last one seen per start is the topmost.
    for (const r of rows) {
      out.set(Number(r.start), { id: Number(r.id), type: r.type, title: r.title ?? r.name ?? null });
    }
  }
  return out;
}

/** Which rows a subtree walk follows: only live ones, all of them (trashed too), or those trashed at exactly this moment. */
export type SubtreeScope = 'live' | 'all' | Date;

/** The given nodes and everything below them (ideas are not part of a subtree). Cycle-safe, any depth. */
export async function subtreeIds(q: SqlRunner, roots: number[], scope: SubtreeScope): Promise<number[]> {
  const all = new Set<number>(roots);
  const cond = scope === 'live' ? 'deletedAt IS NULL' : scope === 'all' ? '1 = 1' : 'deletedAt = ?';
  let frontier = [...roots];
  while (frontier.length) {
    const next: number[] = [];
    for (const part of chunks(frontier)) {
      const params = scope instanceof Date ? [scope, ...part] : part;
      const rows = await q<{ id: number }>(
        `SELECT id FROM nodes WHERE type <> 'idea' AND ${cond} AND parentId IN (${marks(part.length)})`,
        params,
      );
      for (const r of rows) {
        if (!all.has(r.id)) {
          all.add(r.id);
          next.push(r.id);
        }
      }
    }
    frontier = next;
  }
  return [...all];
}

/** Done tasks at any depth below the given nodes (live rows only: it is a cycle of a repeating task). */
export async function doneTaskIdsBelow(q: SqlRunner, parentIds: number[]): Promise<number[]> {
  const rows = await q<{ id: number }>(
    `WITH RECURSIVE tree (id, depth) AS (
       SELECT id, 1 FROM nodes WHERE deletedAt IS NULL AND parentId IN (${marks(parentIds.length)})
       UNION
       SELECT n.id, t.depth + 1 FROM nodes n JOIN tree t ON n.parentId = t.id
        WHERE n.deletedAt IS NULL AND t.depth < ${MAX_TREE_DEPTH}
     )
     SELECT n.id FROM nodes n JOIN tree ON tree.id = n.id WHERE n.type = 'task' AND n.status = 'done'`,
    parentIds,
  );
  return rows.map((r) => r.id);
}

/**
 * The project each node belongs to, found by walking up its parents (live rows only; cycle-safe).
 * Nodes outside any project (personal tasks and their subtasks) are not in the result.
 */
export async function projectIdsOf(q: SqlRunner, ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for (const part of chunks(ids)) {
    const rows = await q<{ start: number; projectId: number }>(
      `WITH RECURSIVE up (start, id, type, parentId, depth) AS (
         SELECT n.id, n.id, n.type, n.parentId, 0 FROM nodes n WHERE n.deletedAt IS NULL AND n.id IN (${marks(part.length)})
         UNION ALL
         SELECT u.start, p.id, p.type, p.parentId, u.depth + 1 FROM up u JOIN nodes p ON p.id = u.parentId
          WHERE p.deletedAt IS NULL AND u.type <> 'project' AND u.depth < ${MAX_TREE_DEPTH}
       )
       SELECT start, id AS projectId FROM up WHERE type = 'project'`,
      part,
    );
    for (const r of rows) out.set(Number(r.start), Number(r.projectId));
  }
  return out;
}

/**
 * Each given project and every project above it (a subproject inherits its parents' grants), with
 * their owners, from each project upwards. The walk climbs only through projects: a project is never placed under a task.
 * Sees trashed rows too (a trashed subtree keeps its shape, and restoring it checks the old access).
 */
export async function projectAncestors(
  q: SqlRunner,
  ids: number[],
): Promise<{ start: number; id: number; ownerId: number | null }[]> {
  const out: { start: number; id: number; ownerId: number | null }[] = [];
  for (const part of chunks(ids)) {
    const rows = await q<{ start: number; id: number; ownerId: number | null }>(
      `WITH RECURSIVE up (start, id, parentId, ownerId, depth) AS (
         SELECT n.id, n.id, n.parentId, n.ownerId, 0 FROM nodes n WHERE n.type = 'project' AND n.id IN (${marks(part.length)})
         UNION ALL
         SELECT u.start, p.id, p.parentId, p.ownerId, u.depth + 1 FROM up u JOIN nodes p ON p.id = u.parentId
          WHERE p.type = 'project' AND u.depth < ${MAX_TREE_DEPTH}
       )
       SELECT start, id, ownerId FROM up ORDER BY start, depth`,
      part,
    );
    for (const r of rows) {
      out.push({ start: Number(r.start), id: Number(r.id), ownerId: r.ownerId == null ? null : Number(r.ownerId) });
    }
  }
  return out;
}

/** One project's own due date in a deadline walk. */
export interface DeadlineRow {
  /** The project the walk started at. */
  start: number;
  /** This project (`start` itself or one above it). */
  id: number;
  dueDate: Date;
  dueHasTime: boolean;
}

/**
 * The due dates of each given project and of every project above it (live rows only; projects without a due
 * date are left out). The strictest of them is the project's effective deadline (`earliestDeadline`).
 */
export async function projectDeadlineChain(q: SqlRunner, projectIds: number[]): Promise<DeadlineRow[]> {
  const out: DeadlineRow[] = [];
  for (const part of chunks(projectIds)) {
    const rows = await q<{ start: number; id: number; dueDate: Date | string | null; dueHasTime: number | boolean }>(
      `WITH RECURSIVE up (start, id, parentId, dueDate, dueHasTime, depth) AS (
         SELECT n.id, n.id, n.parentId, n.dueDate, n.dueHasTime, 0 FROM nodes n
          WHERE n.type = 'project' AND n.deletedAt IS NULL AND n.id IN (${marks(part.length)})
         UNION ALL
         SELECT u.start, p.id, p.parentId, p.dueDate, p.dueHasTime, u.depth + 1 FROM up u JOIN nodes p ON p.id = u.parentId
          WHERE p.type = 'project' AND p.deletedAt IS NULL AND u.depth < ${MAX_TREE_DEPTH}
       )
       SELECT start, id, dueDate, dueHasTime FROM up WHERE dueDate IS NOT NULL`,
      part,
    );
    for (const r of rows) {
      if (r.dueDate == null) continue;
      out.push({
        start: Number(r.start),
        id: Number(r.id),
        dueDate: new Date(r.dueDate),
        dueHasTime: !!Number(r.dueHasTime),
      });
    }
  }
  return out;
}

/** A dated node below a project, for checking it against the project's deadline. */
export interface DatedRow {
  id: number;
  type: 'task' | 'project';
  dueDate: Date;
  dueHasTime: boolean;
}

/**
 * The due dates of everything at any depth below `rootId` (not the root itself) that a deadline applies to:
 * open tasks (done ones are finished) and subprojects. Live rows only.
 */
export async function datedNodesBelow(q: SqlRunner, rootId: number): Promise<DatedRow[]> {
  const ids = (await subtreeIds(q, [rootId], 'live')).filter((id) => id !== rootId);
  const out: DatedRow[] = [];
  for (const part of chunks(ids)) {
    const rows = await q<{
      id: number;
      type: 'task' | 'project';
      dueDate: Date | string;
      dueHasTime: number | boolean;
    }>(
      `SELECT id, type, dueDate, dueHasTime FROM nodes
        WHERE id IN (${marks(part.length)}) AND deletedAt IS NULL AND dueDate IS NOT NULL
          AND (type = 'project' OR (type = 'task' AND (status IS NULL OR status <> 'done')))`,
      part,
    );
    for (const r of rows) {
      out.push({ id: Number(r.id), type: r.type, dueDate: new Date(r.dueDate), dueHasTime: !!Number(r.dueHasTime) });
    }
  }
  return out;
}

export interface RelativeReminderRow {
  id: number;
  daysBefore: number;
  atTime: string;
  dueDate: Date | string | null;
  dueHasTime: number | boolean;
  /** The time zone of whoever set the reminder (null: unknown, counted in UTC). */
  timezone: string | null;
}

/** Reminders set relative to the due date of these nodes, with that due date (live nodes only). */
export async function relativeReminders(q: SqlRunner, nodeIds: number[]): Promise<RelativeReminderRow[]> {
  const out: RelativeReminderRow[] = [];
  for (const part of chunks(nodeIds)) {
    out.push(
      ...(await q<RelativeReminderRow>(
        `SELECT r.id, r.daysBefore, r.atTime, n.dueDate, n.dueHasTime, u.timezone
           FROM task_reminders r
           JOIN nodes n ON n.id = r.nodeId AND n.deletedAt IS NULL
           LEFT JOIN users u ON u.id = r.createdBy
          WHERE r.daysBefore IS NOT NULL AND r.nodeId IN (${marks(part.length)})`,
        part,
      )),
    );
  }
  return out;
}

export async function reopen(q: SqlRunner, ids: number[]): Promise<void> {
  for (const part of chunks(ids)) {
    await q(`UPDATE nodes SET status = 'open', percentDone = 0 WHERE id IN (${marks(part.length)})`, part);
  }
}

/** Put the (live) nodes in the trash, all with the same moment. */
export async function markTrashed(q: SqlRunner, ids: number[], at: Date, by: number | null): Promise<void> {
  for (const part of chunks(ids)) {
    await q(`UPDATE nodes SET deletedAt = ?, deletedBy = ? WHERE deletedAt IS NULL AND id IN (${marks(part.length)})`, [
      at,
      by,
      ...part,
    ]);
  }
}

export async function unmarkTrashed(q: SqlRunner, ids: number[]): Promise<void> {
  for (const part of chunks(ids)) {
    await q(`UPDATE nodes SET deletedAt = NULL, deletedBy = NULL WHERE id IN (${marks(part.length)})`, part);
  }
}

/** Ids of nodes that went to the trash before `cutoff`. */
export async function trashedBefore(q: SqlRunner, cutoff: Date, limit: number): Promise<number[]> {
  const rows = await q<{ id: number }>('SELECT id FROM nodes WHERE deletedAt < ? ORDER BY id LIMIT ?', [cutoff, limit]);
  return rows.map((r) => r.id);
}

/** Remove the rows for good (trashed or not). Callers delete what hangs off them first. */
export async function deleteNodes(q: SqlRunner, ids: number[]): Promise<void> {
  for (const part of chunks(ids)) await q(`DELETE FROM nodes WHERE id IN (${marks(part.length)})`, part);
}

export interface TrashRow {
  id: number;
  type: 'task' | 'project';
  name: string | null;
  title: string | null;
  parentId: number | null;
  deletedAt: Date;
  deletedBy: number | null;
  deletedByName: string | null;
}

/**
 * Candidates for a user's trash: the top of each deleted set (its parent is live, or was trashed at
 * another moment) that the user deleted, created or owns, or that sits directly in a live project
 * they belong to. The caller still checks access per row.
 */
export async function trashRoots(q: SqlRunner, userId: number, limit: number): Promise<TrashRow[]> {
  return q<TrashRow>(
    `SELECT n.id, n.type, n.name, n.title, n.parentId, n.deletedAt, n.deletedBy, u.username AS deletedByName
       FROM nodes n
       LEFT JOIN users u ON u.id = n.deletedBy
       LEFT JOIN nodes p ON p.id = n.parentId
      WHERE n.deletedAt IS NOT NULL AND n.type <> 'idea'
        AND (p.id IS NULL OR p.deletedAt IS NULL OR p.deletedAt <> n.deletedAt)
        AND (n.deletedBy = ? OR n.ownerId = ? OR n.createdBy = ?
             OR (p.type = 'project' AND p.deletedAt IS NULL AND (
                   p.ownerId = ?
                   OR EXISTS (SELECT 1 FROM project_users pu WHERE pu.projectId = p.id AND pu.userId = ?)
                   OR EXISTS (SELECT 1 FROM project_teams pt JOIN team_members tm ON tm.teamId = pt.teamId
                               WHERE pt.projectId = p.id AND tm.userId = ?))))
      ORDER BY n.deletedAt DESC, n.id DESC
      LIMIT ?`,
    [userId, userId, userId, userId, userId, userId, limit],
  );
}

// ---- account export and deletion: these see trashed rows on purpose (it is all the user's data)

/** Projects the user owns and their personal (top-level) tasks, trashed ones included. */
export async function ownedRootIds(q: SqlRunner, userId: number): Promise<number[]> {
  const rows = await q<{ id: number }>(
    `SELECT id FROM nodes
      WHERE (type = 'project' AND ownerId = ?) OR (type = 'task' AND createdBy = ? AND parentId IS NULL)`,
    [userId, userId],
  );
  return rows.map((r) => r.id);
}

/** A project as the admin sees it before deleting its owner. */
export interface OwnedProject {
  id: number;
  name: string | null;
  /** In the trash (still restorable). */
  trashed: boolean;
  /** How many users and teams it is shared with. */
  shares: number;
}

/** Projects the user owns, trashed ones included, with how widely each is shared. */
export async function ownedProjects(q: SqlRunner, userId: number): Promise<OwnedProject[]> {
  const rows = await q<{ id: number; name: string | null; trashed: number | string; shares: number | string }>(
    `SELECT n.id, n.name, n.deletedAt IS NOT NULL AS trashed,
            (SELECT COUNT(*) FROM project_users pu WHERE pu.projectId = n.id)
          + (SELECT COUNT(*) FROM project_teams pt WHERE pt.projectId = n.id) AS shares
       FROM nodes n
      WHERE n.type = 'project' AND n.ownerId = ?
      ORDER BY n.name, n.id`,
    [userId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    trashed: Number(r.trashed) === 1,
    shares: Number(r.shares),
  }));
}

/** Give every project `fromUserId` owns, trashed ones included, to `toUserId`. Returns the projects moved. */
export async function transferOwnedProjects(
  q: SqlRunner,
  fromUserId: number,
  toUserId: number,
): Promise<{ id: number; name: string | null }[]> {
  const rows = await q<{ id: number; name: string | null }>(
    "SELECT id, name FROM nodes WHERE type = 'project' AND ownerId = ? ORDER BY id FOR UPDATE",
    [fromUserId],
  );
  for (const part of chunks(rows.map((r) => r.id))) {
    await q(`UPDATE nodes SET ownerId = ? WHERE id IN (${marks(part.length)})`, [toUserId, ...part]);
  }
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

/** One project, trashed or not, locked for the rest of the transaction (an ownership transfer). */
export async function projectForTransfer(
  q: SqlRunner,
  id: number,
): Promise<{ id: number; name: string | null; ownerId: number | null } | null> {
  const [row] = await q<{ id: number; name: string | null; ownerId: number | null }>(
    "SELECT id, name, ownerId FROM nodes WHERE id = ? AND type = 'project' FOR UPDATE",
    [id],
  );
  if (!row) return null;
  return { id: Number(row.id), name: row.name, ownerId: row.ownerId == null ? null : Number(row.ownerId) };
}

/** Make `toUserId` the owner of one project (trashed or not). */
export async function setProjectOwner(q: SqlRunner, id: number, toUserId: number): Promise<void> {
  await q("UPDATE nodes SET ownerId = ? WHERE id = ? AND type = 'project'", [toUserId, id]);
}

// ---- single-user mode switch: these see trashed rows on purpose (a restored node must already be the sole user's)

/** How many projects, tasks and ideas are not yet owned (projects) or created (the rest) by `userId`. */
export async function nodeCountsNotOwnedBy(q: SqlRunner, userId: number): Promise<Record<string, number>> {
  const rows = await q<{ type: string; n: number | string }>(
    `SELECT type, COUNT(*) AS n FROM nodes
      WHERE (type = 'project' AND (ownerId IS NULL OR ownerId <> ?))
         OR (type <> 'project' AND (createdBy IS NULL OR createdBy <> ?))
      GROUP BY type`,
    [userId, userId],
  );
  return Object.fromEntries(rows.map((r) => [r.type, Number(r.n)]));
}

/** Make `userId` the owner of every project and the creator of every node, trashed ones included. */
export async function adoptAllNodes(q: SqlRunner, userId: number): Promise<void> {
  // Other people's unsorted items must not flood the sole user's Inbox.
  await q('UPDATE nodes SET inbox = 0 WHERE inbox = 1 AND (createdBy IS NULL OR createdBy <> ?)', [userId]);
  await q('UPDATE nodes SET createdBy = ? WHERE createdBy IS NULL OR createdBy <> ?', [userId, userId]);
  await q(
    `UPDATE nodes SET ownerId = ?
      WHERE (type = 'project' OR ownerId IS NOT NULL) AND (ownerId IS NULL OR ownerId <> ?)`,
    [userId, userId],
  );
}

export async function rowsByIds(q: SqlRunner, ids: number[]): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (const part of chunks(ids)) {
    out.push(...(await q(`SELECT * FROM nodes WHERE id IN (${marks(part.length)}) ORDER BY id`, part)));
  }
  return out;
}

export function createdBy(q: SqlRunner, userId: number): Promise<{ id: number }[]> {
  return q<{ id: number }>('SELECT * FROM nodes WHERE createdBy = ? ORDER BY id', [userId]);
}

export async function deleteIdeasOf(q: SqlRunner, userId: number): Promise<void> {
  await q("DELETE FROM nodes WHERE type = 'idea' AND createdBy = ?", [userId]);
}

/** Shared work a deleted user created in other people's projects stays, without an author. */
export async function anonymizeCreator(q: SqlRunner, userId: number): Promise<void> {
  await q('UPDATE nodes SET createdBy = NULL WHERE createdBy = ?', [userId]);
}
