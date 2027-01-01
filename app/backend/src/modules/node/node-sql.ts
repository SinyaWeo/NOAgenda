import { chunks, marks } from '../../common/sql';
import type { SqlRunner } from '../../common/sql';

/**
 * Every hand-written SQL statement on the `nodes` table lives here, and nowhere else (a test enforces
 * it: see `__tests__/no-raw-nodes-sql.spec.ts`). Raw SQL does not get TypeORM's soft-delete filter, so
 * each function says whether it sees trashed rows. Anything that can use the repository or a query
 * builder should, because they hide trashed nodes by themselves.
 */

const MAX_TREE_DEPTH = 64;

/** Personal top-level tasks of `:uid`: created by them or assigned to them. `and` narrows it further. */
const personalTasks = (and = '') => `
    SELECT p.id, p.parentId, p.isArchived FROM nodes p
     WHERE p.createdBy = :uid AND p.type = 'task' AND p.parentId IS NULL AND p.deletedAt IS NULL ${and}
    UNION
    SELECT p.id, p.parentId, p.isArchived FROM task_assignees ta JOIN nodes p ON p.id = ta.nodeId
     WHERE ta.userId = :uid AND p.type = 'task' AND p.parentId IS NULL AND p.deletedAt IS NULL ${and}`;

/**
 * Where everything the user `:uid` can see starts: projects they own or were granted (directly or via a team)
 * and their personal top-level tasks. One indexed lookup per rule, never an OR over them: that makes the
 * database read the nodes of the whole instance for every list.
 */
const VISIBLE_STARTS = `
    SELECT p.id, p.parentId, p.isArchived FROM nodes p
     WHERE p.ownerId = :uid AND p.type = 'project' AND p.deletedAt IS NULL
    UNION
    SELECT p.id, p.parentId, p.isArchived FROM project_users pu JOIN nodes p ON p.id = pu.projectId
     WHERE pu.userId = :uid AND p.type = 'project' AND p.deletedAt IS NULL
    UNION
    SELECT p.id, p.parentId, p.isArchived
      FROM team_members tm JOIN project_teams pt ON pt.teamId = tm.teamId JOIN nodes p ON p.id = pt.projectId
     WHERE tm.userId = :uid AND p.type = 'project' AND p.deletedAt IS NULL
    UNION ${personalTasks()}`;

/**
 * Condition for a query builder over `node` with the parameter `:uid`: the node is at or below a
 * project the user owns or was granted (directly or via a team), or below a personal top-level task
 * they created or are assigned to. Same rules as NodeAccessService.level(); any depth; cycle-safe.
 * Trashed rows are skipped on the way down, so a trashed subtree never grants anything.
 */
export const VISIBLE_TO_USER_SQL = `node.id IN (
  WITH RECURSIVE start AS (${VISIBLE_STARTS}
  ), tree (id) AS (
    SELECT id FROM start
    UNION
    SELECT c.id FROM tree t JOIN nodes c ON c.parentId = t.id WHERE c.type <> 'idea' AND c.deletedAt IS NULL
  )
  SELECT id FROM tree
)`;

/**
 * VISIBLE_TO_USER_SQL without archived nodes and everything below one (archive covers a whole subtree, but only
 * the archived root carries `isArchived`). The archived node may sit above the place where the user's view
 * starts, in somebody else's project, so each start first looks up through its live ancestors (`up`).
 */
export const VISIBLE_UNARCHIVED_SQL = `node.id IN (
  WITH RECURSIVE start AS (${VISIBLE_STARTS}
  ), up (start, parentId, isArchived) AS (
    SELECT id, parentId, isArchived FROM start
    UNION
    SELECT u.start, p.parentId, p.isArchived FROM up u JOIN nodes p ON p.id = u.parentId WHERE p.deletedAt IS NULL
  ), tree (id, archived) AS (
    SELECT start, MAX(isArchived) FROM up GROUP BY start
    UNION
    SELECT c.id, t.archived OR c.isArchived FROM tree t JOIN nodes c ON c.parentId = t.id
     WHERE c.type <> 'idea' AND c.deletedAt IS NULL
  )
  SELECT id FROM tree GROUP BY id HAVING MAX(archived) = 0
)`;

/**
 * Condition for a query builder over `node`, on top of one of the two above (it shares their `:uid`), for an API
 * token limited to chosen projects: the node is at or below one of `:...tokenProjects`, or (`:tokenPersonal` = 1)
 * belongs to a personal task of the user. Trashed rows are skipped on the way down.
 */
export const IN_TOKEN_REACH_SQL = `node.id IN (
  WITH RECURSIVE start AS (
    SELECT p.id, p.parentId, p.isArchived FROM nodes p
     WHERE p.id IN (:...tokenProjects) AND p.type = 'project' AND p.deletedAt IS NULL
    UNION ${personalTasks('AND :tokenPersonal = 1')}
  ), reach (id) AS (
    SELECT id FROM start
    UNION
    SELECT c.id FROM reach t JOIN nodes c ON c.parentId = t.id WHERE c.type <> 'idea' AND c.deletedAt IS NULL
  )
  SELECT id FROM reach
)`;

/**
 * Condition for a query builder over `node`: a task of the project `:inProject`, its subtasks at any depth
 * included, those of its subprojects not. `:withArchived` = 0 leaves out archived tasks and what is below them.
 * On top of one of the conditions above, which decide what the user may see. Trashed rows are skipped on the way down.
 */
export const TASKS_IN_PROJECT_SQL = `node.id IN (
  WITH RECURSIVE inside (id) AS (
    SELECT c.id FROM nodes c
     WHERE c.parentId = :inProject AND c.type = 'task' AND c.deletedAt IS NULL AND (:withArchived = 1 OR c.isArchived = 0)
    UNION
    SELECT c.id FROM inside i JOIN nodes c ON c.parentId = i.id
     WHERE c.type = 'task' AND c.deletedAt IS NULL AND (:withArchived = 1 OR c.isArchived = 0)
  )
  SELECT id FROM inside
)`;

/**
 * Condition for a query builder over `n` with the parameter `:userId`: an idea of the user, or one shared with a team
 * they are in. Trashed ones too (the query builder hides them). Two indexed lookups, see VISIBLE_STARTS.
 */
export const VISIBLE_IDEA_SQL = `n.id IN (
  WITH seen AS (
    SELECT i.id FROM nodes i WHERE i.createdBy = :userId AND i.type = 'idea'
    UNION
    SELECT it.ideaId FROM team_members tm JOIN idea_teams it ON it.teamId = tm.teamId WHERE tm.userId = :userId
  )
  SELECT id FROM seen
)`;

/** Leaving a team ends what was shared with it only by being in it: the user's ideas. */
export async function unshareIdeas(q: SqlRunner, userId: number, teamId: number): Promise<void> {
  await q(
    `DELETE it FROM idea_teams it JOIN nodes i ON i.id = it.ideaId
      WHERE it.teamId = ? AND i.createdBy = ? AND i.type = 'idea'`,
    [teamId, userId],
  );
}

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
export async function subtreeIds(
  q: SqlRunner,
  roots: number[],
  scope: SubtreeScope,
  /** Lock the rows found, so nothing can be added below them until the transaction ends (lock the roots first). */
  lock = false,
): Promise<number[]> {
  const all = new Set<number>(roots);
  const cond = scope === 'live' ? 'deletedAt IS NULL' : scope === 'all' ? '1 = 1' : 'deletedAt = ?';
  let frontier = [...roots];
  while (frontier.length) {
    const next: number[] = [];
    for (const part of chunks(frontier)) {
      const params = scope instanceof Date ? [scope, ...part] : part;
      const rows = await q<{ id: number }>(
        `SELECT id FROM nodes WHERE type <> 'idea' AND ${cond} AND parentId IN (${marks(part.length)})${lock ? ' FOR UPDATE' : ''}`,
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

// ---- locks: use these inside `inTransaction` (common/transaction.ts), before the check that the write relies on

/** Lock the given live nodes, always in the same order. Returns those that are still live. */
export async function lockLive(q: SqlRunner, ids: number[]): Promise<number[]> {
  const out: number[] = [];
  for (const part of chunks([...ids].sort((a, b) => a - b))) {
    const rows = await q<{ id: number }>(
      `SELECT id FROM nodes WHERE deletedAt IS NULL AND id IN (${marks(part.length)}) ORDER BY id FOR UPDATE`,
      part,
    );
    out.push(...rows.map((r) => r.id));
  }
  return out;
}

/** Keep these rows as they are until the transaction ends, whether live or in the trash. */
export async function holdRows(q: SqlRunner, ids: number[]): Promise<void> {
  for (const part of chunks([...ids].sort((a, b) => a - b))) {
    await q(`SELECT id FROM nodes WHERE id IN (${marks(part.length)}) ORDER BY id LOCK IN SHARE MODE`, part);
  }
}

/** Lock a node that is in the trash (null: it is not there any more). */
export async function lockTrashed(
  q: SqlRunner,
  id: number,
): Promise<{ parentId: number | null; type: string; ownerId: number | null; deletedAt: Date } | null> {
  const [row] = await q<{ parentId: number | null; type: string; ownerId: number | null; deletedAt: Date }>(
    'SELECT parentId, type, ownerId, deletedAt FROM nodes WHERE id = ? AND deletedAt IS NOT NULL FOR UPDATE',
    [id],
  );
  return row ? { ...row, deletedAt: new Date(row.deletedAt) } : null;
}

/** Those of `ids` that are (still) in the trash since before `cutoff`, locked. */
export async function lockTrashedBefore(q: SqlRunner, ids: number[], cutoff: Date): Promise<number[]> {
  const out: number[] = [];
  for (const part of chunks(ids)) {
    const rows = await q<{ id: number }>(
      `SELECT id FROM nodes WHERE deletedAt < ? AND id IN (${marks(part.length)}) ORDER BY id FOR UPDATE`,
      [cutoff, ...part],
    );
    out.push(...rows.map((r) => r.id));
  }
  return out;
}

/** Keep a node from being trashed or moved until the transaction ends. Null: it is not live (any more). */
export async function holdLive(q: SqlRunner, id: number): Promise<{ parentId: number | null } | null> {
  const [row] = await q<{ parentId: number | null }>(
    'SELECT parentId FROM nodes WHERE id = ? AND deletedAt IS NULL LOCK IN SHARE MODE',
    [id],
  );
  return row ?? null;
}

/** `holdLive` for a node and everything above it, from it upwards. Null: one of them is not live. */
export async function holdAncestors(q: SqlRunner, id: number): Promise<number[] | null> {
  const out: number[] = [];
  for (let cur: number | null = id; cur !== null && out.length <= MAX_TREE_DEPTH;) {
    const row: { parentId: number | null } | null = await holdLive(q, cur);
    if (!row) return null;
    out.push(cur);
    cur = row.parentId;
  }
  return out;
}

export interface OwnedSubtree {
  /** The roots and everything below them that goes with them, whether live or in the trash. */
  ids: number[];
  /** How many of those below the roots are live. */
  liveBelow: number;
  /** The topmost projects of somebody else, which do not go (nor does what is in them). */
  others: number[];
}

/**
 * What goes when `roots`, which belong to `ownerId`, are deleted: them and everything below, whenever it was
 * put in the trash, but no project of somebody else (nor what is in it): such a project keeps its owner and
 * comes out at the top level. `trashedOnly`: live rows are left alone. `lock`: all of it, for the caller's transaction.
 */
export async function ownedSubtree(
  q: SqlRunner,
  roots: number[],
  ownerId: number | null,
  { trashedOnly = false, lock = true } = {},
): Promise<OwnedSubtree> {
  for (const part of lock ? chunks([...roots].sort((a, b) => a - b)) : []) {
    await q(`SELECT id FROM nodes WHERE id IN (${marks(part.length)}) ORDER BY id FOR UPDATE`, part);
  }
  const all = new Set<number>(roots);
  const others: number[] = [];
  let liveBelow = 0;
  for (let frontier = [...roots]; frontier.length;) {
    const next: number[] = [];
    for (const part of chunks(frontier)) {
      const rows = await q<{ id: number; type: string; ownerId: number | null; deletedAt: Date | null }>(
        `SELECT id, type, ownerId, deletedAt FROM nodes WHERE type <> 'idea'${trashedOnly ? ' AND deletedAt IS NOT NULL' : ''} AND parentId IN (${marks(part.length)})
            ${lock ? 'FOR UPDATE' : ''}`,
        part,
      );
      for (const r of rows) {
        if (all.has(r.id)) continue;
        if (r.type === 'project' && r.ownerId !== null && r.ownerId !== ownerId) {
          others.push(r.id);
          continue;
        }
        all.add(r.id);
        if (!r.deletedAt) liveBelow++;
        next.push(r.id);
      }
    }
    frontier = next;
  }
  return { ids: [...all], liveBelow, others };
}

/** Take projects out of what they are in, to their owner's top level. */
export async function moveToTop(q: SqlRunner, ids: number[]): Promise<void> {
  for (const part of chunks(ids)) {
    await q(`UPDATE nodes SET parentId = NULL WHERE id IN (${marks(part.length)})`, part);
  }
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
 * The top-level task above each given task (itself when it is one), with who created it; live rows only, cycle-safe.
 * Nodes in a project, or below something in the trash, are not in the result.
 */
export async function personalRootsOf(
  q: SqlRunner,
  ids: number[],
): Promise<Map<number, { id: number; createdBy: number | null }>> {
  const out = new Map<number, { id: number; createdBy: number | null }>();
  for (const part of chunks(ids)) {
    const rows = await q<{ start: number; id: number; createdBy: number | null }>(
      `WITH RECURSIVE up (start, id, type, parentId, createdBy, depth) AS (
         SELECT n.id, n.id, n.type, n.parentId, n.createdBy, 0 FROM nodes n
          WHERE n.type = 'task' AND n.deletedAt IS NULL AND n.id IN (${marks(part.length)})
         UNION ALL
         SELECT u.start, p.id, p.type, p.parentId, p.createdBy, u.depth + 1 FROM up u JOIN nodes p ON p.id = u.parentId
          WHERE p.type = 'task' AND p.deletedAt IS NULL AND u.depth < ${MAX_TREE_DEPTH}
       )
       SELECT start, id, createdBy FROM up WHERE parentId IS NULL`,
      part,
    );
    for (const r of rows) {
      out.set(Number(r.start), { id: Number(r.id), createdBy: r.createdBy == null ? null : Number(r.createdBy) });
    }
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
 * open tasks (done ones are finished) and subprojects. Live rows only, and nothing archived.
 */
export async function datedNodesBelow(q: SqlRunner, rootId: number): Promise<DatedRow[]> {
  const below = (await subtreeIds(q, [rootId], 'live')).filter((id) => id !== rootId);
  // What is put away in the archive is finished with (and could not be changed to fit).
  const archived = await archivedRootsOf(q, below);
  const ids = below.filter((id) => !archived.has(id));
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

/** Those of `ids` that are projects (trashed or not). */
export async function projectsAmong(q: SqlRunner, ids: number[]): Promise<number[]> {
  const out: number[] = [];
  for (const part of chunks(ids)) {
    const rows = await q<{ id: number }>(
      `SELECT id FROM nodes WHERE type = 'project' AND id IN (${marks(part.length)})`,
      part,
    );
    out.push(...rows.map((r) => r.id));
  }
  return out;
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
  /** The parent, when it is in the trash too (it was deleted at another moment). */
  parentDeletedAt: Date | null;
  parentTitle: string | null;
}

/** The last entry of a page of the trash (newest first). */
export interface TrashCursor {
  deletedAt: Date;
  id: number;
}

/**
 * Candidates for a user's trash: the top of each deleted set (its parent is live, or was trashed at
 * another moment) that the user deleted, created or owns, or that sits directly in a live project
 * they belong to. The caller still checks access per row.
 */
export async function trashRoots(
  q: SqlRunner,
  userId: number,
  limit: number,
  /** Only entries after this one (the last of the previous page). */
  after?: TrashCursor,
): Promise<TrashRow[]> {
  return q<TrashRow>(
    `SELECT n.id, n.type, n.name, n.title, n.parentId, n.deletedAt, n.deletedBy, u.username AS deletedByName,
            p.deletedAt AS parentDeletedAt, COALESCE(p.name, p.title) AS parentTitle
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
        ${after ? 'AND (n.deletedAt < ? OR (n.deletedAt = ? AND n.id < ?))' : ''}
      ORDER BY n.deletedAt DESC, n.id DESC
      LIMIT ?`,
    [...Array<number>(6).fill(userId), ...(after ? [after.deletedAt, after.deletedAt, after.id] : []), limit],
  );
}

export interface TrashedDocumentRow {
  id: number;
  title: string;
  deletedAt: Date;
  deletedBy: number | null;
  deletedByName: string | null;
  nodeId: number;
  nodeType: 'task' | 'project' | 'idea';
  /** For an idea the start of its text. */
  nodeTitle: string | null;
}

/**
 * Deleted documents the user deleted or created, of live items only (those of a trashed item come back with it). Ideas:
 * only the user's own. The caller still checks access to tasks and projects.
 */
export function trashedDocuments(
  q: SqlRunner,
  userId: number,
  limit: number,
  after?: TrashCursor,
): Promise<TrashedDocumentRow[]> {
  return q<TrashedDocumentRow>(
    `SELECT d.id, d.title, d.deletedAt, d.deletedBy, u.username AS deletedByName, d.nodeId, n.type AS nodeType,
            COALESCE(n.name, n.title, LEFT(n.description, 100)) AS nodeTitle
       FROM documents d
       JOIN nodes n ON n.id = d.nodeId AND n.deletedAt IS NULL
       LEFT JOIN users u ON u.id = d.deletedBy
      WHERE d.deletedAt IS NOT NULL AND (d.deletedBy = ? OR d.createdBy = ?)
        AND (n.type <> 'idea' OR n.createdBy = ?)
        ${after ? 'AND (d.deletedAt < ? OR (d.deletedAt = ? AND d.id < ?))' : ''}
      ORDER BY d.deletedAt DESC, d.id DESC
      LIMIT ?`,
    [userId, userId, userId, ...(after ? [after.deletedAt, after.deletedAt, after.id] : []), limit],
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

/** Every node the user created, trashed ones included. */
export async function createdNodeIds(q: SqlRunner, userId: number): Promise<{ id: number; type: string }[]> {
  const rows = await q<{ id: number; type: string }>('SELECT id, type FROM nodes WHERE createdBy = ? ORDER BY id', [
    userId,
  ]);
  return rows.map((r) => ({ id: Number(r.id), type: r.type }));
}

/** Titles of nodes, trashed ones included. */
export function nodeTitles(q: SqlRunner, ids: number[]): Promise<{ id: number; title: string | null }[]> {
  return q(`SELECT id, COALESCE(title, name) AS title FROM nodes WHERE id IN (${marks(ids.length)}) ORDER BY id`, ids);
}

/** With their text history, trashed ones included. What the activity log says about them goes with `deleteActivityOfOwn`. */
export async function deleteIdeasOf(q: SqlRunner, userId: number): Promise<void> {
  await q("DELETE FROM node_revisions WHERE nodeId IN (SELECT id FROM nodes WHERE type = 'idea' AND createdBy = ?)", [
    userId,
  ]);
  await q("DELETE FROM nodes WHERE type = 'idea' AND createdBy = ?", [userId]);
}

/** Activity entries about the user's personal tasks and ideas, and about their projects that no longer exist. */
export async function deleteActivityOfOwn(q: SqlRunner, userId: number): Promise<void> {
  await q('DELETE FROM activities WHERE ownerId = ? AND projectId IS NULL', [userId]);
  await q(
    `DELETE FROM activities WHERE ownerId = ? AND projectId IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM nodes n WHERE n.id = activities.projectId)`,
    [userId],
  );
}

/** Shared work a deleted user created in other people's projects stays, without an author. */
export async function anonymizeCreator(q: SqlRunner, userId: number): Promise<void> {
  await q('UPDATE nodes SET createdBy = NULL WHERE createdBy = ?', [userId]);
}
