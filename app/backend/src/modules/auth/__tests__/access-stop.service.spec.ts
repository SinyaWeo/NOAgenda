import { realTranslator } from '../../../i18n/__tests__/fake-i18n';
import { asMock } from '../../../common/__tests__/test-utils';
import type { ApiTokenService } from '../../api-token/api-token.service';
import type { CalendarFeedService } from '../../calendar-feed/calendar-feed.service';
import type { MailService } from '../../mail/mail.service';
import type { PluginService } from '../../plugin/plugin.service';
import type { ShareLinkService } from '../../share-link/share-link.service';
import type { WebhookService } from '../../webhook/webhook.service';
import { AccessStopService } from '../access-stop.service';

const ANN = { id: 7, username: 'ann', email: 'ann@example.com', language: 'en' };

function build(counts: { tokens?: number; feeds?: number; webhooks?: number; channels?: number; links?: number } = {}) {
  const stopper = (n = 0) => ({ suspendAll: jest.fn(async (_userId: number) => n) });
  const parts = [stopper(counts.tokens), stopper(counts.feeds), stopper(counts.webhooks), stopper(counts.channels)];
  const shareLinks = { revokeAllOf: jest.fn(async (_userId: number) => counts.links ?? 0) };
  const mail = {
    send: jest.fn(async (_mail: { to: string; subject: string; text: string }) => true),
    appName: jest.fn(async () => 'Acme'),
    link: jest.fn((p: string) => `https://app${p}`),
  };
  const svc = new AccessStopService(
    asMock<ApiTokenService>(parts[0]),
    asMock<CalendarFeedService>(parts[1]),
    asMock<WebhookService>(parts[2]),
    asMock<PluginService>(parts[3]),
    asMock<ShareLinkService>(shareLinks),
    asMock<MailService>(mail),
    realTranslator(),
  );
  return { svc, parts, shareLinks, mail };
}

const settle = () => new Promise((r) => setImmediate(r));

describe('AccessStopService', () => {
  it('stops every kind for that user, and sends no email when there was nothing', async () => {
    const { svc, parts, shareLinks, mail } = build();
    await svc.stopAll(ANN);
    await settle();
    for (const p of parts) expect(p.suspendAll).toHaveBeenCalledWith(7);
    expect(shareLinks.revokeAllOf).toHaveBeenCalledWith(7);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('sends one email that lists only what was stopped, each with its settings page', async () => {
    const { svc, mail } = build({ feeds: 2, channels: 1 });
    await svc.stopAll(ANN);
    await settle();
    expect(mail.send).toHaveBeenCalledTimes(1);
    const { to, subject, text } = mail.send.mock.calls[0][0];
    expect(to).toBe('ann@example.com');
    expect(subject).toBe('API tokens and links of your Acme account were stopped');
    expect(text).toContain('- Calendar subscriptions\n  https://app/user/settings/calendar');
    expect(text).toContain('https://app/user/settings/channels');
    expect(text).not.toContain('/user/settings/api-tokens');
    expect(text).not.toContain('/user/settings/webhooks');
    expect(text).not.toContain('/user/settings/share-links');
  });

  it('says that public links were deleted', async () => {
    const { svc, mail } = build({ links: 3 });
    await svc.stopAll(ANN);
    await settle();
    expect(mail.send.mock.calls[0][0].text).toMatch(
      /- Public links .*deleted.*\n {2}https:\/\/app\/user\/settings\/share-links/,
    );
  });

  it('writes in the language of the user', async () => {
    const { svc, mail } = build({ tokens: 1, webhooks: 1 });
    await svc.stopAll({ ...ANN, language: 'cs' });
    await settle();
    expect(mail.send.mock.calls[0][0].subject).toBe('API tokeny a odkazy vašeho účtu Acme byly zastaveny');
    expect(mail.send.mock.calls[0][0].text).toContain('https://app/user/settings/webhooks');
  });
});
