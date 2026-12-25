import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { track } from '../../common/background';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { Notification, NotificationType } from './notification.entity';
import { AccountService } from '../account/account.service';
import { UserService } from '../user/user.service';
import { Access, NodeAccessService } from '../node/node-access.service';
import { Translator } from '../../i18n/translator.service';

export interface NotifyEvent {
  type: NotificationType;
  /** Who should hear about it. Duplicates and the actor themself are dropped. */
  recipients: Array<number | null | undefined>;
  /** The person who did it; never notified about their own action. Null for system events (reminders). */
  actorId: number | null;
  actorName?: string;
  /** The task or project it is about; null for one about the user's account (an API token). */
  nodeId: number | null;
  /** For `team`. */
  teamId?: number;
  /** `token`: `title` is the token's name; `webhook`: the host it sends to. */
  kind: NotificationKind;
  title: string;
}

export type NotificationKind = 'task' | 'project' | 'team' | 'token' | 'webhook' | 'account';

/** Where in the app a notification leads (a path for MailService.link). */
export function notificationPath(n: {
  type?: NotificationType;
  kind: NotificationKind;
  nodeId: number | null;
  teamId?: number;
}): string {
  if (n.kind === 'team') return n.teamId ? `/teams/${n.teamId}` : '/teams';
  if (n.type === 'approval_requested') return '/approvals';
  if (n.kind === 'account') return '/user/settings/deletion';
  if (n.type === 'webhook_disabled') {
    return n.nodeId == null ? '/user/settings/webhooks' : `/projects/${n.nodeId}/settings/webhooks`;
  }
  if (n.kind === 'token' || n.nodeId == null) return '/user/settings/api-tokens';
  return n.kind === 'project' ? `/projects/${n.nodeId}` : `/tasks/${n.nodeId}`;
}

/** A notification that was just stored, as listeners (notification channels) receive it. */
export interface CreatedNotification {
  id: number;
  userId: number;
  type: NotificationType;
  /** Already worded in the recipient's language. */
  message: string;
  language: string | null;
  nodeId: number | null;
  teamId?: number;
  kind: NotificationKind;
}

export type NotificationListener = (created: CreatedNotification[]) => void;

const clip = (v: string, n: number) => (v.length > n ? v.slice(0, n - 1) + '…' : v);

/** The newest ones the app shows. */
export const MAX_LISTED = 100;
/** Read ones are removed this long after they were read. */
const KEEP_READ_DAYS = 90;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class NotificationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationService.name);
  private readonly listeners: NotificationListener[] = [];
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    private readonly users: UserService,
    private readonly translator: Translator,
    private readonly access: NodeAccessService,
    private readonly accounts: AccountService,
  ) {}

  onModuleInit() {
    this.accounts.onDeletionStopped((userId) => {
      const about = { nodeId: null, kind: 'account', title: '' } as const;
      void this.notify({ type: 'deletion_stopped', recipients: [userId], actorId: null, ...about });
    });
    const cleanup = () =>
      this.removeOldRead().catch((e: Error) => this.logger.warn(`Notification cleanup failed: ${e.message}`));
    void cleanup();
    this.timer = setInterval(cleanup, CLEANUP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Delete what was read long ago (reading is the last change of a row); on the database clock. */
  async removeOldRead(): Promise<number> {
    const done = await this.notificationRepository
      .createQueryBuilder()
      .delete()
      .where(`\`read\` = 1 AND updatedAt < NOW() - INTERVAL ${KEEP_READ_DAYS} DAY`)
      .execute();
    return done.affected ?? 0;
  }

  /** The newest ones. */
  async findAll(userId: number, limit = MAX_LISTED): Promise<Notification[]> {
    return this.notificationRepository.find({
      where: { user: { id: userId } },
      relations: { user: true },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: limit,
    });
  }

  async findById(id: number): Promise<Notification | null> {
    return this.notificationRepository.findOne({ where: { id }, relations: { user: true } });
  }

  /**
   * Be told about notifications right after they are stored (e.g. to forward them to a chat). Listeners
   * run synchronously and must hand any slow work to the background themselves; errors are logged.
   */
  onCreated(listener: NotificationListener): void {
    this.listeners.push(listener);
  }

  async create(notification: DeepPartial<Notification>): Promise<Notification> {
    const newNotification = this.notificationRepository.create(notification);
    return this.notificationRepository.save(newNotification);
  }

  /**
   * Tell people about something that happened. Never throws and never blocks the action that
   * caused it: a failed notification must not fail an assignment or a comment. False when it could not be stored.
   */
  notify(event: NotifyEvent): Promise<boolean> {
    return track(this.tell(event));
  }

  private async tell(event: NotifyEvent): Promise<boolean> {
    try {
      const wanted = [...new Set(event.recipients.filter((id): id is number => typeof id === 'number'))].filter(
        (id) => id !== event.actorId,
      );
      const ids = await this.whoCanRead(event, wanted);
      if (!ids.length) return true;
      const params = JSON.stringify({
        actor: event.actorName ?? '',
        title: event.title,
        kind: event.kind,
        ...(event.teamId ? { teamId: event.teamId } : {}),
      });
      // The stored text is written in each recipient's own language: it is what an email, a push
      // message or a data export shows when they are not in the app. (The app itself words known
      // types from `params`, in whatever language is selected at that moment.)
      const languages = await this.users.languagesOf(ids);
      const args = { actor: clip(event.actorName ?? '', 60), title: clip(event.title, 120) };
      const saved = await this.notificationRepository.save(
        ids.map((id) =>
          this.notificationRepository.create({
            message: clip(this.translator.t(languages.get(id), `notification.${event.type}`, args), 255),
            type: event.type,
            nodeId: event.nodeId,
            params,
            user: { id },
          }),
        ),
      );
      const created: CreatedNotification[] = saved.map((n) => ({
        id: n.id,
        userId: n.user.id,
        type: event.type,
        message: n.message,
        language: languages.get(n.user.id) ?? null,
        nodeId: event.nodeId,
        ...(event.teamId ? { teamId: event.teamId } : {}),
        kind: event.kind,
      }));
      for (const listener of this.listeners) {
        try {
          listener(created);
        } catch (err) {
          this.logger.warn(`A notification listener failed: ${(err as Error).message}`);
        }
      }
      return true;
    } catch (err) {
      this.logger.warn(`Could not create a ${event.type} notification: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Only people who can (still) read the task or project hear about it: a creator, an assignee or the author of a
   * reminder may have lost access since. Whoever a project was transferred away from is told in any case.
   */
  private async whoCanRead(event: NotifyEvent, ids: number[]): Promise<number[]> {
    if (event.nodeId == null || event.type === 'project_transferred_away') return ids;
    const out: number[] = [];
    // Trashed ones count too: a project can be transferred while it is in the trash.
    for (const id of ids) if ((await this.access.level(id, event.nodeId, true)) >= Access.READ) out.push(id);
    return out;
  }

  async markAsRead(id: number): Promise<Notification | null> {
    await this.notificationRepository.update(id, { read: true });
    return this.findById(id);
  }

  async markAllAsRead(userId: number): Promise<void> {
    await this.notificationRepository.update({ user: { id: userId }, read: false }, { read: true });
  }

  async remove(id: number): Promise<void> {
    await this.notificationRepository.delete(id);
  }
}
