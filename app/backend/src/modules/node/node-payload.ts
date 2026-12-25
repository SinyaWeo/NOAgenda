import type { Node } from './node.entity';

/** The legacy "where does this live" fields a client may still send. */
interface LegacyParentRefs {
  parentId?: number | null;
  parentTask?: { id?: number | string } | null;
  parentTaskId?: number | string | null;
  project?: { id?: number | string } | null;
  projectId?: number | string | null;
}

/**
 * The UI describes "inside this project / under this task" in a few legacy shapes
 * (`project: {id}`, `projectId`, `parentTask`, `parentTaskId`). Collapse them into
 * the single `parentId` the data model uses, and drop the legacy keys. `null` means "in none" (the top level).
 */
export function normalizeParentRefs(data: object): Partial<Node> {
  const out: Record<string, unknown> & LegacyParentRefs = { ...data };
  if (out.parentId === undefined) {
    // If a client sends both, the parent task is the more specific location and wins
    // (a subtask's project is found by climbing the tree).
    const idOf = (ref: { id?: number | string } | null | undefined) => (ref === null ? null : ref?.id);
    const given = [idOf(out.parentTask), out.parentTaskId, idOf(out.project), out.projectId].filter(
      (id) => id !== undefined,
    );
    const id = given.find((v) => v !== null);
    if (given.length) out.parentId = id === undefined ? null : Number(id);
  }
  delete out.project;
  delete out.projectId;
  delete out.parentTask;
  delete out.parentTaskId;
  return out as Partial<Node>;
}
