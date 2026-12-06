import { BadRequestException } from '@nestjs/common';
import { asMock } from '../../../../common/__tests__/test-utils';
import { TelegramApi, TelegramError, scrubToken } from '../telegram-api';
import { telegramPlugin } from '../telegram.plugin';
import type { TelegramService } from '../telegram.service';

const TOKEN = '123456:ABCdefGHIjklMNOpqrSTUvwxYZ0123456789';

describe('telegram plugin definition', () => {
  const service = asMock<TelegramService>({});

  it('checks the bot token with Telegram before it is saved', async () => {
    const getMe = jest.fn(async () => ({ id: 1, first_name: 'Bot', username: 'acme_bot' }));
    const def = telegramPlugin(service, asMock<TelegramApi>({ getMe }));
    await expect(def.validateAdmin?.({ botToken: 'nonsense' })).rejects.toBeInstanceOf(BadRequestException);
    expect(getMe).not.toHaveBeenCalled();
    await expect(def.validateAdmin?.({ botToken: TOKEN })).resolves.toBeUndefined();
    getMe.mockRejectedValueOnce(new TelegramError('Unauthorized', 401));
    await expect(def.validateAdmin?.({ botToken: TOKEN })).rejects.toThrow(/did not accept/);
  });

  it('keeps the token secret and links accounts instead of asking for a chat id', () => {
    const def = telegramPlugin(service, asMock<TelegramApi>({}));
    expect(def.adminFields).toEqual([expect.objectContaining({ key: 'botToken', kind: 'secret', required: true })]);
    expect(def.userFields).toEqual([]);
    expect(def.account).toBeDefined();
    expect(def.channel).toBeDefined();
  });
});

describe('TelegramApi', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  const answer = (body: unknown, status = 200) =>
    jest.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('posts plain text (no parse mode) to the fixed Telegram host', async () => {
    const f = answer({ ok: true, result: { message_id: 1 } });
    global.fetch = f;
    await new TelegramApi().sendMessage(TOKEN, '500', '*hi*');
    const [url, init] = (f as unknown as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toEqual({ chat_id: '500', text: '*hi*', link_preview_options: { is_disabled: true } });
    expect(body).not.toHaveProperty('parse_mode');
    expect(init.redirect).toBe('error');
  });

  it('maps errors with status and retry_after, without the token', async () => {
    global.fetch = answer(
      { ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } },
      429,
    );
    await expect(new TelegramApi().sendMessage(TOKEN, '1', 'x')).rejects.toMatchObject({ status: 429, retryAfter: 7 });
    global.fetch = jest.fn(async () => {
      throw new Error(`connect failed for /bot${TOKEN}/sendMessage`);
    }) as unknown as typeof fetch;
    const err = (await new TelegramApi().sendMessage(TOKEN, '1', 'x').catch((e: unknown) => e)) as TelegramError;
    expect(err.status).toBe(0);
    expect(err.message).not.toContain(TOKEN);
    expect(scrubToken(`a${TOKEN}b`, TOKEN)).toBe('a***b');
  });
});
