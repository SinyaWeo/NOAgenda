import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { Notification, NotificationType } from './notification.entity';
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
  /** `token`: `title` is the token's name. */
  kind: NotificationKind;
  title: string;
}

export type NotificationKind = 'task' | 'project' | 'token';

/** Where in the app a notification leads (a path for MailService.link). */
export function notificationPath(n: {
  type?: NotificationType;
  kind: NotificationKind;
  nodeId: number | null;
}): string {
  if (n.type === 'approval_requested') return '/approvals';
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
  kind: NotificationKind;
}

export type NotificationListener = (created: CreatedNotification[]) => void;

const clip = (v: string, n: number) => (v.length > n ? v.slice(0, n - 1) + '…' : v);

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private readonly listeners: NotificationListener[] = [];

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    private readonly users: UserService,
    private readonly translator: Translator,
    private readonly access: NodeAccessService,
  ) {}

  async findAll(userId: number): Promise<Notification[]> {
    return this.notificationRepository.find({
      where: { user: { id: userId } },
      relations: { user: true },
      order: { createdAt: 'DESC' },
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
   * caused it: a failed notification must not fail an assignment or a comment.
   */
  async notify(event: NotifyEvent): Promise<void> {
    try {
      const wanted = [...new Set(event.recipients.filter((id): id is number => typeof id === 'number'))].filter(
        (id) => id !== event.actorId,
      );
      const ids = await this.whoCanRead(event, wanted);
      if (!ids.length) return;
      const params = JSON.stringify({ actor: event.actorName ?? '', title: event.title, kind: event.kind });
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
        kind: event.kind,
      }));
      for (const listener of this.listeners) {
        try {
          listener(created);
        } catch (err) {
          this.logger.warn(`A notification listener failed: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      this.logger.warn(`Could not create a ${event.type} notification: ${(err as Error).message}`);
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
