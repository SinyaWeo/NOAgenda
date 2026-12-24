import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, Repository } from 'typeorm';
import { sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { KanbanBucket } from './kanban-bucket.entity';
import { Node } from '../node/node.entity';

/** Fields a client must never control (identity / which project it belongs to). */
function clean(data: Partial<KanbanBucket>): Partial<KanbanBucket> {
  const { id: _i, projectId: _p, createdAt: _c, updatedAt: _u, ...rest } = data ?? {};
  return rest;
}

export const LAST_OF_STATUS = 'A project needs at least one bucket for each status';

@Injectable()
export class KanbanBucketService {
  constructor(
    @InjectRepository(KanbanBucket)
    private readonly repo: Repository<KanbanBucket>,
  ) {}

  findAll(projectId: number): Promise<KanbanBucket[]> {
    return this.repo.find({ where: { projectId }, order: { position: 'ASC', id: 'ASC' } });
  }

  async findOne(id: number, projectId: number): Promise<KanbanBucket> {
    const bucket = await this.repo.findOne({ where: { id, projectId } });
    if (!bucket) throw new NotFoundException();
    return bucket;
  }

  async create(projectId: number, data: Partial<KanbanBucket>): Promise<KanbanBucket> {
    const fields = clean(data);
    if (fields.position === undefined) {
      const last = await this.repo.findOne({ where: { projectId }, order: { position: 'DESC' } });
      fields.position = last ? last.position + 1 : 0;
    }
    return this.repo.save(this.repo.create({ ...fields, projectId }));
  }

  async update(id: number, projectId: number, data: Partial<KanbanBucket>): Promise<KanbanBucket> {
    const bucket = await this.findOne(id, projectId);
    const fields = clean(data);
    const statusChanged = fields.status !== undefined && fields.status !== bucket.status;
    await inTransaction(this.repo.manager, async (m) => {
      if (statusChanged) await this.assertNotLastOfStatus(m, bucket);
      await m.getRepository(KanbanBucket).update(id, fields);
      if (statusChanged) {
        // Its tasks keep their status: they drop back to the first bucket of that status.
        await m
          .createQueryBuilder()
          .update(Node)
          .set({ bucketId: null })
          .where('bucketId = :id AND (status IS NULL OR status <> :status)', { id, status: fields.status })
          .execute();
      }
    });
    return this.findOne(id, projectId);
  }

  async remove(id: number, projectId: number): Promise<void> {
    const bucket = await this.findOne(id, projectId);
    await inTransaction(this.repo.manager, async (m) => {
      await this.assertNotLastOfStatus(m, bucket);
      await m.getRepository(KanbanBucket).delete(id);
    }); // its tasks lose bucketId (ON DELETE SET NULL)
  }

  /** Every status must keep a column, or tasks with it would have nowhere to show on the board. */
  private async assertNotLastOfStatus(m: EntityManager, bucket: KanbanBucket): Promise<void> {
    // All columns of the project locked, as they are now: two changes at once must not each count on the other one.
    const all = await sqlRunner(m)<{ id: number; status: string }>(
      'SELECT id, status FROM kanban_buckets WHERE projectId = ? ORDER BY id FOR UPDATE',
      [bucket.projectId],
    );
    if (!all.some((b) => b.id !== bucket.id && b.status === bucket.status))
      throw new BadRequestException(LAST_OF_STATUS);
  }
}
