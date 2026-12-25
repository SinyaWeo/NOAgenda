import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { inTransaction } from '../../common/transaction';
import { Activity } from '../activity/activity.entity';
import { Node } from '../node/node.entity';
import type { KeptItem } from '../node/node-checklist';
import { ChecklistItem, MAX_CHECKLIST_ITEMS } from './checklist-item.entity';
import type { AddChecklistItemDto, UpdateChecklistItemDto } from './dto/checklist-item.dto';

export const CHECKLIST_FULL = `A checklist can hold at most ${MAX_CHECKLIST_ITEMS} items`;
export const NOT_A_CHECKLIST = 'This task is not a checklist';
export const ORDER_MISMATCH = 'The order must list every item of the checklist once';

/** A checklist write answers with the item and where the whole list stands, so the UI can offer to complete the task. */
export interface ChecklistWriteResult {
  item: ChecklistItem | null;
  done: number;
  total: number;
  /** Every item is ticked (and there is at least one). */
  allDone: boolean;
}

@Injectable()
export class ChecklistItemService {
  constructor(@InjectRepository(ChecklistItem) private readonly repo: Repository<ChecklistItem>) {}

  findByTask(nodeId: number): Promise<ChecklistItem[]> {
    return this.repo.find({ where: { nodeId }, order: { position: 'ASC', id: 'ASC' } });
  }

  /** The item, which must belong to this task: one of another task is answered like a missing id. */
  async get(nodeId: number, id: number): Promise<ChecklistItem> {
    const item = await this.repo.findOneBy({ id, nodeId });
    if (!item) throw new NotFoundException();
    return item;
  }

  async add(nodeId: number, dto: AddChecklistItemDto): Promise<ChecklistWriteResult> {
    return this.change(nodeId, async (repo) => {
      const count = await repo.countBy({ nodeId });
      if (count >= MAX_CHECKLIST_ITEMS) throw new BadRequestException(CHECKLIST_FULL);
      let position = dto.position;
      if (position === undefined) {
        const last = await repo.findOne({ where: { nodeId }, order: { position: 'DESC' } });
        position = (last?.position ?? 0) + 1;
      }
      return repo.save(repo.create({ nodeId, title: dto.title.trim(), position, done: false }));
    });
  }

  async update(nodeId: number, id: number, dto: UpdateChecklistItemDto): Promise<ChecklistWriteResult> {
    return this.change(nodeId, async (repo) => {
      const item = await repo.findOneBy({ id, nodeId });
      if (!item) throw new NotFoundException();
      if (dto.title !== undefined) item.title = dto.title.trim();
      if (dto.position !== undefined) item.position = dto.position;
      if (dto.done !== undefined && dto.done !== item.done) {
        item.done = dto.done;
        item.doneAt = dto.done ? new Date() : null;
      }
      return repo.save(item);
    });
  }

  async remove(item: ChecklistItem): Promise<ChecklistWriteResult> {
    return this.change(item.nodeId, async (repo) => {
      await repo.delete({ id: item.id, nodeId: item.nodeId });
      return null;
    });
  }

  /**
   * Change the items while the task is locked and still a checklist: one added while the list is being turned into text
   * (which locks the task too) would be in neither.
   */
  private async change(
    nodeId: number,
    work: (repo: Repository<ChecklistItem>) => Promise<ChecklistItem | null>,
  ): Promise<ChecklistWriteResult> {
    const item = await inTransaction(this.repo.manager, async (m) => {
      const task = await m.getRepository(Node).findOne({
        where: { id: nodeId },
        select: { id: true, isChecklist: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) throw new NotFoundException();
      if (!task.isChecklist) throw new BadRequestException(NOT_A_CHECKLIST);
      return work(m.getRepository(ChecklistItem));
    });
    return this.result(nodeId, item);
  }

  /** Renumber the items in the given order (which must name each of them exactly once). */
  async reorder(nodeId: number, ids: number[]): Promise<ChecklistItem[]> {
    const items = await this.findByTask(nodeId);
    const known = new Set(items.map((i) => i.id));
    if (ids.length !== items.length || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new BadRequestException(ORDER_MISMATCH);
    }
    await this.repo.manager.transaction(async (m) => {
      const repo = m.getRepository(ChecklistItem);
      for (const [i, id] of ids.entries()) await repo.update({ id, nodeId }, { position: i + 1 });
    });
    return this.findByTask(nodeId);
  }

  /**
   * Put back the items an API token turned into text, with their ticks and ids, from what its activity entry kept. Only
   * whoever the token acted for (`actorId`) may name the entry; anything else is 404.
   */
  async restore(nodeId: number, entryId: number, actorId: number): Promise<ChecklistItem[]> {
    const entry = await this.repo.manager
      .getRepository(Activity)
      .findOneBy({ id: entryId, nodeId, actorId, action: 'task.updated' });
    const kept = entry?.undoData?.checklist as KeptItem[] | undefined;
    if (!kept?.length) throw new NotFoundException();
    await inTransaction(this.repo.manager, async (m) => {
      const repo = m.getRepository(ChecklistItem);
      await repo.delete({ nodeId });
      await repo.insert(kept.map((i) => ({ ...i, nodeId, doneAt: i.doneAt ? new Date(i.doneAt) : null })));
    });
    return this.findByTask(nodeId);
  }

  private async result(nodeId: number, item: ChecklistItem | null): Promise<ChecklistWriteResult> {
    const total = await this.repo.countBy({ nodeId });
    const done = await this.repo.countBy({ nodeId, done: true });
    return { item, done, total, allDone: total > 0 && done === total };
  }
}
