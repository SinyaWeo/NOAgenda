import { BadRequestException } from '@nestjs/common';
import type { PluginDefinition } from '../../plugin/plugin.types';
import type { TelegramApi } from './telegram-api';
import { TELEGRAM_PLUGIN_KEY, type TelegramService } from './telegram.service';

/** What BotFather hands out: `<bot id>:<secret>`. */
export const BOT_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

/**
 * Telegram: each user's notifications (reminders included) go to their own private chat with the instance's
 * bot. The admin pastes the bot token from @BotFather (stored encrypted); a user connects through a one-time
 * link and the bot binds the chat it gets `/start <code>` from. The plugin only talks to api.telegram.org.
 */
export function telegramPlugin(service: TelegramService, api: TelegramApi): PluginDefinition {
  return {
    key: TELEGRAM_PLUGIN_KEY,
    name: 'Telegram',
    description: 'Sends each user’s notifications and reminders to their Telegram chat with this server’s bot.',
    adminFields: [{ key: 'botToken', kind: 'secret', required: true, maxLength: 128 }],
    userFields: [],
    async validateAdmin(config) {
      if (!config.botToken) return;
      if (!BOT_TOKEN.test(config.botToken)) throw new BadRequestException('This is not a Telegram bot token');
      try {
        await api.getMe(config.botToken);
      } catch {
        throw new BadRequestException('Telegram did not accept this bot token');
      }
    },
    channel: { send: (message, _settings, admin) => service.send(message, admin) },
    account: {
      status: (userId) => service.status(userId),
      disconnect: (userId) => service.disconnect(userId),
      cancelPending: (userId) => service.cancelPending(userId),
    },
  };
}
