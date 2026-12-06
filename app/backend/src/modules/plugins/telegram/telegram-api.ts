import { Injectable } from '@nestjs/common';

/** The only host the plugin talks to: fixed, so no user-given address is ever fetched. */
export const TELEGRAM_API = 'https://api.telegram.org';
const CALL_TIMEOUT_MS = 10000;

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  username?: string;
  language_code?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  first_name?: string;
  username?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

/** A failed Bot API call. `status` 0 = no answer (network, timeout). The bot token is never in the message. */
export class TelegramError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Seconds Telegram asks us to wait (429). */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'TelegramError';
  }
}

interface ApiAnswer<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

/** Remove the bot token from any text that could end up in a log or in a user's delivery status. */
export const scrubToken = (text: string, token: string) => (token ? text.split(token).join('***') : text);

/** The Telegram Bot API calls the plugin needs. Replaced by a fake in tests. */
@Injectable()
export class TelegramApi {
  private async call<T>(token: string, method: string, body: object, signal: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      });
    } catch (err) {
      const e = err as Error;
      const timedOut = e.name === 'TimeoutError';
      throw new TelegramError(timedOut ? 'Timed out' : scrubToken(e.message, token), 0);
    }
    let data: ApiAnswer<T>;
    try {
      data = (await res.json()) as ApiAnswer<T>;
    } catch {
      throw new TelegramError(`HTTP ${res.status}`, res.status);
    }
    if (!data.ok) {
      throw new TelegramError(
        scrubToken(data.description ?? `HTTP ${res.status}`, token),
        data.error_code ?? res.status,
        data.parameters?.retry_after,
      );
    }
    return data.result as T;
  }

  getMe(token: string): Promise<TelegramUser> {
    return this.call(token, 'getMe', {}, AbortSignal.timeout(CALL_TIMEOUT_MS));
  }

  /** Long poll: waits up to `timeoutSec` for new messages. */
  getUpdates(token: string, offset: number, timeoutSec: number, signal: AbortSignal): Promise<TelegramUpdate[]> {
    return this.call(
      token,
      'getUpdates',
      { offset, timeout: timeoutSec, allowed_updates: ['message'] },
      AbortSignal.any([signal, AbortSignal.timeout((timeoutSec + 10) * 1000)]),
    );
  }

  /** Plain text: no parse mode, so nothing in the text can format the message. */
  async sendMessage(token: string, chatId: string, text: string): Promise<void> {
    await this.call(
      token,
      'sendMessage',
      { chat_id: chatId, text, link_preview_options: { is_disabled: true } },
      AbortSignal.timeout(CALL_TIMEOUT_MS),
    );
  }
}
