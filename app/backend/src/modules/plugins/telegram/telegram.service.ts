import { randomBytes } from 'crypto';
import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { sha256 } from '../../../common/tokens';
import { Translator } from '../../../i18n/translator.service';
import { MailService } from '../../mail/mail.service';
import { PluginService } from '../../plugin/plugin.service';
import { ChannelError, type AccountStatus, type ChannelMessage, type FieldValues } from '../../plugin/plugin.types';
import { UserService } from '../../user/user.service';
import { TelegramApi, TelegramError, scrubToken, type TelegramMessage, type TelegramUpdate } from './telegram-api';
import { TelegramLink } from './telegram-link.entity';
import { TelegramLinkCode } from './telegram-link-code.entity';

export const TELEGRAM_PLUGIN_KEY = 'telegram';
export const LINK_CODE_TTL_MS = 15 * 60 * 1000;
/** Telegram allows 4096 characters per message; leave room for the link. */
const MAX_TEXT = 3500;

/** Text of a notification as sent to Telegram: plain text, one link to the app. */
export function telegramText(m: ChannelMessage): string {
  const text = m.text.length > MAX_TEXT ? m.text.slice(0, MAX_TEXT - 1) + '…' : m.text;
  return m.link ? `${text}\n\n${m.linkLabel}: ${m.link}` : text;
}

/** `/start abc` or `/start@MyBot abc` -> { command: 'start', arg: 'abc' }. */
export function parseCommand(text: string): { command: string; arg: string | null } | null {
  const m = /^\/([a-z]+)(?:@\w+)?(?:\s+(\S+))?/i.exec(text.trim());
  return m ? { command: m[1].toLowerCase(), arg: m[2] ?? null } : null;
}

/**
 * Telegram: linking a user's private chat through a one-time code, the bot's answers, and delivery.
 * The chat id comes only from a `/start <code>` the bot received, never from the user's input.
 */
@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private bot: { tokenHash: string; username: string } | null = null;

  constructor(
    @InjectRepository(TelegramLink) private readonly links: Repository<TelegramLink>,
    @InjectRepository(TelegramLinkCode) private readonly codes: Repository<TelegramLinkCode>,
    private readonly plugins: PluginService,
    private readonly api: TelegramApi,
    private readonly translator: Translator,
    private readonly users: UserService,
    private readonly mail: MailService,
  ) {}

  /** The bot's @username (from `getMe`, remembered for the current token). */
  async botUsername(token: string): Promise<string> {
    const tokenHash = sha256(token);
    if (this.bot?.tokenHash === tokenHash) return this.bot.username;
    let username: string | undefined;
    try {
      username = (await this.api.getMe(token)).username;
    } catch (err) {
      this.logger.warn(`Telegram getMe failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Telegram could not be reached. Try again later.');
    }
    if (!username) throw new ServiceUnavailableException('Telegram could not be reached. Try again later.');
    this.bot = { tokenHash, username };
    return username;
  }

  /** A fresh one-time link for the user; any older code of theirs stops working. */
  async createLinkCode(userId: number): Promise<{ url: string; expiresAt: Date }> {
    const config = await this.plugins.enabledConfig(TELEGRAM_PLUGIN_KEY);
    if (!config?.botToken) throw new NotFoundException('This plugin is not available');
    const bot = await this.botUsername(config.botToken);
    await this.sweep();
    await this.codes.delete({ userId });
    const code = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);
    await this.codes.save(this.codes.create({ userId, codeHash: sha256(code), expiresAt }));
    return { url: `https://t.me/${bot}?start=${code}`, expiresAt };
  }

  /** Delete expired link codes. */
  async sweep(): Promise<void> {
    await this.codes.delete({ expiresAt: LessThan(new Date()) });
  }

  async status(userId: number): Promise<AccountStatus> {
    const link = await this.links.findOneBy({ userId });
    return link ? { connected: true, label: link.label ?? null } : { connected: false, label: null };
  }

  /** The user disconnected in the app: forget their chat and any pending code. */
  async disconnect(userId: number): Promise<void> {
    await this.links.delete({ userId });
    await this.cancelPending(userId);
  }

  /** A connect link that was not used yet stops working. */
  async cancelPending(userId: number): Promise<void> {
    await this.codes.delete({ userId });
  }

  /** Deliver one notification to the user's linked chat (the plugin's `channel.send`). */
  async send(message: ChannelMessage, admin: FieldValues): Promise<void> {
    const token = admin.botToken ?? '';
    const link = await this.links.findOneBy({ userId: message.userId });
    if (!link) throw new ChannelError('Telegram is not connected', false);
    try {
      await this.api.sendMessage(token, link.chatId, telegramText(message));
    } catch (err) {
      if (!(err instanceof TelegramError)) throw new ChannelError(scrubToken((err as Error).message, token), false);
      if (err.status === 403 || (err.status === 400 && /chat not found/i.test(err.message))) {
        const reason = 'The bot was blocked or the chat no longer exists. Connect Telegram again.';
        await this.links.delete({ id: link.id });
        await this.plugins.accountLost(message.userId, TELEGRAM_PLUGIN_KEY, reason);
        throw new ChannelError(reason, false);
      }
      throw new ChannelError(
        err.message,
        err.status === 0 || err.status === 429 || err.status >= 500,
        (err.retryAfter ?? 0) * 1000,
      );
    }
  }

  /** One message the bot received (from the poller). */
  async handleUpdate(token: string, update: TelegramUpdate): Promise<void> {
    const m = update.message;
    if (!m?.text || !m.from || m.from.is_bot) return;
    const cmd = parseCommand(m.text);
    if (m.chat.type !== 'private') {
      // In groups the bot only answers an attempt to connect, so it does not chatter.
      if (cmd?.command === 'start') await this.reply(token, m, null, 'telegram.not_private');
      return;
    }
    if (cmd?.command === 'start' && cmd.arg) return this.link(token, m, cmd.arg);
    if (cmd?.command === 'stop') return this.stop(token, m);
    await this.reply(token, m, await this.chatLanguage(String(m.chat.id)), 'telegram.help');
  }

  private async link(token: string, m: TelegramMessage, code: string): Promise<void> {
    const row = await this.codes.findOneBy({ codeHash: sha256(code) });
    // Single use: only the request that deletes the row may link.
    const used = row ? await this.codes.delete({ id: row.id }) : null;
    if (!row || row.expiresAt.getTime() <= Date.now() || !used?.affected) {
      await this.reply(token, m, await this.chatLanguage(String(m.chat.id)), 'telegram.invalid_code');
      return;
    }
    const chatId = String(m.chat.id);
    const label = (m.chat.username ? `@${m.chat.username}` : (m.chat.first_name ?? m.from?.first_name ?? '')).slice(
      0,
      64,
    );
    const existing = await this.links.findOneBy({ userId: row.userId });
    if (existing) await this.links.update(existing.id, { chatId, label: label || null });
    else await this.links.save(this.links.create({ userId: row.userId, chatId, label: label || null }));
    await this.plugins.accountLinked(row.userId, TELEGRAM_PLUGIN_KEY);
    const language = (await this.users.languagesOf([row.userId])).get(row.userId) ?? null;
    const user = (await this.users.summaries([row.userId])).get(row.userId);
    await this.reply(token, m, language, 'telegram.linked', { name: user?.name || user?.username || '' });
  }

  /** `/stop`: unlink every account that sends to this chat. */
  private async stop(token: string, m: TelegramMessage): Promise<void> {
    const chatId = String(m.chat.id);
    const linked = await this.links.findBy({ chatId });
    const language = await this.chatLanguage(chatId);
    for (const link of linked) {
      await this.links.delete({ id: link.id });
      await this.plugins.accountLost(link.userId, TELEGRAM_PLUGIN_KEY, 'Disconnected from Telegram (/stop).');
    }
    await this.reply(token, m, language, linked.length ? 'telegram.stopped' : 'telegram.not_connected');
  }

  /** The saved language of a user linked to this chat, if any. */
  private async chatLanguage(chatId: string): Promise<string | null> {
    const link = await this.links.findOneBy({ chatId });
    if (!link) return null;
    return (await this.users.languagesOf([link.userId])).get(link.userId) ?? null;
  }

  /** Answer in `language`, or else in the language Telegram reports for the sender. */
  private async reply(
    token: string,
    m: TelegramMessage,
    language: string | null,
    key: string,
    args: Record<string, string> = {},
  ): Promise<void> {
    const lang = language ?? (m.from?.language_code?.toLowerCase().startsWith('cs') ? 'cs' : 'en');
    const app = await this.mail.appName().catch(() => 'NOAgenda');
    try {
      await this.api.sendMessage(token, String(m.chat.id), this.translator.t(lang, key, { app, ...args }));
    } catch (err) {
      this.logger.warn(`Telegram reply failed: ${(err as Error).message}`);
    }
  }
}
