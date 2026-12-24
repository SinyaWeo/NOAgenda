import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { sqlRunner } from '../../common/sql';
import { ChecklistItem } from '../checklist-item/checklist-item.entity';
import { Node, NodeStatus, NodeType } from '../node/node.entity';
import { subtreeIds } from '../node/node-sql';
import type { UndoCompletionDto } from './dto/undo-completion.dto';
import { TaskCompletion } from './task-completion.entity';

export interface CompletionHistory {
  total: number;
  /** Consecutive most recent completions made on or before their due date. */
  streak: number;
  /** For a checklist task: items ticked out of all items over its latest cycles (0..1); null when none recorded it. */
  successRate: number | null;
  items: {
    id: number;
    completedAt: Date;
    dueDate: Date | null;
    /** Finished in time. */
    onTime: boolean;
    completedBy: number | null;
    itemsDone: number | null;
    itemsTotal: number | null;
  }[];
}

const RECENT = 50;
/** How many of the latest checklist cycles the success rate looks at. */
export const SUCCESS_WINDOW = 30;
const STREAK_WINDOW = 500;

@Injectable()
export class TaskCompletionService {
  constructor(@InjectRepository(TaskCompletion) private readonly repo: Repository<TaskCompletion>) {}

  /**
   * Take a completion back: its row goes, and the subtasks and checklist items the new cycle opened are done again.
   * Only what really belongs to the task is touched; the task's own dates are put back by a normal update.
   */
  async undo(nodeId: number, id: number, undo: UndoCompletionDto): Promise<void> {
    await this.repo.manager.transaction(async (m) => {
      const { affected } = await m.getRepository(TaskCompletion).delete({ id, node: { id: nodeId } });
      if (!affected) throw new NotFoundException();
      if (undo.subtasks.length) {
        const below = new Set(await subtreeIds(sqlRunner(m), [nodeId], 'live'));
        const ids = undo.subtasks.filter((s) => s !== nodeId && below.has(s));
        const open = { id: In(ids), type: NodeType.TASK, status: NodeStatus.OPEN };
        if (ids.length) await m.getRepository(Node).update(open, { status: NodeStatus.DONE });
      }
      if (undo.items.length) {
        const items = { id: In(undo.items), nodeId, done: false };
        await m.getRepository(ChecklistItem).update(items, { done: true, doneAt: new Date() });
      }
      if (undo.repeatZone) await m.getRepository(Node).update(nodeId, { repeatZone: undo.repeatZone });
    });
  }

  async history(nodeId: number): Promise<CompletionHistory> {
    const [rows, total] = await this.repo.findAndCount({
      where: { node: { id: nodeId } },
      order: { completedAt: 'DESC', id: 'DESC' },
      take: Math.max(RECENT, STREAK_WINDOW),
    });
    return {
      total,
      streak: streakOf(rows),
      successRate: successRateOf(rows),
      items: rows.slice(0, RECENT).map((r) => ({
        id: r.id,
        completedAt: r.completedAt,
        dueDate: r.dueDate ?? null,
        onTime: wasOnTime(r),
        completedBy: r.completedBy ?? null,
        itemsDone: r.itemsDone ?? null,
        itemsTotal: r.itemsTotal ?? null,
      })),
    };
  }
}

/**
 * Was this cycle finished in time? Judged when it was completed, in the task's own zone (`isOnTime`). Rows from
 * before that was kept only have the due date: they get until 12 hours after it, the end of a whole day.
 */
export function wasOnTime(r: Pick<TaskCompletion, 'completedAt' | 'dueDate' | 'onTime'>): boolean {
  if (r.onTime != null) return r.onTime;
  return !r.dueDate || new Date(r.completedAt).getTime() <= new Date(r.dueDate).getTime() + 12 * 3600_000;
}

/** How many of the latest completions in a row were on time (rows newest first). */
export function streakOf(rows: Pick<TaskCompletion, 'completedAt' | 'dueDate' | 'onTime'>[]): number {
  const late = rows.findIndex((r) => !wasOnTime(r));
  return late < 0 ? rows.length : late;
}

/**
 * Ticked items out of all items over the latest `SUCCESS_WINDOW` cycles that recorded a checklist (rows newest
 * first), so long lists weigh more than short ones. Null when no cycle did, or none had any items.
 */
export function successRateOf(rows: Pick<TaskCompletion, 'itemsDone' | 'itemsTotal'>[]): number | null {
  const cycles = rows.filter((r) => r.itemsTotal != null).slice(0, SUCCESS_WINDOW);
  const total = cycles.reduce((sum, r) => sum + (r.itemsTotal ?? 0), 0);
  if (!total) return null;
  return cycles.reduce((sum, r) => sum + Math.min(r.itemsDone ?? 0, r.itemsTotal ?? 0), 0) / total;
}
