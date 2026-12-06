import { asMock } from '../../../../common/__tests__/test-utils';
import type { PluginService } from '../../../plugin/plugin.service';
import type { TelegramApi, TelegramUpdate } from '../telegram-api';
import type { TelegramService } from '../telegram.service';
import { IDLE_MS, TelegramPoller } from '../telegram-poller';

describe('TelegramPoller', () => {
  function build(config: { botToken: string } | null) {
    const plugins = { enabledConfig: jest.fn(async () => config) };
    const service = {
      sweep: jest.fn(async () => undefined),
      handleUpdate: jest.fn(async (_t: string, u: TelegramUpdate) => {
        if (u.update_id === 11) throw new Error('bad update');
      }),
    };
    const api = {
      getUpdates: jest.fn(async (): Promise<TelegramUpdate[]> => [
        { update_id: 10 },
        { update_id: 11 },
        { update_id: 12 },
      ]),
    };
    const poller = new TelegramPoller(
      asMock<PluginService>(plugins),
      asMock<TelegramService>(service),
      asMock<TelegramApi>(api),
    );
    return { poller, plugins, service, api };
  }

  it('does nothing while the plugin is off', async () => {
    const b = build(null);
    expect(await b.poller.cycle()).toBe(IDLE_MS);
    expect(b.api.getUpdates).not.toHaveBeenCalled();
  });

  it('handles every update (one failing does not stop the rest) and confirms them through the offset', async () => {
    const b = build({ botToken: 't' });
    expect(await b.poller.cycle()).toBe(0);
    expect(b.service.handleUpdate).toHaveBeenCalledTimes(3);
    expect(b.api.getUpdates).toHaveBeenLastCalledWith('t', 0, expect.any(Number), expect.any(AbortSignal));
    b.api.getUpdates.mockResolvedValueOnce([]);
    await b.poller.cycle();
    expect(b.api.getUpdates).toHaveBeenLastCalledWith('t', 13, expect.any(Number), expect.any(AbortSignal));
  });

  it('starts from scratch when the token changes', async () => {
    const config = { botToken: 'a' };
    const b = build(config);
    await b.poller.cycle();
    config.botToken = 'b';
    await b.poller.cycle();
    expect(b.api.getUpdates).toHaveBeenLastCalledWith('b', 0, expect.any(Number), expect.any(AbortSignal));
  });
});
