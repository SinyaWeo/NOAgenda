import { SqlRunner, sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { secretBox } from '../../common/secret-box';
import {
  anonymizeCreator,
  createdBy,
  deleteIdeasOf,
  deleteNodes,
  OwnedProject,
  ownedProjects,
  ownedRootIds,
  ownedSubtree,
  rowsByIds,
  subtreeIds,
  transferOwnedProjects,
} from '../node/node-sql';
import { ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { User } from '../user/user.entity';
import { MailService } from '../mail/mail.service';
import { Translator } from '../../i18n/translator.service';
import { mailGreeting } from '../../i18n/mail-greeting';
import { safeTimeZone } from '../../common/zoned-time';
import { existsSync, unlink } from 'fs';
import { basename, join, resolve } from 'path';

const GRACE_DAYS = Number(process.env.ACCOUNT_DELETION_GRACE_DAYS || 7);
const UPLOADS_DIR = resolve(process.cwd(), 'uploads');

/** The file behind a user's `avatarUrl`. */
export const avatarFile = (avatarUrl: string): string => join(UPLOADS_DIR, 'avatars', basename(avatarUrl));

/** Delete files, but only ones inside uploads/ (call after the database change is committed). */
export function unlinkUploads(files: string[]): void {
  for (const f of files) {
    const abs = resolve(f);
    if (abs.startsWith(UPLOADS_DIR + '/') && existsSync(abs)) unlink(abs, () => undefined);
  }
}
const CHUNK = 500;
/** How often due accounts are purged. Default hourly; lowered only for automated tests. */
const PURGE_INTERVAL_S = Number(process.env.ACCOUNT_PURGE_INTERVAL_SECONDS || 3600);

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
const marks = (n: number) => Array(n).fill('?').join(',');

export const LAST_ADMIN = 'You are the only administrator. Make someone else an administrator first.';

/** The fields of an account needed to write to its owner. */
export type AccountOwner = Pick<User, 'id' | 'email' | 'username' | 'language' | 'timezone' | 'isEmailConfirmed'>;

/** A project handed to a new owner while its owner's account was deleted. */
export interface TransferredProject {
  id: number;
  name: string | null;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Account lifecycle: scheduled deletion (grace period, then a real purge) and a
 * complete JSON export of a user's own data.
 *
 * Deleting an account removes the user, every project they own (with all tasks,
 * comments, attachments, views, webhooks inside), their personal tasks, labels, their
 * team memberships, filters, tokens, sessions, notifications and their comments and
 * uploads elsewhere. Tasks they created inside other people's projects are kept
 * (shared work) but anonymized. A project someone else owns inside one of theirs moves to the top level. Projects shared WITH them are not affected. Teams survive their
 * creator (one-person teams are fine), so the account of the last manager of any team cannot be
 * deleted: the team has to be deleted, or another manager appointed by an admin, first.
 */
@Injectable()
export class AccountService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AccountService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly ds: DataSource,
    private readonly mail: MailService,
    private readonly translator: Translator,
  ) {}

  onModuleInit() {
    const sweep = () => this.purgeDue().catch((e) => this.logger.error(`Account purge failed: ${e.message}`));
    setTimeout(sweep, Math.min(30, PURGE_INTERVAL_S) * 1000).unref(); // shortly after boot
    this.timer = setInterval(sweep, PURGE_INTERVAL_S * 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  get graceDays(): number {
    return GRACE_DAYS;
  }

  // ---------------------------------------------------------------- deletion request

  /** Names of the teams for which `userId` is the only manager (with or without other members). */
  private async teamsNeedingManager(q: SqlRunner, userId: number): Promise<string[]> {
    const rows = await q<{ name: string }>(
      `SELECT t.name FROM teams t
         JOIN team_members me ON me.teamId = t.id AND me.userId = ? AND me.role = 'manager'
        WHERE NOT EXISTS (SELECT 1 FROM team_members o WHERE o.teamId = t.id AND o.userId <> ? AND o.role = 'manager')`,
      [userId, userId],
    );
    return rows.map((r) => r.name);
  }

  private assertNoOrphanedTeams(names: string[]): void {
    if (names.length) {
      throw new ConflictException(
        `You are the only manager of: ${names.join(', ')}. Delete the team or ask an admin to appoint another manager first.`,
      );
    }
  }

  /**
   * An instance must keep an administrator who can sign in. `staying`: one whose own deletion is scheduled does not
   * count (asked when a deletion is requested; when one is due, whoever is still here counts).
   */
  private async assertAdminRemains(q: SqlRunner, userId: number, staying: boolean): Promise<void> {
    const [last] = await q<{ id: number }>(
      `SELECT me.id FROM users me WHERE me.id = ? AND me.role = 'admin' AND NOT EXISTS (
         SELECT 1 FROM users o WHERE o.id <> me.id AND o.role = 'admin' AND o.isLocked = 0
            AND NOT (o.invitedAt IS NOT NULL AND o.isEmailConfirmed = 0)${staying ? ' AND o.isDeletionRequested = 0' : ''})`,
      [userId],
    );
    if (last) throw new ConflictException(LAST_ADMIN);
  }

  /** Schedule the deletion and tell the owner, who can still cancel it. */
  async requestDeletion(user: AccountOwner): Promise<{ scheduledAt: Date }> {
    const userId = user.id;
    const q = sqlRunner(this.ds);
    this.assertNoOrphanedTeams(await this.teamsNeedingManager(q, userId));
    await this.assertAdminRemains(q, userId, true);
    const scheduledAt = new Date(Date.now() + GRACE_DAYS * 24 * 60 * 60 * 1000);
    await this.ds.query('UPDATE users SET isDeletionRequested = 1, deletionScheduledAt = ? WHERE id = ?', [
      scheduledAt,
      userId,
    ]);
    const date = new Intl.DateTimeFormat(this.translator.resolve(user.language), {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: safeTimeZone(user.timezone),
    }).format(scheduledAt);
    this.tell(user, 'scheduled', { date, link: this.mail.link('/user/settings/deletion') });
    return { scheduledAt };
  }

  /**
   * A password reset also cancels a scheduled deletion: whoever had taken over the account may have asked for it. The
   * owner is told, and can ask again.
   */
  async cancelDeletionAfterReset(user: AccountOwner): Promise<void> {
    const result: { affectedRows?: number } = await this.ds.query(
      'UPDATE users SET isDeletionRequested = 0, deletionScheduledAt = NULL WHERE id = ? AND isDeletionRequested = 1',
      [user.id],
    );
    if (!result.affectedRows) return;
    // The reset confirmed the address.
    this.tell({ ...user, isEmailConfirmed: true }, 'cancelled', { link: this.mail.link('/user/settings/deletion') });
  }

  /** Not awaited: mail trouble must not block the change. */
  private tell(user: AccountOwner, what: 'scheduled' | 'cancelled', extra: Record<string, string>): void {
    void (async () => {
      const args = { app: await this.mail.appName(), greeting: mailGreeting(this.translator, user), ...extra };
      await this.mail.send({
        to: user.email,
        subject: this.translator.t(user.language, `email.deletion.${what}.subject`, args),
        text: this.translator.t(user.language, `email.deletion.${what}.body`, args),
      });
    })().catch((e: Error) => this.logger.warn(`Deletion notice to user ${user.id} failed: ${e.message}`));
  }

  async cancelDeletion(userId: number): Promise<void> {
    await this.ds.query('UPDATE users SET isDeletionRequested = 0, deletionScheduledAt = NULL WHERE id = ?', [userId]);
  }

  /** Purge every account whose grace period has ended. Returns how many were deleted. */
  async purgeDue(): Promise<number> {
    const due: { id: number }[] = await this.ds.query(
      'SELECT id FROM users WHERE isDeletionRequested = 1 AND deletionScheduledAt IS NOT NULL AND deletionScheduledAt <= ?',
      [new Date()],
    );
    let done = 0;
    for (const { id } of due) {
      try {
        await this.purgeUser(id, { onlyIfDue: true });
        this.logger.log(`Deleted account #${id} (grace period over)`);
        done++;
      } catch (e) {
        this.logger.error(`Could not delete account #${id}: ${(e as Error).message}`);
      }
    }
    return done;
  }

  // ---------------------------------------------------------------- purge

  /** Projects the user owns (trashed ones included), for the admin's delete dialog. */
  async ownedProjects(userId: number): Promise<OwnedProject[]> {
    return ownedProjects(sqlRunner(this.ds), userId);
  }

  /**
   * Irreversibly delete a user and their data (see class comment). One transaction.
   * With `transferProjectsTo`, the projects they own (trashed ones included) are first handed to that
   * user in the same transaction, so they survive with all their tasks; the user's personal tasks, ideas,
   * comments and uploads are still deleted. Returns the transferred projects. `onlyIfDue` checks the request
   * once more under the lock, so a user who cancels at the last moment keeps the account.
   */
  async purgeUser(
    userId: number,
    opts: { transferProjectsTo?: number; onlyIfDue?: boolean } = {},
  ): Promise<TransferredProject[]> {
    const files: string[] = [];
    let transferred: TransferredProject[] = [];

    await inTransaction(this.ds, async (m) => {
      const q = sqlRunner(m);
      files.length = 0;
      transferred = [];

      const [user] = await q<{ id: number; avatarUrl: string | null }>(
        `SELECT id, avatarUrl FROM users WHERE id = ?${
          opts.onlyIfDue ? ' AND isDeletionRequested = 1 AND deletionScheduledAt <= ?' : ''
        } FOR UPDATE`,
        opts.onlyIfDue ? [userId, new Date()] : [userId],
      );
      if (!user) {
        if (opts.onlyIfDue) throw new ConflictException('The request was cancelled meanwhile');
        return;
      }

      // Held, so the other manager or administrator these checks count on cannot go at the same moment.
      await q(
        `SELECT o.id FROM team_members me JOIN team_members o ON o.teamId = me.teamId
          WHERE me.userId = ? ORDER BY o.id FOR UPDATE`,
        [userId],
      );
      await q("SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE");
      this.assertNoOrphanedTeams(await this.teamsNeedingManager(q, userId));
      await this.assertAdminRemains(q, userId, false);

      const to = opts.transferProjectsTo;
      if (to !== undefined && to !== userId) {
        transferred = await transferOwnedProjects(q, userId, to);
        // Owning a project already makes the new owner its Manager: their old share on it is redundant.
        for (const part of chunks(transferred.map((p) => p.id))) {
          await q(`DELETE FROM project_users WHERE userId = ? AND projectId IN (${marks(part.length)})`, [to, ...part]);
          // Their project webhooks would go with the account: the new owner answers for them now.
          await q(`UPDATE webhook SET createdBy = ? WHERE createdBy = ? AND projectId IN (${marks(part.length)})`, [
            to,
            userId,
            ...part,
          ]);
        }
      }

      // Owned projects and personal (top-level) tasks, with everything below them except projects of others.
      const { ids } = await ownedSubtree(q, await ownedRootIds(q, userId), userId);

      for (const part of chunks(ids)) {
        const inList = marks(part.length);
        const att = await q<{ path: string }>(`SELECT path FROM attachments WHERE nodeId IN (${inList})`, part);
        att.forEach((a) => files.push(a.path));
        // Rows that are not removed by the nodes' ON DELETE CASCADE:
        await q(`DELETE FROM webhook WHERE projectId IN (${inList})`, part);
        await q(`DELETE FROM kanban_buckets WHERE projectId IN (${inList})`, part);
        for (const table of ['subscriptions', 'reactions']) {
          await q(`DELETE FROM ${table} WHERE entityType IN ('project','task') AND entityId IN (${inList})`, part);
        }
        await q(`DELETE FROM node_revisions WHERE nodeId IN (${inList})`, part);
        await deleteNodes(q, part);
      }

      // The user's own comments/uploads on other people's items.
      const uploads = await q<{ path: string }>('SELECT path FROM attachments WHERE uploaderId = ?', [userId]);
      uploads.forEach((a) => files.push(a.path));
      await q('DELETE FROM attachments WHERE uploaderId = ?', [userId]);
      await q('DELETE FROM comments WHERE authorId = ?', [userId]);

      // Their private ideas go with them (an idea without a creator would be unreachable).
      await deleteIdeasOf(q, userId);

      // Shared work they created in other people's projects stays, anonymized.
      await anonymizeCreator(q, userId);

      // Teams stay (assertNoOrphanedTeams); only the user's own memberships go.
      await q('DELETE FROM team_members WHERE userId = ?', [userId]);

      await q('DELETE FROM labels WHERE createdBy = ?', [userId]); // task_labels cascade
      for (const table of [
        'notifications',
        'saved_filters',
        'templates',
        'api_tokens',
        'user_sessions',
        'subscriptions',
        'reactions',
        'webhook',
      ]) {
        await q(`DELETE FROM ${table} WHERE userId = ?`, [userId]);
      }

      // project_users / task_assignees / reset + verification tokens cascade from the user row.
      await q('DELETE FROM users WHERE id = ?', [userId]);

      if (user.avatarUrl) files.push(avatarFile(user.avatarUrl));
    });

    // Files go only after the database commit succeeded, and only from inside uploads/.
    unlinkUploads(files);
    return transferred;
  }

  // ---------------------------------------------------------------- export

  /** Everything the app stores about this user, as one JSON document. Secrets are never included. */
  async exportData(userId: number): Promise<Record<string, unknown>> {
    const q = sqlRunner(this.ds);

    const [profile] = await q(
      `SELECT id, username, email, name, language, timezone, theme,
              avatarUrl, role, isEmailConfirmed, termsAcceptedAt, createdAt
         FROM users WHERE id = ?`,
      [userId],
    );

    const ownedIds = await subtreeIds(q, await ownedRootIds(q, userId), 'all');
    const owned = await rowsByIds(q, ownedIds);
    const ownedSet = new Set(ownedIds);
    const elsewhere = (await createdBy(q, userId)).filter((n) => !ownedSet.has(n.id));

    const teamsOwned = await q('SELECT id, name, description, createdAt FROM teams WHERE ownerId = ?', [userId]);
    const memberships = await q(
      `SELECT t.id AS teamId, t.name AS teamName, m.role, m.createdAt
         FROM team_members m JOIN teams t ON t.id = m.teamId WHERE m.userId = ?`,
      [userId],
    );
    const exportedNodeIds = [...ownedIds, ...elsewhere.map((n) => Number(n.id))];
    const checklistItems: Record<string, unknown>[] = [];
    for (let i = 0; i < exportedNodeIds.length; i += 500) {
      const part = exportedNodeIds.slice(i, i + 500);
      checklistItems.push(
        ...(await q(
          `SELECT id, nodeId, title, done, position, doneAt, createdAt FROM checklist_items
            WHERE nodeId IN (${part.map(() => '?').join(',')}) ORDER BY nodeId, position, id`,
          part,
        )),
      );
    }
    const filters = (
      await q('SELECT id, name, description, filters, createdAt FROM saved_filters WHERE userId = ?', [userId])
    ).map((f) => ({ ...f, filters: parseJson(f.filters) }));

    return {
      exportedAt: new Date().toISOString(),
      format: 'noagenda-export-v1',
      profile,
      ownedProjectsAndTasks: owned,
      tasksCreatedInOtherProjects: elsewhere,
      checklistItems,
      comments: await q('SELECT id, content, nodeId, createdAt FROM comments WHERE authorId = ? ORDER BY id', [userId]),
      attachments: await q('SELECT id, filename, nodeId, createdAt FROM attachments WHERE uploaderId = ? ORDER BY id', [
        userId,
      ]),
      labels: await q('SELECT id, title, color, createdAt FROM labels WHERE createdBy = ?', [userId]),
      savedFilters: filters,
      templates: (
        await q('SELECT id, name, description, kind, data, createdAt FROM templates WHERE userId = ?', [userId])
      ).map((t) => ({ ...t, data: parseJson(t.data) })),
      teamsOwned,
      teamMemberships: memberships,
      sharedProjectsWithMe: await q('SELECT projectId, permission FROM project_users WHERE userId = ?', [userId]),
      subscriptions: await q('SELECT entityType, entityId, createdAt FROM subscriptions WHERE userId = ?', [userId]),
      reactions: await q('SELECT entityType, entityId, reaction, createdAt FROM reactions WHERE userId = ?', [userId]),
      notifications: await q('SELECT id, message, `read`, createdAt FROM notifications WHERE userId = ? ORDER BY id', [
        userId,
      ]),
      webhooks: (
        await q<Record<string, unknown> & { url: string }>(
          'SELECT id, url, event, active, projectId, createdAt FROM webhook WHERE userId = ?',
          [userId],
        )
      ).map((w) => ({ ...w, url: secretBox().decrypt(w.url, 'webhook.url') })),
      notificationChannels: await q(
        'SELECT pluginKey AS plugin, enabled, types, createdAt FROM user_plugin_settings WHERE userId = ?',
        [userId],
      ),
      apiTokens: await q(
        'SELECT id, name, tokenPrefix, expiresAt, lastUsedAt, createdAt FROM api_tokens WHERE userId = ?',
        [userId],
      ),
      sessions: await q(
        'SELECT id, userAgent, ipAddress, createdAt, lastUsedAt, expiresAt FROM user_sessions WHERE userId = ?',
        [userId],
      ),
      calendarLinks: await q(
        `SELECT id, name, projectId, tokenPrefix, lastUsedAt, suspendedAt, createdAt FROM calendar_feeds WHERE userId = ?`,
        [userId],
      ),
      publicShareLinks: await q(
        `SELECT id, nodeId, tokenPrefix, expiresAt, lastUsedAt, createdAt FROM share_links WHERE createdBy = ?`,
        [userId],
      ),
      linkedSignIns: await q(
        `SELECT p.name AS provider, i.subject, i.email, i.lastLoginAt, i.createdAt
           FROM user_identities i JOIN oidc_providers p ON p.id = i.providerId WHERE i.userId = ?`,
        [userId],
      ),
      telegram: await q('SELECT chatId, label, createdAt FROM telegram_links WHERE userId = ?', [userId]),
      reminders: await q(
        'SELECT id, nodeId, reminderDate, daysBefore, atTime, sentAt, createdAt FROM task_reminders WHERE createdBy = ?',
        [userId],
      ),
      note: 'Passwords, token hashes, webhook secrets and notification channel settings are not exported. Attachment files are not included, only their metadata.',
    };
  }
}
