import type { AddressInfo } from 'node:net';
import { Injectable, NotFoundException } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, MoreThanOrEqual, Raw, Repository, type FindOptionsWhere } from 'typeorm';
import { Activity } from '../activity/activity.entity';
import { toActivityEntry, type ActivityEntry } from '../activity/activity.service';
import { ApiToken } from '../api-token/api-token.entity';
import { McpApi, McpApiError } from '../mcp/mcp-api';
import { BUCKET_STATUS_MISMATCH, NodeService, UNKNOWN_BUCKET } from '../node/node.service';
import { ITEM_CHANGED } from '../checklist-item/checklist-item.service';
import { MAX_UNDO_ENTRIES } from './dto/token-undo.dto';
import { planUndo, type NodeNow, type PlannedUndo, type UndoSkipReason } from './token-undo.plan';

export interface UndoPreviewItem {
  entry: ActivityEntry;
  status: 'undo' | 'skip';
  reason?: UndoSkipReason;
  /** Goes with the task, project or idea the token created. */
  withNode?: boolean;
  /** Fields of an update that stay as they are. */
  keptFields?: string[];
}

export interface UndoPreview {
  /** As the activity log names it (the token may be deleted already). */
  tokenName: string | null;
  items: UndoPreviewItem[];
  /** There are more entries than listed: undo these, then preview again. */
  more: boolean;
}

export interface UndoResultItem {
  entryId: number;
  /** `stopped`: not tried, because the server asked to slow down; preview again in a minute. */
  status: 'done' | 'skip' | 'failed' | 'stopped';
  reason?: UndoSkipReason;
  /** Why a request failed (the API's own message). */
  message?: string;
}

/**
 * Undo what one API token (an agent or a script) did since a moment, from the activity log, newest first.
 * Every step is a request to the app's own REST API with the signed-in user's session, so it is checked, recorded
 * and announced like a change made by hand; nothing is undone that someone else has changed since.
 */
@Injectable()
export class TokenUndoService {
  constructor(
    @InjectRepository(Activity) private readonly activities: Repository<Activity>,
    @InjectRepository(ApiToken) private readonly tokens: Repository<ApiToken>,
    private readonly nodes: NodeService,
    private readonly http: HttpAdapterHost,
  ) {}

  /** `within`: seconds back from now (by the database clock); undefined: everything in the log. */
  async preview(userId: number, tokenId: number, within?: number): Promise<UndoPreview> {
    const recent = within ? { createdAt: Raw((col) => `${col} >= NOW(6) - INTERVAL :within SECOND`, { within }) } : {};
    const { entries, more, tokenName } = await this.load(userId, tokenId, recent);
    const plan = await this.plan(tokenId, entries);
    return {
      tokenName,
      more,
      items: plan.map((p) => ({
        entry: toActivityEntry(p.entry),
        status: p.status,
        ...(p.reason ? { reason: p.reason } : {}),
        ...(p.withNode ? { withNode: true } : {}),
        ...(p.keptFields ? { keptFields: p.keptFields } : {}),
      })),
    };
  }

  /**
   * Undo the chosen entries of a preview. The token's newer entries are planned too (they may stand in the way),
   * but only the chosen ones are undone. `session`: the caller's own access token, so every step is checked as theirs.
   */
  async run(userId: number, tokenId: number, entryIds: number[], session: string): Promise<UndoResultItem[]> {
    const { entries } = await this.load(userId, tokenId, { id: MoreThanOrEqual(Math.min(...entryIds)) });
    const plan = await this.plan(tokenId, entries, new Set(entryIds));
    const api = new McpApi(this.ownAddress(), session);
    const results: UndoResultItem[] = [];
    let stopped = false;
    for (const step of plan) {
      if (step.status === 'skip') {
        if (step.reason !== 'not_selected')
          results.push({ entryId: step.entry.id, status: 'skip', reason: step.reason });
        continue;
      }
      if (stopped) {
        results.push({ entryId: step.entry.id, status: 'stopped' });
        continue;
      }
      // What had to leave first is still below it (that step failed): deleting would take it along.
      if (step.after?.some((id) => !results.some((r) => r.entryId === id && r.status === 'done'))) {
        results.push({ entryId: step.entry.id, status: 'skip', reason: 'holds_moved' });
        continue;
      }
      try {
        await this.apply(api, step);
        results.push({ entryId: step.entry.id, status: 'done' });
      } catch (err) {
        if (err instanceof McpApiError && err.status === 429) {
          stopped = true;
          results.push({ entryId: step.entry.id, status: 'stopped' });
        } else if (err instanceof McpApiError && err.message === ITEM_CHANGED) {
          results.push({ entryId: step.entry.id, status: 'skip', reason: 'changed_since' });
        } else {
          results.push({
            entryId: step.entry.id,
            status: 'failed',
            message: err instanceof McpApiError ? err.message : 'The server failed to handle this request',
          });
        }
      }
    }
    return results;
  }

  private async apply(api: McpApi, step: PlannedUndo): Promise<void> {
    for (const op of step.ops) {
      if (op.method === 'DELETE') await api.delete(op.path);
      else if (op.method === 'PUT') await this.put(api, op.path, op.body ?? {});
      else if (op.method === 'PATCH') await api.patch(op.path, op.body ?? {});
      else {
        const created = await api.post<{ item?: { id?: number } } | null>(op.path, op.body ?? {});
        const itemId = created?.item?.id;
        if (op.tickCreatedItem && itemId) await api.patch(`${op.path}/${itemId}`, { done: true });
      }
    }
  }

  /** A board column that was deleted, or stands for another status by now, must not keep the rest from coming back. */
  private async put(api: McpApi, path: string, body: Record<string, unknown>): Promise<void> {
    try {
      await api.put(path, body);
    } catch (err) {
      const gone =
        err instanceof McpApiError &&
        err.status === 400 &&
        [UNKNOWN_BUCKET, BUCKET_STATUS_MISMATCH].includes(err.message);
      if (!gone || body.bucketId == null) throw err;
      const { bucketId: _column, ...rest } = body;
      if (Object.keys(rest).length) await api.put(path, rest);
    }
  }

  /**
   * The token's entries matching `filter`, newest first. The token must be the caller's: one they have, or one that
   * made changes in their name (so a deleted token's changes can still be undone). Anything else is 404.
   */
  private async load(userId: number, tokenId: number, filter: FindOptionsWhere<Activity>) {
    const own = await this.tokens.findOne({ where: { id: tokenId, userId }, select: { id: true, name: true } });
    const rows = await this.activities.find({
      where: { ...filter, apiTokenId: tokenId, actorId: userId },
      order: { id: 'DESC' },
      take: MAX_UNDO_ENTRIES + 1,
    });
    let tokenName = own?.name ?? rows[0]?.apiTokenName ?? null;
    if (!own && !rows.length) {
      const any = await this.activities.findOne({
        where: { apiTokenId: tokenId, actorId: userId },
        select: { id: true, apiTokenName: true },
        order: { id: 'DESC' },
      });
      if (!any) throw new NotFoundException();
      tokenName = any.apiTokenName;
    }
    return { entries: rows.slice(0, MAX_UNDO_ENTRIES), more: rows.length > MAX_UNDO_ENTRIES, tokenName };
  }

  private async plan(tokenId: number, entries: Activity[], selected?: Set<number>): Promise<PlannedUndo[]> {
    if (!entries.length) return [];
    const subtrees = new Map<number, number[]>();
    for (const e of entries) {
      const kind = e.action.startsWith(`${e.nodeType}.`) ? e.action.slice(e.nodeType.length + 1) : '';
      if ((kind === 'created' || kind === 'restored') && !subtrees.has(e.nodeId)) {
        subtrees.set(e.nodeId, await this.nodes.liveDescendantIds(e.nodeId));
      }
    }
    const nodeIds = [...new Set([...entries.map((e) => e.nodeId), ...[...subtrees.values()].flat()])];
    const oldest = entries[entries.length - 1].id;
    // Anything newer on those nodes that this token did not do: the user in the app, other people, other tokens.
    const others = await this.activities
      .createQueryBuilder('a')
      .where({ nodeId: In(nodeIds) })
      .andWhere('a.id > :oldest', { oldest })
      .andWhere(new Brackets((q) => q.where('a.apiTokenId IS NULL').orWhere('a.apiTokenId <> :tokenId', { tokenId })))
      .getMany();
    const stored = await this.nodes.findManyWithTrashed([...new Set(entries.map((e) => e.nodeId))]);
    const now = new Map<number, NodeNow>(
      stored.map((n) => [
        n.id,
        { state: n.deletedAt ? 'trash' : 'live', fields: n as unknown as Record<string, unknown> },
      ]),
    );
    return planUndo(entries, others, now, subtrees, selected);
  }

  /** This very process, over loopback. */
  private ownAddress(): string {
    const { port } = this.http.httpAdapter.getHttpServer().address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }
}
