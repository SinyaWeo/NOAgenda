import { usesLimitedToken } from '../../common/request-context';
import { Access, NodeAccessService } from '../node/node-access.service';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { Attachment } from './attachment.entity';

@Injectable()
export class AttachmentService {
  constructor(
    @InjectRepository(Attachment)
    private readonly attachmentRepository: Repository<Attachment>,
    private readonly access: NodeAccessService,
  ) {}

  async findAll(nodeId?: number): Promise<Attachment[]> {
    const where = nodeId ? { node: { id: nodeId } } : {};
    return this.attachmentRepository.find({
      where,
      relations: { node: true, uploader: true },
      order: { createdAt: 'DESC' },
    });
  }

  /** Attachments uploaded by one user (database-side filter). */
  async findByUploader(userId: number): Promise<Attachment[]> {
    return this.attachmentRepository.find({
      where: { uploader: { id: userId } },
      relations: { node: true, uploader: true },
      order: { createdAt: 'DESC' },
    });
  }

  /** Total bytes the user has uploaded (for the storage quota). */
  async usedBytes(userId: number): Promise<number> {
    const row = await this.attachmentRepository
      .createQueryBuilder('a')
      .select('COALESCE(SUM(a.size), 0)', 'total')
      .where('a.uploaderId = :userId', { userId })
      .getRawOne();
    return Number(row?.total ?? 0);
  }

  /**
   * Whether `size` more bytes stay within the quota. Files in tasks the user can no longer open do not count: they
   * could not delete them. (Looked up only when it matters. A limited API token sees less than its owner, so with
   * one every file counts.)
   */
  async fits(userId: number, size: number, quota: number): Promise<boolean> {
    let used = await this.usedBytes(userId);
    if (used + size <= quota) return true;
    if (usesLimitedToken()) return false;
    const perTask = await this.attachmentRepository
      .createQueryBuilder('a')
      .select('a.nodeId', 'nodeId')
      .addSelect('SUM(a.size)', 'bytes')
      .where('a.uploaderId = :userId', { userId })
      .groupBy('a.nodeId')
      .getRawMany<{ nodeId: number; bytes: string }>();
    for (const t of perTask) {
      if ((await this.access.level(userId, Number(t.nodeId), true)) >= Access.READ) continue;
      used -= Number(t.bytes);
      if (used + size <= quota) return true;
    }
    return false;
  }

  async findById(id: number): Promise<Attachment | null> {
    return this.attachmentRepository.findOne({ where: { id }, relations: { node: true, uploader: true } });
  }

  async create(attachment: DeepPartial<Attachment>): Promise<Attachment> {
    const newAttachment = this.attachmentRepository.create(attachment);
    return this.attachmentRepository.save(newAttachment);
  }

  async remove(id: number): Promise<void> {
    await this.attachmentRepository.delete(id);
  }
}
