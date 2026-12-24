import { Injectable } from '@nestjs/common';
import { ApiTokenService } from '../api-token/api-token.service';
import { CalendarFeedService } from '../calendar-feed/calendar-feed.service';
import { MailService } from '../mail/mail.service';
import { PluginService } from '../plugin/plugin.service';
import { ShareLinkService } from '../share-link/share-link.service';
import type { User } from '../user/user.entity';
import { WebhookService } from '../webhook/webhook.service';
import { Translator } from '../../i18n/translator.service';
import { mailGreeting } from '../../i18n/mail-greeting';

/**
 * What gives access to an account, or sends its data out, without a session: API tokens, calendar links, webhooks,
 * notification channels and public share links. Whoever had taken over the account may have set some up, so a password
 * reset stops them all until the owner switches each one on again; public links are deleted.
 */
@Injectable()
export class AccessStopService {
  constructor(
    private readonly apiTokens: ApiTokenService,
    private readonly feeds: CalendarFeedService,
    private readonly webhooks: WebhookService,
    private readonly plugins: PluginService,
    private readonly shareLinks: ShareLinkService,
    private readonly mail: MailService,
    private readonly translator: Translator,
  ) {}

  /** Call it once the user's sessions have ended, so that none of them can set up or switch on anything any more. */
  async stopAll(user: Pick<User, 'id' | 'email' | 'username' | 'language'>): Promise<void> {
    const [tokens, feeds, webhooks, channels, links] = await Promise.all([
      this.apiTokens.suspendAll(user.id),
      this.feeds.suspendAll(user.id),
      this.webhooks.suspendAll(user.id),
      this.plugins.suspendAll(user.id),
      this.shareLinks.revokeAllOf(user.id),
    ]);
    const stopped = [
      ...(tokens ? [{ key: 'email.stopped.tokens', path: '/user/settings/api-tokens' }] : []),
      ...(feeds ? [{ key: 'email.stopped.calendar', path: '/user/settings/calendar' }] : []),
      ...(webhooks ? [{ key: 'email.stopped.webhooks', path: '/user/settings/webhooks' }] : []),
      ...(channels ? [{ key: 'email.stopped.channels', path: '/user/settings/channels' }] : []),
      ...(links ? [{ key: 'email.stopped.links', path: '/user/settings/share-links' }] : []),
    ];
    if (stopped.length) void this.tell(user, stopped);
  }

  private async tell(
    user: Pick<User, 'email' | 'username' | 'language'>,
    stopped: { key: string; path: string }[],
  ): Promise<void> {
    const app = await this.mail.appName().catch(() => 'NOAgenda');
    const args = {
      app,
      greeting: mailGreeting(this.translator, { ...user, isEmailConfirmed: true }), // the reset confirmed it
      list: stopped
        .map((s) => `- ${this.translator.t(user.language, s.key)}\n  ${this.mail.link(s.path, {})}`)
        .join('\n'),
    };
    await this.mail.send({
      to: user.email,
      subject: this.translator.t(user.language, 'email.stopped.subject', args),
      text: this.translator.t(user.language, 'email.stopped.body', args),
    });
  }
}
