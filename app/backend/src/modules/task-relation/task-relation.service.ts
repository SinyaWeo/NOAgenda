import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { TaskRelation, RelationKind } from './task-relation.entity';
import { orConflict } from '../../common/db-errors';
import { chunks, sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { holdAncestors, holdRows, lockLive } from '../node/node-sql';
import { Access, NodeAccessService } from '../node/node-access.service';
import type { Node } from '../node/node.entity';

/** The relation kinds that order two tasks in time. */
export const DEPENDENCY_KINDS = [RelationKind.BLOCKS, RelationKind.BLOCKED_BY];
/** The same relation told from the other end; `subtask` has no name there. */
export const INVERSE_KIND: Partial<Record<RelationKind, RelationKind>> = {
  [RelationKind.RELATED]: RelationKind.RELATED,
  [RelationKind.BLOCKS]: RelationKind.BLOCKED_BY,
  [RelationKind.BLOCKED_BY]: RelationKind.BLOCKS,
  [RelationKind.DUPLICATE_OF]: RelationKind.DUPLICATED_BY,
  [RelationKind.DUPLICATED_BY]: RelationKind.DUPLICATE_OF,
};
/** Safety cap for the cycle walk (tasks visited). */
const MAX_WALK = 10000;

/** "from must finish before to" for a dependency row; null for other kinds. */
export function dependencyEdge(
  taskId: number,
  relatedTaskId: number,
  kind: RelationKind,
): { fromId: number; toId: number } | null {
  if (kind === RelationKind.BLOCKS) return { fromId: taskId, toId: relatedTaskId };
  if (kind === RelationKind.BLOCKED_BY) return { fromId: relatedTaskId, toId: taskId };
  return null;
}

/**
 * The relations of `nodeId` whose other end the user can read (the rest stay hidden). An archived other end
 * is hidden too (archived items show only on the Archive page), unless it is in the same archive as `nodeId`.
 */
export async function visibleRelations(
  access: NodeAccessService,
  userId: number,
  nodeId: number,
  relations: TaskRelation[],
): Promise<TaskRelation[]> {
  const visible: TaskRelation[] = [];
  const ownArchive = (await access.archivedRoot(nodeId))?.id;
  for (const r of relations) {
    const otherId = Number(r.node?.id) === Number(nodeId) ? r.relatedNode?.id : r.node?.id;
    if (otherId == null || (await access.level(userId, otherId)) < Access.READ) continue;
    const otherArchive = (await access.archivedRoot(otherId))?.id;
    if (otherArchive === undefined || otherArchive === ownArchive) visible.push(r);
  }
  return visible;
}

/** The value an activity entry stores for one relation (`taskId` / `projectId` names the other end). */
export function relationAuditValue(
  kind: RelationKind,
  otherId: number,
  other: Pick<Node, 'title' | 'name'> | null,
  idKey: 'taskId' | 'projectId',
): Record<string, unknown> {
  return { kind, [idKey]: Number(otherId), title: other?.title ?? other?.name ?? null };
}

export const DEPENDENCY_CYCLE = 'This dependency would create a cycle';
const ALREADY_RELATED = 'These items are already related that way';
const row = (taskId: number, relatedTaskId: number, kind: RelationKind) => ({
  node: { id: taskId },
  relatedNode: { id: relatedTaskId },
  kind,
});

@Injectable()
export class TaskRelationService {
  constructor(
    @InjectRepository(TaskRelation)
    private readonly repo: Repository<TaskRelation>,
  ) {}

  async findByTask(taskId: number): Promise<TaskRelation[]> {
    return this.repo.find({
      where: [{ node: { id: taskId } }, { relatedNode: { id: taskId } }],
      relations: { node: true, relatedNode: true },
    });
  }

  /**
   * Store a relation: once, whichever end it is told from (409). Both ends are locked, so that also holds for two
   * people at once. What is above an item cannot block it: the item would wait for something it is a part of.
   */
  async create(taskId: number, relatedTaskId: number, kind: RelationKind): Promise<TaskRelation> {
    const work = inTransaction(this.repo.manager, async (m) => {
      const q = sqlRunner(m);
      if ((await lockLive(q, [taskId, relatedTaskId])).length < 2) throw new NotFoundException();
      const edge = dependencyEdge(taskId, relatedTaskId, kind);
      if (edge && ((await holdAncestors(q, edge.toId)) ?? []).includes(edge.fromId)) {
        throw new BadRequestException('An item cannot block something inside it');
      }
      if (edge && (await this.wouldCreateCycle(m, edge.fromId, edge.toId))) {
        throw new BadRequestException(DEPENDENCY_CYCLE);
      }
      const repo = m.getRepository(TaskRelation);
      const inverse = INVERSE_KIND[kind];
      if (inverse && (await repo.existsBy(row(relatedTaskId, taskId, inverse)))) {
        throw new ConflictException(ALREADY_RELATED);
      }
      return repo.save(repo.create(row(taskId, relatedTaskId, kind)));
    });
    return orConflict(work, ALREADY_RELATED);
  }

  /** `blocks` / `blocked_by` relations with at least one of their two tasks among `ids`. */
  async dependenciesTouching(ids: number[]): Promise<TaskRelation[]> {
    if (!ids.length) return [];
    return this.repo.find({
      where: [
        { node: { id: In(ids) }, kind: In(DEPENDENCY_KINDS) },
        { relatedNode: { id: In(ids) }, kind: In(DEPENDENCY_KINDS) },
      ],
      relations: { node: true, relatedNode: true },
    });
  }

  /**
   * Would the dependency "`fromId` must finish before `toId`" close a loop? True when `fromId` can already be
   * reached from `toId` by following dependencies (either spelling: `blocks` or `blocked_by`). Tasks in
   * the trash count too, since a restore brings their dependencies back. Every task on the way is held: `create` locks both its ends, so of two dependencies that close a loop only together one waits for, and
   * then sees, the other.
   */
  async wouldCreateCycle(m: EntityManager, fromId: number, toId: number): Promise<boolean> {
    if (fromId === toId) return true;
    const seen = new Set<number>([toId]);
    let frontier = [toId];
    while (frontier.length && seen.size < MAX_WALK) {
      await holdRows(sqlRunner(m), frontier);
      const rows: TaskRelation[] = [];
      for (const part of chunks(frontier)) {
        rows.push(
          ...(await m.getRepository(TaskRelation).find({
            where: [
              { node: { id: In(part) }, kind: RelationKind.BLOCKS },
              { relatedNode: { id: In(part) }, kind: RelationKind.BLOCKED_BY },
            ],
            relations: { node: true, relatedNode: true },
            withDeleted: true,
          })),
        );
      }
      const next: number[] = [];
      for (const r of rows) {
        const after = r.kind === RelationKind.BLOCKS ? r.relatedNode?.id : r.node?.id;
        if (after == null) continue;
        if (after === fromId) return true;
        if (!seen.has(after)) {
          seen.add(after);
          next.push(after);
        }
      }
      frontier = next;
    }
    return false;
  }

  /** Delete the relation, whichever end it was made from; returns how many rows went (0 when there was none). */
  async remove(taskId: number, relatedTaskId: number, kind: RelationKind): Promise<number> {
    const own = await this.repo.delete(row(taskId, relatedTaskId, kind));
    const inverse = INVERSE_KIND[kind];
    const other = inverse ? await this.repo.delete(row(relatedTaskId, taskId, inverse)) : null;
    return (own.affected ?? 0) + (other?.affected ?? 0);
  }
}
