import { Injectable, Logger } from '@nestjs/common';
import { OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { DomainEvent, DomainEvents, type NodeTexts } from '../../common/domain-events';
import { Activity } from '../activity/activity.entity';
import { NodeRevision } from './node-revision.entity';

/** Most revisions kept per node; the oldest go first. */
export const MAX_REVISIONS = 50;
const PAGE = 20;
const MAX_TITLE = 255;

export interface RevisionEntry {
  id: number;
  createdAt: Date;
  nodeId: number;
  title: string | null;
  description: string | null;
  actor: { id: number | null; username: string | null };
}

export interface RevisionPage {
  items: RevisionEntry[];
  /** Pass as `before` to get the next (older) page; null at the end. */
  next: number | null;
}

/**
 * Keeps the full title and description of a task, project or idea each time one of them is created or
 * changed (the audit log only shows shortened text). Listens to domain events, so the node layer
 * does not depend on it.
 */
@Injectable()
export class NodeRevisionService implements OnModuleInit {
  private readonly logger = new Logger(NodeRevisionService.name);

  constructor(
    @InjectRepository(NodeRevision) private readonly repo: Repository<NodeRevision>,
    private readonly events: DomainEvents,
  ) {}

  onModuleInit() {
    this.events.on(async (e) => {
      try {
        await this.handle(e);
      } catch (err) {
        this.logger.warn(`Could not record revision: ${(err as Error).message}`);
      }
    });
  }

  /** The description that a change made with one of this user's API tokens replaced, as its activity entry kept it. */
  async textBefore(entryId: number, actorId: number): Promise<{ nodeId: number; description: string } | null> {
    const entry = await this.repo.manager.getRepository(Activity).findOneBy({ id: entryId, actorId });
    const before = entry?.undoData?.before as { description?: unknown } | undefined;
    if (!entry || !/^(task|project)\.updated$/.test(entry.action) || typeof before?.description !== 'string')
      return null;
    return { nodeId: entry.nodeId, description: before.description };
  }

  async handle(e: DomainEvent): Promise<void> {
    const [kind, action] = e.name.split('.');
    if (kind !== 'task' && kind !== 'project' && kind !== 'idea') return;
    const touched =
      action === 'created' ||
      (action === 'updated' && !!e.changes && ('title' in e.changes || 'description' in e.changes));
    if (!touched) return;
    const data = (e.data ?? {}) as NodeTexts & { createdBy?: number | null; createdAt?: Date };
    // A task that came with a template or an import has no version yet: keep the text it came with first.
    if (e.texts && !(await this.repo.existsBy({ nodeId: e.nodeId }))) {
      await this.record(e.nodeId, e.texts.before, data.createdBy ?? null, data.createdAt);
    }
    await this.record(e.nodeId, e.texts?.after ?? data, e.actorId ?? null);
    await this.trim(e.nodeId);
  }

  private async record(nodeId: number, texts: NodeTexts, actorId: number | null, createdAt?: Date): Promise<void> {
    const { title, description } = texts;
    await this.repo.save(
      this.repo.create({
        nodeId,
        actorId,
        actorName: await this.usernameOf(actorId),
        title: typeof title === 'string' ? title.slice(0, MAX_TITLE) : null,
        description: typeof description === 'string' ? description : null,
        ...(createdAt ? { createdAt } : {}),
      }),
    );
  }

  /**
   * Who wrote the node's current description: the person behind the oldest of the newest revisions that all
   * have that text (later saves that only renamed it do not count). Null when it has no revision with a
   * description, or the text was written by no one known (an import). The caller falls back as it sees fit.
   */
  async descriptionAuthor(nodeId: number): Promise<{ id: number; username: string | null } | null> {
    const rows = await this.repo.find({
      where: { nodeId },
      order: { id: 'DESC' },
      select: { id: true, actorId: true, actorName: true, description: true },
    });
    if (!rows.length || !rows[0].description) return null;
    const current = rows[0].description;
    let author = rows[0];
    for (const row of rows) {
      if ((row.description ?? '') !== current) break;
      author = row;
    }
    return author.actorId ? { id: author.actorId, username: author.actorName } : null;
  }

  /** `descriptionAuthor`, or the node's creator for a description saved before revisions were kept. Null: no text. */
  async descriptionBy(node: {
    id: number;
    description?: string | null;
    createdBy?: number | null;
  }): Promise<{ id: number; username: string | null } | null> {
    if (!node.description) return null;
    const author = await this.descriptionAuthor(node.id);
    if (author) return author;
    return node.createdBy ? { id: node.createdBy, username: await this.usernameOf(node.createdBy) } : null;
  }

  /** Drop everything beyond the newest MAX_REVISIONS of a node. */
  private async trim(nodeId: number): Promise<void> {
    const keep = await this.repo.find({
      where: { nodeId },
      order: { id: 'DESC' },
      take: MAX_REVISIONS,
      select: { id: true },
    });
    if (keep.length < MAX_REVISIONS) return;
    await this.repo.delete({ nodeId, id: LessThan(keep[keep.length - 1].id) });
  }

  private async usernameOf(userId?: number | null): Promise<string | null> {
    if (!userId) return null;
    const rows: { username: string }[] = await this.repo.manager.query('SELECT username FROM users WHERE id = ?', [
      userId,
    ]);
    return rows?.[0]?.username ?? null;
  }

  private toEntry(r: NodeRevision): RevisionEntry {
    return {
      id: r.id,
      createdAt: r.createdAt,
      nodeId: r.nodeId,
      title: r.title,
      description: r.description,
      actor: { id: r.actorId, username: r.actorName },
    };
  }

  /** Newest first. The caller must already have checked read access to the node. */
  async list(nodeId: number, before?: number, limit = PAGE): Promise<RevisionPage> {
    const qb = this.repo.createQueryBuilder('r').where('r.nodeId = :nodeId', { nodeId });
    if (before) qb.andWhere('r.id < :before', { before });
    const rows = await qb
      .orderBy('r.id', 'DESC')
      .take(limit + 1)
      .getMany();
    const items = rows.slice(0, limit).map((r) => this.toEntry(r));
    return { items, next: rows.length > limit ? items[items.length - 1].id : null };
  }

  findById(id: number): Promise<NodeRevision | null> {
    return this.repo.findOne({ where: { id } });
  }
}
