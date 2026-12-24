import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Webhook } from './webhook.entity';

/** Webhooks one user, or one project, may have. */
export const MAX_WEBHOOKS = 20;
export const TOO_MANY_WEBHOOKS = `At most ${MAX_WEBHOOKS} webhooks are allowed here: delete one first`;

@Injectable()
export class WebhookService {
  constructor(
    @InjectRepository(Webhook)
    private readonly webhookRepository: Repository<Webhook>,
  ) {}

  async findAll(filter?: { projectId?: number; userId?: number }): Promise<Webhook[]> {
    const where: FindOptionsWhere<Webhook> = {};
    if (filter?.projectId !== undefined) where.projectId = filter.projectId;
    if (filter?.userId !== undefined) where.userId = filter.userId;
    return this.webhookRepository.find({ where, order: { createdAt: 'DESC' } });
  }

  async findById(id: number): Promise<Webhook | null> {
    return this.webhookRepository.findOne({ where: { id } });
  }

  async create(data: Partial<Webhook>): Promise<Webhook> {
    const scope = data.projectId != null ? { projectId: data.projectId } : { userId: data.userId };
    if ((await this.webhookRepository.countBy(scope)) >= MAX_WEBHOOKS) throw new BadRequestException(TOO_MANY_WEBHOOKS);
    const webhook = this.webhookRepository.create(data);
    return this.webhookRepository.save(webhook);
  }

  async update(id: number, data: Partial<Webhook>): Promise<Webhook | null> {
    await this.webhookRepository.update(id, data as QueryDeepPartialEntity<Webhook>);
    return this.findById(id);
  }

  /**
   * After a password reset: switch off the user's own webhooks and the project webhooks they answer for, until someone
   * who may manage them switches them on again. Returns how many were switched off.
   */
  async suspendAll(userId: number): Promise<number> {
    const off = { active: false, suspendedAt: new Date() };
    const own = await this.webhookRepository.update({ userId, active: true }, off);
    const inProjects = await this.webhookRepository.update({ createdBy: userId, active: true }, off);
    return (own.affected ?? 0) + (inProjects.affected ?? 0);
  }

  async remove(id: number): Promise<void> {
    await this.webhookRepository.delete(id);
  }
}
