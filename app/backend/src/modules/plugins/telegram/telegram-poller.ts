import { setTimeout as sleep } from 'timers/promises';
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { isDemoMode } from '../../../common/demo-users';
import { sha256 } from '../../../common/tokens';
import { PluginService } from '../../plugin/plugin.service';
import { TelegramApi, TelegramError } from './telegram-api';
import { TELEGRAM_PLUGIN_KEY, TelegramService } from './telegram.service';

/** How long one getUpdates call waits for messages. */
export const POLL_TIMEOUT_S = 25;
/** How often to look again while the plugin is off. */
export const IDLE_MS = 30000;
const MIN_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 60000;

/**
 * Receives the bot's messages by long polling (`getUpdates`), so it works without a public address. Runs while
 * the plugin is on; picks up a new token or the plugin being switched on within {@link IDLE_MS}. Only one
 * process may poll a bot: Telegram answers 409 to a second one, which then backs off.
 */
@Injectable()
export class TelegramPoller implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelegramPoller.name);
  private readonly abort = new AbortController();
  private running?: Promise<void>;
  private offset = 0;
  private tokenHash = '';

  constructor(
    private readonly plugins: PluginService,
    private readonly service: TelegramService,
    private readonly api: TelegramApi,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' || isDemoMode()) return;
    this.running = this.loop();
  }

  async onModuleDestroy(): Promise<void> {
    this.abort.abort();
    await this.running;
  }

  private async loop(): Promise<void> {
    let backoff = 0;
    while (!this.abort.signal.aborted) {
      let wait: number;
      try {
        wait = await this.cycle();
        backoff = 0;
      } catch (err) {
        if (this.abort.signal.aborted) break;
        backoff = Math.min(Math.max(MIN_BACKOFF_MS, backoff * 2), MAX_BACKOFF_MS);
        const retryAfter = err instanceof TelegramError && err.retryAfter ? err.retryAfter * 1000 : 0;
        wait = Math.max(backoff, retryAfter);
        this.logger.warn(
          `Telegram polling failed, retrying in ${Math.round(wait / 1000)} s: ${(err as Error).message}`,
        );
      }
      if (wait > 0) await sleep(wait, undefined, { signal: this.abort.signal }).catch(() => undefined);
    }
  }

  /** One round: fetch and handle new messages. Returns how long to wait before the next round. */
  async cycle(): Promise<number> {
    const token = (await this.plugins.enabledConfig(TELEGRAM_PLUGIN_KEY))?.botToken;
    if (!token) return IDLE_MS;
    const tokenHash = sha256(token);
    if (tokenHash !== this.tokenHash) {
      this.tokenHash = tokenHash;
      this.offset = 0;
    }
    await this.service.sweep();
    const updates = await this.api.getUpdates(token, this.offset, POLL_TIMEOUT_S, this.abort.signal);
    for (const update of updates) {
      this.offset = Math.max(this.offset, update.update_id + 1);
      try {
        await this.service.handleUpdate(token, update);
      } catch (err) {
        this.logger.warn(`Telegram message ${update.update_id} could not be handled: ${(err as Error).message}`);
      }
    }
    return 0;
  }
}
