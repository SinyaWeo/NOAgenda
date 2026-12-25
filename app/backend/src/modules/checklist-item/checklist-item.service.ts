import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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

export const ITEM_CHANGED = 'Somebody else changed this item in the meantime';

/** An item as it was right before a change, read under the same lock. */
export type ItemBefore = Pick<ChecklistItem, 'title' | 'done' | 'position'>;

/** A checklist write answers with the item and where the whole list stands, so the UI can offer to complete the task. */
export interface ChecklistWriteResult {
  item: ChecklistItem | null;
  done: number;
  total: number;
  /** Every item is ticked (and there is at least one). */
  allDone: boolean;
}

const beforeOf = ({ title, done, position }: ChecklistItem): ItemBefore => ({ title, done, position });

@Injectable()
export class ChecklistItemService {
  constructor(@InjectRepository(ChecklistItem) private readonly repo: Repository<ChecklistItem>) {}

  findByTask(nodeId: number): Promise<ChecklistItem[]> {
    return this.repo.find({ where: { nodeId }, order: { position: 'ASC', id: 'ASC' } });
  }

  async add(nodeId: number, dto: AddChecklistItemDto): Promise<ChecklistWriteResult> {
    const item = await this.locked(nodeId, async (repo) => {
      const count = await repo.countBy({ nodeId });
      if (count >= MAX_CHECKLIST_ITEMS) throw new BadRequestException(CHECKLIST_FULL);
      let position = dto.position;
      if (position === undefined) {
        const last = await repo.findOne({ where: { nodeId }, order: { position: 'DESC' } });
        position = (last?.position ?? 0) + 1;
      }
      return repo.save(repo.create({ nodeId, title: dto.title.trim(), position, done: false }));
    });
    return this.result(nodeId, item);
  }

  /** `before`: the item as this very change found it, for the history and an undo. */
  async update(
    nodeId: number,
    id: number,
    dto: UpdateChecklistItemDto,
  ): Promise<{ result: ChecklistWriteResult; before: ItemBefore }> {
    const { item, before } = await this.locked(nodeId, async (repo) => {
      const item = await this.itemOf(repo, nodeId, id);
      const before = beforeOf(item);
      if (dto.titleWas !== undefined && dto.titleWas !== item.title) throw new ConflictException(ITEM_CHANGED);
      if (dto.title !== undefined) item.title = dto.title.trim();
      if (dto.position !== undefined) item.position = dto.position;
      if (dto.done !== undefined && dto.done !== item.done) {
        item.done = dto.done;
        item.doneAt = dto.done ? new Date() : null;
      }
      return { item: await repo.save(item), before };
    });
    return { result: await this.result(nodeId, item), before };
  }

  async remove(nodeId: number, id: number): Promise<{ result: ChecklistWriteResult; before: ItemBefore }> {
    const before = await this.locked(nodeId, async (repo) => {
      const item = await this.itemOf(repo, nodeId, id);
      await repo.delete({ id, nodeId });
      return beforeOf(item);
    });
    return { result: await this.result(nodeId, null), before };
  }

  /** The item, which must belong to this task: one of another task is answered like a missing id. */
  private async itemOf(repo: Repository<ChecklistItem>, nodeId: number, id: number): Promise<ChecklistItem> {
    const item = await repo.findOneBy({ id, nodeId });
    if (!item) throw new NotFoundException();
    return item;
  }

  /**
   * Change the items while the task is locked and still a checklist: one added while the list is being turned into text
   * (which locks the task too) would be in neither.
   */
  private locked<T>(nodeId: number, work: (repo: Repository<ChecklistItem>) => Promise<T>): Promise<T> {
    return inTransaction(this.repo.manager, async (m) => {
      const task = await m.getRepository(Node).findOne({
        where: { id: nodeId },
        select: { id: true, isChecklist: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) throw new NotFoundException();
      if (!task.isChecklist) throw new BadRequestException(NOT_A_CHECKLIST);
      return work(m.getRepository(ChecklistItem));
    });
  }

  /** Renumber the items in the given order (which must name each of them exactly once). */
  async reorder(nodeId: number, ids: number[]): Promise<ChecklistItem[]> {
    await this.locked(nodeId, async (repo) => {
      const known = new Set((await repo.find({ where: { nodeId }, select: { id: true } })).map((i) => i.id));
      if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
        throw new BadRequestException(ORDER_MISMATCH);
      }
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
    await this.locked(nodeId, async (repo) => {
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
