import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { asMock } from '../../../../common/__tests__/test-utils';
import { sha256 } from '../../../../common/tokens';
import { fakeRepo } from '../../../plugin/__tests__/fake-repo';
import { ChannelError, type ChannelMessage } from '../../../plugin/plugin.types';
import type { PluginService } from '../../../plugin/plugin.service';
import type { UserService } from '../../../user/user.service';
import type { MailService } from '../../../mail/mail.service';
import type { Translator } from '../../../../i18n/translator.service';
import { TelegramError, type TelegramApi, type TelegramUpdate } from '../telegram-api';
import { LINK_CODE_TTL_MS, TelegramService, parseCommand, telegramText } from '../telegram.service';

const TOKEN = '123456:ABCdefGHIjklMNOpqrSTUvwxYZ0123456789';

function build(opts: { enabled?: boolean } = {}) {
  const links = fakeRepo<{ id: number; userId: number; chatId: string; label?: string | null }>();
  const codes = fakeRepo<{ id: number; userId: number; codeHash: string; expiresAt: Date }>();
  const plugins = {
    enabledConfig: jest.fn(async () => (opts.enabled === false ? null : { botToken: TOKEN })),
    accountLinked: jest.fn(async () => undefined),
    accountLost: jest.fn(async () => undefined),
  };
  const api = {
    getMe: jest.fn(async () => ({ id: 1, first_name: 'Bot', username: 'acme_bot' })),
    sendMessage: jest.fn(async (_token: string, _chat: string, _text: string) => undefined),
  };
  const users = {
    languagesOf: jest.fn(async (ids: number[]) => new Map(ids.map((id) => [id, id === 7 ? 'cs' : null]))),
    summaries: jest.fn(
      async (ids: number[]) => new Map(ids.map((id) => [id, { id, username: `u${id}`, name: 'Ann' }])),
    ),
  };
  const translator = { t: jest.fn((lang: string, key: string) => `${lang}:${key}`) };
  const mail = { appName: jest.fn(async () => 'Acme') };
  const svc = new TelegramService(
    asMock(links),
    asMock(codes),
    asMock<PluginService>(plugins),
    asMock<TelegramApi>(api),
    asMock<Translator>(translator),
    asMock<UserService>(users),
    asMock<MailService>(mail),
  );
  return { svc, links, codes, plugins, api };
}

const codeOf = (url: string) => new URL(url).searchParams.get('start') as string;

const msg = (
  text: string,
  over: { type?: 'private' | 'group'; chatId?: number; lang?: string } = {},
): TelegramUpdate => ({
  update_id: 1,
  message: {
    message_id: 1,
    from: { id: 500, first_name: 'Ann', language_code: over.lang ?? 'en' },
    chat: { id: over.chatId ?? 500, type: over.type ?? 'private', username: 'ann' },
    text,
  },
});

const lastReply = (api: ReturnType<typeof build>['api']) => api.sendMessage.mock.calls.at(-1)?.[2];

describe('telegram helpers', () => {
  it('parses commands, with or without the bot name', () => {
    expect(parseCommand('/start abc')).toEqual({ command: 'start', arg: 'abc' });
    expect(parseCommand('/START@acme_bot abc')).toEqual({ command: 'start', arg: 'abc' });
    expect(parseCommand('/stop')).toEqual({ command: 'stop', arg: null });
    expect(parseCommand('hello')).toBeNull();
  });

  it('formats a notification as plain text with one link', () => {
    const m: ChannelMessage = {
      userId: 7,
      type: 'task_reminder',
      text: 'Reminder: "*bold* <b>x</b>"',
      link: 'https://app/tasks/1',
      linkLabel: 'Open in Acme',
    };
    expect(telegramText(m)).toBe('Reminder: "*bold* <b>x</b>"\n\nOpen in Acme: https://app/tasks/1');
    expect(telegramText({ ...m, link: null })).toBe(m.text);
    expect(telegramText({ ...m, text: 'x'.repeat(5000) }).length).toBeLessThan(4096);
  });
});

describe('TelegramService linking', () => {
  it('gives a one-time t.me link and stores only the hash of the code', async () => {
    const b = build();
    const { url, expiresAt } = await b.svc.createLinkCode(7);
    expect(url).toMatch(/^https:\/\/t\.me\/acme_bot\?start=[A-Za-z0-9_-]{32}$/);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now() + LINK_CODE_TTL_MS - 5000);
    expect(b.codes.rows).toHaveLength(1);
    expect(b.codes.rows[0].codeHash).toBe(sha256(codeOf(url)));
    expect(JSON.stringify(b.codes.rows)).not.toContain(codeOf(url));
    // A new link replaces the old one.
    await b.svc.createLinkCode(7);
    expect(b.codes.rows).toHaveLength(1);
    expect(b.api.getMe).toHaveBeenCalledTimes(1); // bot name remembered
  });

  it('refuses while the plugin is off, and says so when Telegram is unreachable', async () => {
    await expect(build({ enabled: false }).svc.createLinkCode(7)).rejects.toBeInstanceOf(NotFoundException);
    const b = build();
    b.api.getMe.mockRejectedValueOnce(new TelegramError('Timed out', 0));
    await expect(b.svc.createLinkCode(7)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('links the private chat on /start <code>, once, and answers in the user’s language', async () => {
    const b = build();
    const code = codeOf((await b.svc.createLinkCode(7)).url);
    await b.svc.handleUpdate(TOKEN, msg(`/start ${code}`));
    expect(b.links.rows).toEqual([expect.objectContaining({ userId: 7, chatId: '500', label: '@ann' })]);
    expect(b.plugins.accountLinked).toHaveBeenCalledWith(7, 'telegram');
    expect(lastReply(b.api)).toBe('cs:telegram.linked');
    expect(await b.svc.status(7)).toEqual({ connected: true, label: '@ann' });
    expect(b.codes.rows).toHaveLength(0);

    // The same code again (e.g. from another chat): refused.
    await b.svc.handleUpdate(TOKEN, msg(`/start ${code}`, { chatId: 666 }));
    expect(b.links.rows.map((l) => l.chatId)).toEqual(['500']);
    expect(b.plugins.accountLinked).toHaveBeenCalledTimes(1);
  });

  it('refuses an expired or unknown code, in the language Telegram reports', async () => {
    const b = build();
    const code = codeOf((await b.svc.createLinkCode(7)).url);
    b.codes.rows[0].expiresAt = new Date(Date.now() - 1000);
    await b.svc.handleUpdate(TOKEN, msg(`/start ${code}`, { lang: 'cs-CZ' }));
    expect(b.links.rows).toHaveLength(0);
    expect(lastReply(b.api)).toBe('cs:telegram.invalid_code');
    await b.svc.handleUpdate(TOKEN, msg('/start nonsense', { lang: 'de' }));
    expect(lastReply(b.api)).toBe('en:telegram.invalid_code');
    expect(b.plugins.accountLinked).not.toHaveBeenCalled();
  });

  it('never links a group chat, and keeps quiet there except for /start', async () => {
    const b = build();
    const code = codeOf((await b.svc.createLinkCode(7)).url);
    await b.svc.handleUpdate(TOKEN, msg(`/start ${code}`, { type: 'group', chatId: -100 }));
    expect(b.links.rows).toHaveLength(0);
    expect(lastReply(b.api)).toBe('en:telegram.not_private');
    expect(b.codes.rows).toHaveLength(1); // still usable in a private chat
    b.api.sendMessage.mockClear();
    await b.svc.handleUpdate(TOKEN, msg('hello', { type: 'group', chatId: -100 }));
    expect(b.api.sendMessage).not.toHaveBeenCalled();
  });

  it('/stop unlinks every account of the chat; other text gets the help', async () => {
    const b = build();
    b.links.rows.push({ id: 1, userId: 7, chatId: '500' }, { id: 2, userId: 8, chatId: '500' });
    await b.svc.handleUpdate(TOKEN, msg('/stop'));
    expect(b.links.rows).toHaveLength(0);
    expect(b.plugins.accountLost).toHaveBeenCalledTimes(2);
    expect(lastReply(b.api)).toBe('cs:telegram.stopped');
    await b.svc.handleUpdate(TOKEN, msg('/stop'));
    expect(lastReply(b.api)).toBe('en:telegram.not_connected');
    await b.svc.handleUpdate(TOKEN, msg('hi'));
    expect(lastReply(b.api)).toBe('en:telegram.help');
  });

  it('a cancelled connect link no longer links a chat; the linked one stays', async () => {
    const b = build();
    b.links.rows.push({ id: 1, userId: 7, chatId: '500' });
    const { url } = await b.svc.createLinkCode(7);
    await b.svc.cancelPending(7);
    await b.svc.handleUpdate(TOKEN, msg(`/start ${codeOf(url)}`, { chatId: 666 }));
    expect(b.links.rows).toEqual([expect.objectContaining({ userId: 7, chatId: '500' })]);
    expect(b.plugins.accountLinked).not.toHaveBeenCalled();
  });

  it('disconnect forgets the chat and pending codes', async () => {
    const b = build();
    await b.svc.createLinkCode(7);
    b.links.rows.push({ id: 1, userId: 7, chatId: '500' });
    await b.svc.disconnect(7);
    expect(b.links.rows).toHaveLength(0);
    expect(b.codes.rows).toHaveLength(0);
    expect(await b.svc.status(7)).toEqual({ connected: false, label: null });
  });
});

describe('TelegramService delivery', () => {
  const note: ChannelMessage = { userId: 7, type: 'task_reminder', text: 'Reminder', link: null, linkLabel: 'Open' };

  it('sends to the linked chat', async () => {
    const b = build();
    b.links.rows.push({ id: 1, userId: 7, chatId: '500' });
    await b.svc.send(note, { botToken: TOKEN });
    expect(b.api.sendMessage).toHaveBeenCalledWith(TOKEN, '500', 'Reminder');
  });

  it('fails cleanly without a link', async () => {
    const b = build();
    await expect(b.svc.send(note, { botToken: TOKEN })).rejects.toMatchObject({ retry: false });
    expect(b.api.sendMessage).not.toHaveBeenCalled();
  });

  it('retries on 429, 5xx and network trouble', async () => {
    const b = build();
    b.links.rows.push({ id: 1, userId: 7, chatId: '500' });
    for (const status of [429, 502, 0]) {
      b.api.sendMessage.mockRejectedValueOnce(new TelegramError('busy', status, 3));
      await expect(b.svc.send(note, { botToken: TOKEN })).rejects.toMatchObject({ retry: true });
    }
    b.api.sendMessage.mockRejectedValueOnce(new TelegramError('Bad Request: message is too long', 400));
    await expect(b.svc.send(note, { botToken: TOKEN })).rejects.toMatchObject({ retry: false });
  });

  it('treats a blocked bot as unlinked, without retrying', async () => {
    const b = build();
    b.links.rows.push({ id: 1, userId: 7, chatId: '500' });
    b.api.sendMessage.mockRejectedValueOnce(new TelegramError('Forbidden: bot was blocked by the user', 403));
    const err = (await b.svc.send(note, { botToken: TOKEN }).catch((e: unknown) => e)) as ChannelError;
    expect(err).toBeInstanceOf(ChannelError);
    expect(err.retry).toBe(false);
    expect(b.links.rows).toHaveLength(0);
    expect(b.plugins.accountLost).toHaveBeenCalledWith(7, 'telegram', expect.stringMatching(/blocked/));
  });

  it('never puts the bot token into an error', async () => {
    const b = build();
    b.links.rows.push({ id: 1, userId: 7, chatId: '500' });
    b.api.sendMessage.mockRejectedValueOnce(new Error(`fetch https://api.telegram.org/bot${TOKEN}/x failed`));
    const err = (await b.svc.send(note, { botToken: TOKEN }).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(TOKEN);
  });
});
