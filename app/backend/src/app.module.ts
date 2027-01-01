import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { RequestContextMiddleware } from './common/request-context';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { StepUpGuard } from './common/guards/step-up.guard';
import { PublicUsersInterceptor } from './common/interceptors/public-users.interceptor';
import { MfaEnrollmentGuard } from './common/guards/mfa-enrollment.guard';
import { MfaModule } from './modules/mfa/mfa.module';
import { SingleUserModeGuard } from './common/guards/single-user-mode.guard';
import { join } from 'path';
import { APP_FILTER } from '@nestjs/core';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { AppController } from './app.controller';
import { UserModule } from './modules/user/user.module';
import { AuthModule } from './modules/auth/auth.module';
import { ProjectModule } from './modules/project/project.module';
import { TaskModule } from './modules/task/task.module';
import { TeamModule } from './modules/team/team.module';
import { TeamMemberModule } from './modules/team-member/team-member.module';
import { LabelModule } from './modules/label/label.module';
import { CommentModule } from './modules/comment/comment.module';
import { NotificationModule } from './modules/notification/notification.module';
import { AttachmentModule } from './modules/attachment/attachment.module';
import { WebhookModule } from './modules/webhook/webhook.module';
import { PluginModule } from './modules/plugin/plugin.module';
import { ChatWebhookPluginModule } from './modules/plugins/chat-webhook/chat-webhook.module';
import { SsoPluginModule } from './modules/plugins/sso/sso.module';
import { TelegramPluginModule } from './modules/plugins/telegram/telegram.module';
import { TaskAssigneeModule } from './modules/task-assignee/task-assignee.module';
import { TaskLabelModule } from './modules/task-label/task-label.module';
import { TaskRelationModule } from './modules/task-relation/task-relation.module';
import { ProjectUserModule } from './modules/project-user/project-user.module';
import { ProjectTeamModule } from './modules/project-team/project-team.module';
import { TaskReminderModule } from './modules/task-reminder/task-reminder.module';
import { TaskCompletionModule } from './modules/task-completion/task-completion.module';
import { ChecklistItemModule } from './modules/checklist-item/checklist-item.module';
import { SavedFilterModule } from './modules/saved-filter/saved-filter.module';
import { TemplateModule } from './modules/template/template.module';
import { CalendarFeedModule } from './modules/calendar-feed/calendar-feed.module';
import { ShareLinkModule } from './modules/share-link/share-link.module';
import { ImportModule } from './modules/import/import.module';
import { ReactionModule } from './modules/reaction/reaction.module';
import { ActivityModule } from './modules/activity/activity.module';
import { NodeRevisionModule } from './modules/node-revision/node-revision.module';
import { ApiTokenModule } from './modules/api-token/api-token.module';
import { TokenChangeLimitGuard, TokenChangeTurnInterceptor } from './modules/api-token/token-change-limit.guard';
import { TokenUndoModule } from './modules/token-undo/token-undo.module';
import { AgentApprovalModule } from './modules/agent-approval/agent-approval.module';
import { AgentApprovalGuard } from './modules/agent-approval/agent-approval.guard';
import { SessionModule } from './modules/session/session.module';
import { KanbanBucketModule } from './modules/kanban-bucket/kanban-bucket.module';
import { AppI18nModule } from './i18n/i18n.module';
import { SearchModule } from './modules/search/search.module';
import { NodeModule } from './modules/node/node.module';
import { DocumentModule } from './modules/document/document.module';
import { IdeaModule } from './modules/idea/idea.module';
import { QuoteModule } from './modules/quotes/quote.module';
import { AdminModule } from './modules/admin/admin.module';
import { EventsModule } from './common/domain-events';
import { AppSettingsModule } from './modules/app-settings/app-settings.module';
import { SingleUserModule } from './modules/single-user/single-user.module';
import { McpModule } from './modules/mcp/mcp.module';
import { MailModule } from './modules/mail/mail.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }]),
    AppI18nModule,
    MailModule,
    TypeOrmModule.forRoot({
      type: 'mariadb',
      host: process.env.DB_HOST,
      port: process.env.DB_PORT ? parseInt(process.env.DB_PORT, 10) : 3306,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
      autoLoadEntities: true,
      // Versioned schema changes. In production pending migrations run on startup
      // (override with DB_MIGRATIONS_RUN=false to run them manually instead).
      migrations: [join(__dirname, 'migrations', '*.{js,ts}')],
      migrationsTransactionMode: 'each',
      migrationsRun:
        process.env.DB_MIGRATIONS_RUN !== undefined
          ? process.env.DB_MIGRATIONS_RUN === 'true'
          : process.env.NODE_ENV === 'production',
      // Auto schema sync is for local development only. In production it is off
      // unless explicitly enabled (e.g. DB_SYNCHRONIZE=true for the very first boot).
      synchronize:
        process.env.DB_SYNCHRONIZE !== undefined
          ? process.env.DB_SYNCHRONIZE === 'true'
          : process.env.NODE_ENV !== 'production',
    }),
    UserModule,
    AuthModule,
    MfaModule,
    ProjectModule,
    TaskModule,
    TeamModule,
    TeamMemberModule,
    LabelModule,
    CommentModule,
    NotificationModule,
    AttachmentModule,
    WebhookModule,
    PluginModule,
    // Built-in plugins (each registers itself with the PluginRegistry; off until an admin switches it on).
    ChatWebhookPluginModule,
    SsoPluginModule,
    TelegramPluginModule,
    TaskAssigneeModule,
    TaskLabelModule,
    TaskRelationModule,
    ProjectUserModule,
    ProjectTeamModule,
    TaskReminderModule,
    TaskCompletionModule,
    ChecklistItemModule,
    SavedFilterModule,
    TemplateModule,
    CalendarFeedModule,
    ShareLinkModule,
    ImportModule,
    ReactionModule,
    ActivityModule,
    NodeRevisionModule,
    DocumentModule,
    ApiTokenModule,
    TokenUndoModule,
    AgentApprovalModule,
    SessionModule,
    KanbanBucketModule,
    SearchModule,
    NodeModule,
    IdeaModule,
    QuoteModule,
    AdminModule,
    EventsModule,
    AppSettingsModule,
    SingleUserModule,
    McpModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: PublicUsersInterceptor },
    // An API token's changes are carried out one after another, so its change limit counts every one.
    { provide: APP_INTERCEPTOR, useClass: TokenChangeTurnInterceptor },
    // Default-deny: every route needs a session or API token unless it is marked @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Who must use 2FA and has not set it up can only set it up (@AllowWithoutMfa routes).
    { provide: APP_GUARD, useClass: MfaEnrollmentGuard },
    // Admin changes need a recent password re-entry (runs after JwtAuthGuard, so the user is known).
    { provide: APP_GUARD, useClass: StepUpGuard },
    // Teams, sharing and user pickers are off in single-user mode (@MultiUserOnly).
    { provide: APP_GUARD, useClass: SingleUserModeGuard },
    // An API token that may change something must be under its change limit (pauses it when reached).
    { provide: APP_GUARD, useClass: TokenChangeLimitGuard },
    // A risky change of an API token waits for its owner's approval (kept as a proposal, answered 202).
    { provide: APP_GUARD, useClass: AgentApprovalGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('{*path}');
  }
}
