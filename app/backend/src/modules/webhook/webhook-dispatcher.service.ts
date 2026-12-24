import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { Webhook } from './webhook.entity';
import { Node } from '../node/node.entity';
import { Access, NodeAccessService } from '../node/node-access.service';
import { DomainEvent, DomainEvents } from '../../common/domain-events';
import { assertPublicHttpUrl, BLOCKED_ADDRESS } from '../../common/url-guard';
import { isDemoMode } from '../../common/demo-users';
import { JobQueue } from '../../common/job-queue';
import { NotificationService } from '../notification/notification.service';
import { UserService } from '../user/user.service';
import { safePost } from '../../common/safe-post';

/** Waits before the 2nd and 3rd attempt. A webhook is tried three times at most. */
const RETRY_DELAYS_MS = [2000, 10000];
/** One change of many tasks (500 in a Gantt move) must fit, for several webhooks of the same person. */
const QUEUE_LIMITS = { concurrency: 10, perOwner: 3, maxQueued: 10000, maxQueuedPerOwner: 2000 };
/** After this many failed deliveries in a row, over at least this long, the webhook is switched off. */
export const MAX_CONSECUTIVE_FAILURES = 20;
export const MAX_FAILING_HOURS = 24;
/** Note dropped deliveries of a webhook at most this often. */
const DROP_NOTE_MS = 60_000;

/** One event on its way to one webhook: the same in every attempt, so the receiver can recognise a repeat. */
export interface Delivery {
  id: string;
  event: string;
  occurredAt: Date;
  data: unknown;
}

export interface DeliveryResult {
  ok: boolean;
  status: number | null;
  error: string | null;
}

/** The person whose webhook it is, or who set up the project's; null when that is not known (older ones). */
const answersFor = (h: Pick<Webhook, 'userId' | 'createdBy'>): number | null => h.userId ?? h.createdBy ?? null;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** Whose share of the queue a delivery uses: the webhook's user, or who set up the project's (older: the project). */
const ownerOf = (h: Pick<Webhook, 'userId' | 'createdBy' | 'projectId'>): string => {
  const user = answersFor(h);
  return user != null ? `user:${user}` : `project:${h.projectId}`;
};

/**
 * Sends domain events to the webhooks that asked for them.
 *
 * - A project webhook gets events of that project; a user webhook gets events of everything the user can read.
 * - Each delivery is `POST` JSON `{ event, occurredAt, deliveredAt, data }` with `X-NOAgenda-Event`,
 *   `X-NOAgenda-Delivery` (the same id in every attempt) and, when the webhook has a
 *   secret, `X-NOAgenda-Signature: sha256=<HMAC-SHA256 of the body>`.
 * - 5 s timeout, up to 3 attempts for network errors / 5xx / 429, no redirects followed, and the address is
 *   re-checked against internal networks right before connecting.
 * - Deliveries run in the background with bounded concurrency and never affect the action that caused them. Each
 *   person's webhooks have their own share of it (`ownerOf`), so slow ones hold up only their owner's.
 */
@Injectable()
export class WebhookDispatcher implements OnModuleInit {
  private readonly logger = new Logger(WebhookDispatcher.name);
  private readonly queue = new JobQueue(this.logger, 'Webhook', QUEUE_LIMITS);

  constructor(
    @InjectRepository(Webhook) private readonly hooks: Repository<Webhook>,
    @InjectRepository(Node) private readonly nodes: Repository<Node>,
    private readonly access: NodeAccessService,
    private readonly events: DomainEvents,
    private readonly users: UserService,
    private readonly notifications: NotificationService,
  ) {}

  /** Webhooks whose dropped deliveries were noted a moment ago. */
  private readonly dropNoted = new Map<number, number>();

  onModuleInit() {
    this.events.on((e) =>
      this.dispatch(e).catch((err) => this.logger.warn(`Webhook dispatch failed: ${(err as Error).message}`)),
    );
  }

  /** The project a node belongs to, for events that did not say. */
  private async projectOf(nodeId: number): Promise<number | null> {
    // withDeleted: the node (or an ancestor) may already be in the trash, e.g. for a delete event.
    const select = { id: true, type: true, parentId: true } as const;
    let cur = await this.nodes.findOne({ where: { id: nodeId }, select, withDeleted: true });
    for (let depth = 0; cur && depth < 64; depth++) {
      if (cur.type === 'project') return cur.id;
      if (cur.parentId == null) return null;
      cur = await this.nodes.findOne({ where: { id: cur.parentId }, select, withDeleted: true });
    }
    return null;
  }

  /** Webhooks that should receive this event. */
  async recipientsOf(e: DomainEvent): Promise<Webhook[]> {
    const wanted = await this.hooks.find({
      where: [
        { active: true, event: e.name },
        { active: true, event: '*' },
      ],
    });
    if (!wanted.length) return [];
    const reachable = await this.users.reachable(wanted.flatMap((h) => answersFor(h) ?? []));
    const candidates = wanted.filter((h) => {
      const user = answersFor(h);
      return user === null || reachable.has(user);
    });
    const projectId = e.projectId !== undefined ? e.projectId : await this.projectOf(e.nodeId);
    const levels = new Map<number, boolean>();
    const mayRead = async (userId: number): Promise<boolean> => {
      const isOwner = e.owner != null && userId === e.owner;
      if (isOwner && projectId === e.nodeId) return true;
      // A personal task: its creator, while they can read it (a subtask in someone else's tree may be closed to them).
      if (projectId == null && !isOwner) return false;
      if (!levels.has(userId)) {
        const level =
          projectId == null
            ? await this.access.level(userId, e.nodeId, true)
            : await this.access.level(userId, projectId, true); // the project may be what was just deleted
        levels.set(userId, level >= Access.READ);
      }
      return levels.get(userId)!;
    };
    const out: Webhook[] = [];
    for (const hook of candidates) {
      if (hook.projectId != null) {
        if (hook.projectId === projectId && (await this.stillManaged(hook))) out.push(hook);
      } else if (hook.userId != null && (await mayRead(hook.userId))) {
        out.push(hook);
      }
    }
    return out;
  }

  /** A project webhook works only while the Manager who set it up still is one (unknown for older webhooks: null). */
  async stillManaged(hook: Pick<Webhook, 'projectId' | 'createdBy'>): Promise<boolean> {
    if (hook.projectId == null || hook.createdBy == null) return true;
    return (await this.access.level(hook.createdBy, hook.projectId, true)) >= Access.ADMIN;
  }

  async dispatch(e: DomainEvent): Promise<void> {
    // None can be made on the demo; one from before it became a demo stays silent too.
    if (e.auditOnly || isDemoMode()) return;
    for (const hook of await this.recipientsOf(e)) {
      const delivery = { id: randomUUID(), event: e.name, occurredAt: e.at ?? new Date(), data: e.data };
      if (!this.queue.push(ownerOf(hook), () => this.attempt(hook, delivery, 0))) void this.noteDropped(hook.id);
    }
  }

  /** One attempt: POST the payload. Never throws. */
  async deliverOnce(
    hook: Pick<Webhook, 'url' | 'secret'>,
    { id, event, occurredAt, data }: Delivery,
  ): Promise<DeliveryResult & { retry: boolean }> {
    const body = JSON.stringify({
      event,
      occurredAt: occurredAt.toISOString(),
      deliveredAt: new Date().toISOString(),
      data,
    });
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'NOAgenda-Webhook',
      'X-NOAgenda-Event': event,
      'X-NOAgenda-Delivery': id,
    };
    if (hook.secret)
      headers['X-NOAgenda-Signature'] = 'sha256=' + createHmac('sha256', hook.secret).update(body).digest('hex');
    try {
      await assertPublicHttpUrl(hook.url); // DNS may have changed since it was saved
    } catch (err) {
      return { ok: false, status: null, error: this.clip((err as Error).message), retry: false };
    }
    try {
      const status = await this.send(hook.url, headers, body);
      if (status >= 200 && status < 300) return { ok: true, status, error: null, retry: false };
      return {
        ok: false,
        status,
        error: status >= 300 && status < 400 ? 'Redirects are not followed' : `HTTP ${status}`,
        retry: status >= 500 || status === 429,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === BLOCKED_ADDRESS) {
        // The name resolved to an internal address at connect time (see publicLookup).
        return { ok: false, status: null, error: this.clip((err as Error).message), retry: false };
      }
      const timedOut = (err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError';
      return {
        ok: false,
        status: null,
        error: timedOut ? 'Timed out' : this.clip((err as Error).message),
        retry: true,
      };
    }
  }

  /**
   * POST `body` and resolve with the HTTP status. Redirects are not followed (they could lead somewhere
   * internal) and the connection goes through {@link publicLookup}, which refuses internal addresses using
   * the very DNS answer it connects to. Public so tests can replace it.
   */
  send(rawUrl: string, headers: Record<string, string>, body: string): Promise<number> {
    return safePost(rawUrl, headers, body);
  }

  private clip(s: string): string {
    return s.length > 255 ? s.slice(0, 254) + '…' : s;
  }

  /**
   * One delivery attempt from the queue. A retryable failure is put back in the queue after its delay
   * instead of waiting here, so a slow or broken endpoint does not keep a worker slot while it waits.
   */
  private async attempt(queued: Webhook, delivery: Delivery, n: number): Promise<void> {
    // It may have been switched off or deleted while this waited in the queue or for a retry.
    // Read again, also for a new address or secret.
    const hook = await this.hooks.findOneBy({ id: queued.id, active: true });
    if (!hook) return;
    const user = answersFor(hook);
    if (user !== null && !(await this.users.reachable([user])).has(user)) return;
    const result = await this.deliverOnce(hook, delivery);
    const delay = RETRY_DELAYS_MS[n];
    if (!result.ok && result.retry && delay !== undefined) {
      this.queue.pushLater(
        ownerOf(hook),
        () => this.attempt(hook, delivery, n + 1),
        delay,
        () => void this.noteDropped(hook.id),
      );
      return;
    }
    await this.record(hook.id, result);
  }

  /** Remember the outcome; too many failures in a row switch the webhook off. */
  async record(id: number, r: DeliveryResult): Promise<void> {
    try {
      if (r.ok) {
        await this.hooks.update(id, {
          lastStatus: r.status,
          lastError: null,
          lastDeliveryAt: new Date(),
          failureCount: 0,
          failingSince: null,
        });
        return;
      }
      await this.hooks.update(id, {
        lastStatus: r.status,
        lastError: r.error,
        lastDeliveryAt: new Date(),
        failureCount: () => 'failureCount + 1',
        failingSince: () => 'COALESCE(failingSince, NOW())',
      });
      // One statement, on the database clock: only one of several failing deliveries switches it off and says so.
      const off = await this.hooks
        .createQueryBuilder()
        .update()
        .set({ active: false })
        .where('id = :id AND active = 1 AND failureCount >= :failures', { id, failures: MAX_CONSECUTIVE_FAILURES })
        .andWhere(`failingSince <= NOW() - INTERVAL ${MAX_FAILING_HOURS} HOUR`)
        .execute();
      if (off.affected) await this.tellSwitchedOff(id);
    } catch (err) {
      this.logger.warn(`Could not record webhook result: ${(err as Error).message}`);
    }
  }

  /** Tell whoever answers for the webhook that it stopped; for one of unknown author, the project's owner. */
  private async tellSwitchedOff(id: number): Promise<void> {
    this.logger.warn(`Webhook ${id} switched off: nothing was delivered for ${MAX_FAILING_HOURS} hours`);
    const hook = await this.hooks.findOneBy({ id });
    if (!hook) return;
    const project =
      hook.projectId != null
        ? await this.nodes.findOne({ where: { id: hook.projectId }, select: { id: true, ownerId: true } })
        : null;
    await this.notifications.notify({
      type: 'webhook_disabled',
      recipients: [answersFor(hook) ?? project?.ownerId],
      actorId: null,
      nodeId: hook.projectId ?? null,
      kind: 'webhook',
      title: hostOf(hook.url), // never the whole address: it may carry a credential
    });
  }

  /** Deliveries were given up because too many were waiting: show it at the webhook. */
  private async noteDropped(id: number): Promise<void> {
    const now = Date.now();
    if (now - (this.dropNoted.get(id) ?? 0) < DROP_NOTE_MS) return;
    this.dropNoted.set(id, now);
    await this.hooks
      .update(id, { droppedAt: new Date() })
      .catch((err: Error) => this.logger.warn(`Could not note dropped deliveries: ${err.message}`));
  }

  /** "Send test": one synchronous `ping`, recorded like a real delivery. */
  async sendTest(hook: Webhook): Promise<DeliveryResult> {
    const { retry: _retry, ...result } = await this.deliverOnce(hook, {
      id: randomUUID(),
      event: 'ping',
      occurredAt: new Date(),
      data: { message: 'Test delivery from NOAgenda', webhookId: hook.id },
    });
    await this.record(hook.id, result);
    return result;
  }
}
