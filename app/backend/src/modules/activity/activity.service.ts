import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository, SelectQueryBuilder } from 'typeorm';
import { DomainEvent, DomainEvents } from '../../common/domain-events';
import { displayTokenName } from '../api-token/token-name';
import { Node } from '../node/node.entity';
import { nodeTitles } from '../node/node-sql';
import { sqlRunner } from '../../common/sql';
import { NodeService } from '../node/node.service';
import { Activity } from './activity.entity';

const DEFAULT_RETENTION_DAYS = 365;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;
const PAGE = 30;
const MAX_TITLE = 255;

/** What the API returns for one entry. */
export interface ActivityEntry {
  id: number;
  createdAt: Date;
  action: string;
  nodeId: number;
  nodeType: string;
  nodeTitle: string | null;
  projectId: number | null;
  /** `apiToken`: the name of the API token it was done with, when it was an agent or a script of theirs. */
  actor: { id: number | null; username: string | null; apiToken: string | null; apiTokenId: number | null };
  changes: Record<string, unknown> | null;
  /** For a move (`changes.parentId`): the names of the places it names, those the reader can open. */
  parents?: Record<number, string>;
}

export interface ActivityPage {
  items: ActivityEntry[];
  /** Pass as `before` to get the next (older) page; null at the end. */
  next: number | null;
}

export interface AdminActivityFilter {
  actor?: string;
  actorId?: number;
  projectId?: number;
  nodeId?: number;
  action?: string;
  from?: Date;
  to?: Date;
}

/** An entry as the API returns it: never the internal `undo` data. */
export function toActivityEntry(a: Activity): ActivityEntry {
  return {
    id: a.id,
    createdAt: a.createdAt,
    action: a.action,
    nodeId: a.nodeId,
    nodeType: a.nodeType,
    nodeTitle: a.nodeTitle,
    projectId: a.projectId,
    actor: { id: a.actorId, username: a.actorName, apiToken: a.apiTokenName, apiTokenId: a.apiTokenId },
    changes: a.changes,
  };
}

export function retentionDays(env: string | undefined = process.env.ACTIVITY_RETENTION_DAYS): number {
  const n = Number(env);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_RETENTION_DAYS;
}

/**
 * The audit trail: listens to domain events and keeps one row per change, forever independent of the
 * node it is about (so a deleted task or project stays visible). Old rows are purged after the
 * retention period.
 */
@Injectable()
export class ActivityService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ActivityService.name);
  private purgeTimer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(Activity) private readonly repo: Repository<Activity>,
    private readonly events: DomainEvents,
    private readonly nodes: NodeService,
  ) {}

  onModuleInit() {
    this.events.on(async (e) => {
      try {
        await this.record(e);
      } catch (err) {
        this.logger.warn(`Could not record activity: ${(err as Error).message}`);
      }
    });
    const purge = () =>
      this.purgeOld()
        .then((n) => n && this.logger.log(`Removed ${n} expired activity entr${n === 1 ? 'y' : 'ies'}`))
        .catch((e) => this.logger.warn(`Activity purge failed: ${(e as Error).message}`));
    void purge();
    this.purgeTimer = setInterval(purge, PURGE_INTERVAL_MS);
    this.purgeTimer.unref();
  }

  onModuleDestroy() {
    if (this.purgeTimer) clearInterval(this.purgeTimer);
  }

  /** Delete entries older than the retention period; returns how many. */
  async purgeOld(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - retentionDays() * 24 * 60 * 60 * 1000);
    const res = await this.repo.delete({ createdAt: LessThan(cutoff) });
    return res.affected ?? 0;
  }

  /** Add the names of the tasks and projects that moves on this page name, those that `mayName` allows. */
  async withParents(page: ActivityPage, mayName: (id: number) => Promise<boolean>): Promise<ActivityPage> {
    const placesOf = (e: ActivityEntry): number[] => {
      const p = e.changes?.parentId as { from?: unknown; to?: unknown } | undefined;
      return [p?.from, p?.to].filter((v): v is number => typeof v === 'number');
    };
    const ids: number[] = [];
    for (const id of new Set(page.items.flatMap(placesOf))) if (await mayName(id)) ids.push(id);
    if (!ids.length) return page;
    const titles = new Map((await nodeTitles(sqlRunner(this.repo.manager), ids)).map((r) => [r.id, r.title ?? '']));
    const items = page.items.map((e) => {
      const known = placesOf(e).filter((id) => titles.has(id));
      return known.length ? { ...e, parents: Object.fromEntries(known.map((id) => [id, titles.get(id) ?? ''])) } : e;
    });
    return { ...page, items };
  }

  /** Turn a domain event into a row. Does nothing for updates that changed nothing worth showing. */
  async record(e: DomainEvent): Promise<Activity | null> {
    if (e.name.endsWith('.updated') && e.changes && Object.keys(e.changes).length === 0) return null;
    const nodeType = e.name.startsWith('project.') ? 'project' : e.name.startsWith('idea.') ? 'idea' : 'task';
    const data = e.data ?? {};
    const projectId = e.projectId !== undefined ? e.projectId : await this.projectOf(e);
    const title = (data.title ?? data.name ?? e.title ?? null) as string | null;
    const row = this.repo.create({
      nodeId: e.nodeId,
      projectId,
      fromProjectId: e.fromProjectId !== undefined && e.fromProjectId !== projectId ? e.fromProjectId : null,
      actorId: e.actorId ?? null,
      actorName: await this.usernameOf(e.actorId),
      apiTokenName: displayTokenName(e.apiTokenName),
      apiTokenId: e.apiTokenId ?? null,
      ownerId: await this.ownerOf(e, projectId),
      nodeType,
      nodeTitle: typeof title === 'string' ? title.slice(0, MAX_TITLE) : null,
      action: e.name.slice(0, 50),
      changes: e.changes && Object.keys(e.changes).length ? e.changes : null,
      // Only a token's changes are ever undone in bulk.
      undoData: e.apiTokenId && e.undo ? e.undo : null,
    });
    return this.repo.save(row);
  }

  private async projectOf(e: DomainEvent): Promise<number | null> {
    const d = e.data ?? {};
    if (d.type && 'parentId' in d) {
      return this.nodes.projectIdOf({
        id: e.nodeId,
        type: d.type as 'project' | 'task',
        parentId: (d.parentId ?? null) as number | null,
      } as Parameters<NodeService['projectIdOf']>[0]);
    }
    return (await this.nodes.projectIdsOf([e.nodeId])).get(e.nodeId) ?? null;
  }

  private async ownerOf(e: DomainEvent, projectId: number | null): Promise<number | null> {
    if (projectId == null || projectId === e.nodeId) return e.owner ?? null;
    return (await this.nodes.projectOwner(projectId)) ?? e.owner ?? null;
  }

  private async usernameOf(userId?: number | null): Promise<string | null> {
    if (!userId) return null;
    const rows: { username: string }[] = await this.repo.manager.query('SELECT username FROM users WHERE id = ?', [
      userId,
    ]);
    return rows?.[0]?.username ?? null;
  }

  private async page(qb: SelectQueryBuilder<Activity>, before?: number, limit = PAGE): Promise<ActivityPage> {
    if (before) qb.andWhere('a.id < :before', { before });
    const rows = await qb
      .orderBy('a.id', 'DESC')
      .take(limit + 1)
      .getMany();
    const items = rows.slice(0, limit).map((r) => toActivityEntry(r));
    return { items, next: rows.length > limit ? items[items.length - 1].id : null };
  }

  /** History of one existing node. The caller must already have checked read access (`withShares`: Manager access). */
  forNode(nodeId: number, withShares: boolean, before?: number, limit?: number): Promise<ActivityPage> {
    const qb = this.repo.createQueryBuilder('a').where('a.nodeId = :nodeId', { nodeId });
    return this.page(this.sharesOnlyFor(withShares, qb), before, limit);
  }

  /** Who else has access is for Managers only, like the share list. */
  private sharesOnlyFor(allowed: boolean, qb: SelectQueryBuilder<Activity>): SelectQueryBuilder<Activity> {
    return allowed ? qb : qb.andWhere('a.action <> :shareAction', { shareAction: 'project.share_changed' });
  }

  /**
   * Everything that happened in a project (including to tasks that were since deleted or moved out). The caller checks
   * project read access (`withShares`: Manager access). A move out says only that: not where to, nor what else changed.
   */
  async forProject(projectId: number, withShares: boolean, before?: number, limit?: number): Promise<ActivityPage> {
    const qb = this.repo
      .createQueryBuilder('a')
      .where('(a.projectId = :projectId OR a.fromProjectId = :projectId)', { projectId });
    const page = await this.page(this.sharesOnlyFor(withShares, qb), before, limit);
    const items = page.items.map((e) => {
      if (e.projectId === projectId) return e;
      const moved = e.changes?.parentId as { from?: unknown } | undefined;
      return { ...e, projectId: null, changes: { parentId: { from: moved?.from ?? null, to: null } } };
    });
    return { ...page, items };
  }

  /** What the user did, plus what happened to their personal tasks and to their projects that no longer exist. */
  mine(userId: number, before?: number, limit?: number): Promise<ActivityPage> {
    const qb = this.repo.createQueryBuilder('a');
    // A project that is gone (deleted or in the trash) no longer has its own history to read.
    const projectExists = qb.subQuery().select('1').from(Node, 'n').where('n.id = a.projectId').getQuery();
    qb.where(
      `(a.actorId = :userId OR (a.ownerId = :userId AND (a.projectId IS NULL OR NOT EXISTS ${projectExists})))`,
      {
        userId,
      },
    );
    return this.page(qb, before, limit);
  }

  /** Everything, filtered. For app admins only: no access check by design. */
  admin(filter: AdminActivityFilter, before?: number, limit?: number): Promise<ActivityPage> {
    const qb = this.repo.createQueryBuilder('a').where('1 = 1');
    if (filter.actorId) qb.andWhere('a.actorId = :actorId', { actorId: filter.actorId });
    if (filter.actor) {
      // A name (now or when it was written down) or an id.
      qb.andWhere(
        '(a.actorName = :actor OR a.actorId IN (SELECT u.id FROM users u WHERE u.username = :actor) OR a.actorId = :actorNo)',
        { actor: filter.actor, actorNo: /^\d+$/.test(filter.actor) ? Number(filter.actor) : 0 },
      );
    }
    if (filter.projectId) qb.andWhere('a.projectId = :projectId', { projectId: filter.projectId });
    if (filter.nodeId) qb.andWhere('a.nodeId = :nodeId', { nodeId: filter.nodeId });
    if (filter.action) qb.andWhere('a.action = :action', { action: filter.action });
    if (filter.from) qb.andWhere('a.createdAt >= :from', { from: filter.from });
    if (filter.to) qb.andWhere('a.createdAt <= :to', { to: filter.to });
    return this.page(qb, before, limit ?? 50);
  }
}
