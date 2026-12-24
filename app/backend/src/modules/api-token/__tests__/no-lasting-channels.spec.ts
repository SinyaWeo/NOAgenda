import { NoApiTokenGuard } from '../../auth/no-api-token.guard';
import { IdeaController } from '../../idea/idea.controller';
import { UserPluginController } from '../../plugin/plugin.controller';
import { TelegramController } from '../../plugins/telegram/telegram.controller';
import { ProjectTeamController } from '../../project-team/project-team.controller';
import { ProjectUserController } from '../../project-user/project-user.controller';
import { WebhookController } from '../../webhook/webhook.controller';

const guardsOf = (handler: object): unknown[] => (Reflect.getMetadata('__guards__', handler) as unknown[]) ?? [];

/** What a token opens here would keep working after the token is revoked, so only a person may open it. */
describe('API tokens cannot open channels that outlive them', () => {
  it.each<[string, object]>([
    ['a webhook', WebhookController.prototype.create],
    ['a changed webhook (new address or events)', WebhookController.prototype.update],
    ['sharing a project with a person', ProjectUserController.prototype.add],
    ["raising a person's access", ProjectUserController.prototype.update],
    ['sharing a project with a team', ProjectTeamController.prototype.add],
    ["raising a team's access", ProjectTeamController.prototype.update],
    ['sharing an idea with teams', IdeaController.prototype.setTeams],
    ['a notification channel (user plugin settings)', UserPluginController.prototype.update],
    ['a Telegram chat link', TelegramController.prototype.link],
  ])('%s', (_what, handler) => {
    expect(guardsOf(handler)).toContain(NoApiTokenGuard);
  });

  it('but can still take access away', () => {
    expect(guardsOf(ProjectUserController.prototype.remove)).not.toContain(NoApiTokenGuard);
    expect(guardsOf(ProjectTeamController.prototype.remove)).not.toContain(NoApiTokenGuard);
  });
});
