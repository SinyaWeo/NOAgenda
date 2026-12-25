import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { NotificationService, notificationPath, type CreatedNotification } from '../notification/notification.service';
import { MailService } from '../mail/mail.service';
import { UserService } from '../user/user.service';
import { track } from '../../common/background';
import { Translator } from '../../i18n/translator.service';
import { JobQueue, type Job } from '../../common/job-queue';
import { PluginRegistry } from './plugin-registry.service';
import { PluginService } from './plugin.service';
import { ChannelError, type ChannelMessage, type FieldValues, type PluginDefinition } from './plugin.types';
import type { UserPluginSetting } from './user-plugin-setting.entity';

/** Waits before the 2nd and 3rd attempt of a delivery. */
export const CHANNEL_RETRY_DELAYS_MS = [2000, 10000];
/** A channel that takes longer than this waits with those that fail, until it is faster. */
const SLOW_MS = 2000;
/** The longest wait a chat service may ask for. */
const MAX_RETRY_AFTER_MS = 5 * 60_000;

/**
 * Forwards new notifications to the notification channels (plugins with `channel`) of the users who
 * switched them on for that notification type. Runs in the background with bounded concurrency and a few
 * retries; a failing channel never affects the action that caused the notification. The outcome of the
 * latest delivery is kept on the user's settings so they can see when something is wrong.
 */
@Injectable()
export class PluginChannelService implements OnModuleInit {
  private readonly logger = new Logger(PluginChannelService.name);
  readonly queue = new JobQueue(this.logger, 'Notification channel', {
    concurrency: 5,
    perOwner: 2,
    trouble: 2,
    maxQueued: 1000,
    maxQueuedPerOwner: 200,
    maxBytes: 8 * 1024 * 1024,
    maxBytesPerOwner: 2 * 1024 * 1024,
  });

  constructor(
    private readonly notifications: NotificationService,
    private readonly plugins: PluginService,
    private readonly registry: PluginRegistry,
    private readonly mail: MailService,
    private readonly translator: Translator,
    private readonly users: UserService,
  ) {}

  onModuleInit() {
    this.notifications.onCreated((created) => {
      void track(this.dispatch(created)).catch((err: unknown) =>
        this.logger.warn(`Notification channel dispatch failed: ${(err as Error).message}`),
      );
    });
  }

  async dispatch(created: CreatedNotification[]): Promise<void> {
    const keys = (await this.plugins.enabledKeys()).filter((k) => this.registry.get(k)?.channel);
    if (!keys.length || !created.length) return;
    // Nothing goes to a locked account.
    const reachable = await this.users.reachable(created.map((n) => n.userId));
    const settings = await this.plugins.activeUserSettings([...reachable], keys);
    if (!settings.length) return;
    const app = await this.mail.appName().catch(() => 'NOAgenda');
    for (const n of created) {
      for (const row of settings) {
        if (row.userId !== n.userId || !row.types.split(',').includes(n.type)) continue;
        const def = this.registry.get(row.pluginKey) as PluginDefinition;
        const message: ChannelMessage = {
          userId: n.userId,
          type: n.type,
          text: n.message,
          link: this.mail.link(notificationPath(n)),
          linkLabel: this.translator.t(n.language, 'notification.open', { app }),
        };
        this.queue.push(`user:${row.userId}`, this.job(def, row.id, message, 0));
      }
    }
  }

  private job(def: PluginDefinition, rowId: number, message: ChannelMessage, n: number): Job {
    return {
      run: () => this.attempt(def, rowId, message, n),
      load: { bytes: 2 * message.text.length },
      dropped: () => void track(this.plugins.recordDropped(rowId)).catch(() => undefined),
    };
  }

  /** One attempt; a retryable failure is queued again after a delay instead of holding a worker. */
  private async attempt(def: PluginDefinition, rowId: number, message: ChannelMessage, n: number): Promise<void> {
    // It may have been switched off, disconnected or given another address while this waited in the queue or for a
    // retry: it goes where the settings point now.
    const row = await this.plugins.current(rowId);
    const admin = row && (await this.plugins.enabledConfig(def.key));
    if (!row || !admin || !(await this.users.reachable([row.userId])).has(row.userId)) {
      this.queue.setTrouble(`user:${message.userId}`, rowId, false);
      return;
    }
    const begun = performance.now();
    const error = await this.sendOnce(def, row, message, admin);
    this.queue.setTrouble(`user:${row.userId}`, rowId, !!error?.retry || performance.now() - begun > SLOW_MS);
    const delay = CHANNEL_RETRY_DELAYS_MS[n];
    if (error && error.retry && delay !== undefined) {
      this.queue.pushLater(
        `user:${row.userId}`,
        this.job(def, rowId, message, n + 1),
        Math.max(delay, Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS)),
      );
      return;
    }
    await this.plugins.recordDelivery(row.id, error?.message ?? null);
  }

  /** Deliver once with the user's current settings; returns the error, or null on success. Never throws. */
  async sendOnce(
    def: PluginDefinition,
    row: UserPluginSetting,
    message: ChannelMessage,
    admin: FieldValues,
  ): Promise<ChannelError | null> {
    try {
      await def.channel?.send(message, this.plugins.userValues(def, row), admin);
      return null;
    } catch (err) {
      return err instanceof ChannelError ? err : new ChannelError((err as Error).message, false);
    }
  }

  /** "Send a test message" from the user's settings: delivered now, and the outcome returned. */
  async test(userId: number, key: string, language: string | null): Promise<{ ok: boolean; error: string | null }> {
    const { def, admin, row } = await this.plugins.userChannel(userId, key);
    const app = await this.mail.appName().catch(() => 'NOAgenda');
    const error = await this.sendOnce(
      def,
      row,
      {
        userId,
        type: null,
        text: this.translator.t(language, 'notification.channel_test', { app }),
        link: this.mail.link('/'),
        linkLabel: this.translator.t(language, 'notification.open', { app }),
      },
      admin,
    );
    await this.plugins.recordDelivery(row.id, error?.message ?? null);
    return { ok: !error, error: error?.message ?? null };
  }
}
