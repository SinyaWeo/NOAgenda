import { chunks, marks, SqlRunner, sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import {
  anonymizeCreator,
  deleteActivityOfOwn,
  deleteIdeasOf,
  deleteNodes,
  OwnedProject,
  ownedProjects,
  ownedRootIds,
  ownedSubtree,
  projectsAmong,
  transferOwnedProjects,
} from '../node/node-sql';
import { ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { User } from '../user/user.entity';
import { MailService } from '../mail/mail.service';
import { confirmationRequired } from '../../common/confirmation';
import { workingAdminSql } from '../../common/working-admin';
import { Translator } from '../../i18n/translator.service';
import { mailGreeting } from '../../i18n/mail-greeting';
import { safeTimeZone } from '../../common/zoned-time';
import { existsSync, unlink } from 'fs';
import { basename, join, resolve } from 'path';

export const GRACE_DAYS = Number(process.env.ACCOUNT_DELETION_GRACE_DAYS || 7);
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
/** How often due accounts are purged. Default hourly; lowered only for automated tests. */
const PURGE_INTERVAL_S = Number(process.env.ACCOUNT_PURGE_INTERVAL_SECONDS || 3600);

export const LAST_ADMIN = 'You are the only administrator. Make someone else an administrator first.';

/** The account cannot go now: it is the last administrator, or the only manager of a team. */
export class DeletionBlocked extends ConflictException {}

/** Why an account may be purged by itself; each takes the time now. */
const DELETION_DUE = 'isDeletionRequested = 1 AND deletionScheduledAt <= ?';
const UNCONFIRMED = "isEmailConfirmed = 0 AND invitedAt IS NULL AND role <> 'admin' AND confirmBy <= ?";
type PurgeCondition = { onlyIfDue?: boolean; onlyIfUnconfirmed?: boolean };

/** The fields of an account needed to write to its owner. */
export type AccountOwner = Pick<User, 'id' | 'email' | 'username' | 'language' | 'timezone' | 'isEmailConfirmed'>;

/** A project handed to a new owner while its owner's account was deleted. */
export interface TransferredProject {
  id: number;
  name: string | null;
}

/**
 * Account lifecycle: scheduled deletion (grace period, then a real purge). The export is in DataExportService.
 *
 * Deleting an account removes the user, every project they own (with all tasks,
 * comments, attachments, views, webhooks inside), their personal tasks, labels, their
 * team memberships, filters, tokens, sessions, notifications and their comments and
 * uploads elsewhere. Tasks they created inside other people's projects are kept
 * (shared work) but anonymized, also in the activity log and the text history, which forget everything about what
 * was deleted. A project someone else owns inside one of theirs moves to the top level. Projects shared WITH them are not affected. Teams survive their
 * creator (one-person teams are fine), so the account of the last manager of any team cannot be
 * deleted: the team has to be deleted, or another manager appointed by an admin, first.
 */
@Injectable()
export class AccountService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AccountService.name);
  private timer?: NodeJS.Timeout;
  private readonly stopped: ((userId: number) => void)[] = [];

  constructor(
    private readonly ds: DataSource,
    private readonly mail: MailService,
    private readonly translator: Translator,
  ) {}

  onModuleInit() {
    const sweep = () =>
      this.purgeDue()
        .then(() => this.purgeUnconfirmed())
        .catch((e) => this.logger.error(`Account purge failed: ${e.message}`));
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
      throw new DeletionBlocked(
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
         SELECT 1 FROM users o WHERE o.id <> me.id AND ${workingAdminSql('o')}${staying ? ' AND o.isDeletionRequested = 0' : ''})`,
      [userId],
    );
    if (last) throw new DeletionBlocked(LAST_ADMIN);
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
  private tell(user: AccountOwner, what: 'scheduled' | 'cancelled' | 'stopped', extra: Record<string, string>): void {
    void (async () => {
      const args = { app: await this.mail.appName(), greeting: mailGreeting(this.translator, user), ...extra };
      await this.mail.send({
        to: user.email,
        subject: this.translator.t(user.language, `email.deletion.${what}.subject`, args),
        text: this.translator.t(user.language, `email.deletion.${what}.body`, args),
      });
    })().catch((e: Error) => this.logger.warn(`Deletion notice to user ${user.id} failed: ${e.message}`));
  }

  /**
   * A deletion that is due but blocked is over, and the owner is told: left waiting it would delete everything on the day
   * the reason happens to go, perhaps years later.
   */
  private async stopDeletion(userId: number, why: string): Promise<void> {
    try {
      const users: AccountOwner[] = await this.ds.query(
        'SELECT id, email, username, language, timezone, isEmailConfirmed FROM users WHERE id = ?',
        [userId],
      );
      await this.cancelDeletion(userId);
      this.logger.warn(`The deletion of account #${userId} was cancelled: ${why}`);
      for (const listener of this.stopped) listener(userId);
      if (users[0]) this.tell(users[0], 'stopped', { link: this.mail.link('/user/settings/deletion') });
    } catch (e) {
      this.logger.error(`Could not cancel the deletion of account #${userId}: ${(e as Error).message}`);
    }
  }

  /** Be told whose deletion was cancelled because it could not be carried out. */
  onDeletionStopped(listener: (userId: number) => void): void {
    this.stopped.push(listener);
  }

  async cancelDeletion(userId: number): Promise<void> {
    await this.ds.query('UPDATE users SET isDeletionRequested = 0, deletionScheduledAt = NULL WHERE id = ?', [userId]);
  }

  /** Purge every account whose grace period has ended. Returns how many were deleted. */
  async purgeDue(): Promise<number> {
    const due: { id: number }[] = await this.ds.query(`SELECT id FROM users WHERE ${DELETION_DUE}`, [new Date()]);
    return this.purgeAll(due, { onlyIfDue: true }, 'grace period over');
  }

  /**
   * Purge the accounts whose address nobody confirmed in time (`User.confirmBy`): nobody has ever signed in to them,
   * and the address may be a stranger's. Only where confirming is still required.
   */
  async purgeUnconfirmed(): Promise<number> {
    if (!confirmationRequired(this.mail)) return 0;
    const due: { id: number }[] = await this.ds.query(`SELECT id FROM users WHERE ${UNCONFIRMED}`, [new Date()]);
    return this.purgeAll(due, { onlyIfUnconfirmed: true }, 'never confirmed');
  }

  private async purgeAll(due: { id: number }[], only: PurgeCondition, why: string): Promise<number> {
    let done = 0;
    for (const { id } of due) {
      try {
        await this.purgeUser(id, only);
        this.logger.log(`Deleted account #${id} (${why})`);
        done++;
      } catch (e) {
        this.logger.error(`Could not delete account #${id}: ${(e as Error).message}`);
        if (e instanceof DeletionBlocked && only.onlyIfDue) await this.stopDeletion(id, e.message);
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
   * user in the same transaction, so they survive with all their tasks, files (which go to the new owner) and
   * comments (without their author); the user's personal tasks, ideas, and comments and uploads elsewhere are still
   * deleted. Returns the transferred projects. `onlyIfDue` and `onlyIfUnconfirmed` check the reason
   * once more under the lock, so a user who cancels or confirms at the last moment keeps the account.
   */
  async purgeUser(
    userId: number,
    opts: { transferProjectsTo?: number } & PurgeCondition = {},
  ): Promise<TransferredProject[]> {
    const files: string[] = [];
    let transferred: TransferredProject[] = [];
    const condition = opts.onlyIfDue ? DELETION_DUE : opts.onlyIfUnconfirmed ? UNCONFIRMED : '';

    await inTransaction(this.ds, async (m) => {
      const q = sqlRunner(m);
      files.length = 0;
      transferred = [];

      const [user] = await q<{ id: number; username: string; avatarUrl: string | null }>(
        `SELECT id, username, avatarUrl FROM users WHERE id = ?${condition ? ` AND ${condition}` : ''} FOR UPDATE`,
        condition ? [userId, new Date()] : [userId],
      );
      if (!user) {
        if (condition) throw new ConflictException('The request was cancelled meanwhile');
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
          await q(`UPDATE activities SET ownerId = ? WHERE ownerId = ? AND projectId IN (${marks(part.length)})`, [
            to,
            userId,
            ...part,
          ]);
        }
        // What they added to those projects belongs to the work handed over.
        const handedOver = await ownedSubtree(
          q,
          transferred.map((p) => p.id),
          to,
        );
        for (const part of chunks(handedOver.ids)) {
          const inList = marks(part.length);
          await q(`UPDATE attachments SET uploaderId = ? WHERE uploaderId = ? AND nodeId IN (${inList})`, [
            to,
            userId,
            ...part,
          ]);
          await q(`UPDATE comments SET authorId = NULL WHERE authorId = ? AND nodeId IN (${inList})`, [
            userId,
            ...part,
          ]);
        }
      }

      // Owned projects and personal (top-level) tasks, with everything below them except projects of others.
      const { ids } = await ownedSubtree(q, await ownedRootIds(q, userId), userId);

      for (const part of chunks(await projectsAmong(q, ids))) {
        const inList = marks(part.length);
        await q(`DELETE FROM activities WHERE projectId IN (${inList})`, part);
        await q(`UPDATE activities SET fromProjectId = NULL WHERE fromProjectId IN (${inList})`, part);
      }
      for (const part of chunks(ids)) {
        const inList = marks(part.length);
        const att = await q<{ path: string }>(`SELECT path FROM attachments WHERE nodeId IN (${inList})`, part);
        att.forEach((a) => files.push(a.path));
        // Rows that are not removed by the nodes' ON DELETE CASCADE:
        await q(`DELETE FROM webhook WHERE projectId IN (${inList})`, part);
        await q(`DELETE FROM kanban_buckets WHERE projectId IN (${inList})`, part);
        await q(`DELETE FROM reactions WHERE entityType IN ('project','task') AND entityId IN (${inList})`, part);
        await q(`DELETE FROM node_revisions WHERE nodeId IN (${inList})`, part);
        await q(`DELETE FROM activities WHERE nodeId IN (${inList})`, part);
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
      await this.forgetInHistory(q, userId, user.username);

      // Teams stay (assertNoOrphanedTeams); only the user's own memberships go.
      await q('DELETE FROM team_members WHERE userId = ?', [userId]);

      await q('DELETE FROM labels WHERE createdBy = ?', [userId]); // task_labels cascade
      for (const table of [
        'notifications',
        'saved_filters',
        'templates',
        'api_tokens',
        'user_sessions',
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

  /**
   * The activity log and the text history outlive accounts on purpose. What they say about the user's own items goes
   * (also about ones deleted earlier); in other people's projects the entries stay, without a name.
   */
  private async forgetInHistory(q: SqlRunner, userId: number, username: string): Promise<void> {
    await deleteActivityOfOwn(q, userId);
    await q(
      `UPDATE activities SET actorName = NULL, apiTokenName = NULL, apiTokenId = NULL, undoData = NULL
        WHERE actorId = ?`,
      [userId],
    );
    await q('UPDATE activities SET ownerId = NULL WHERE ownerId = ?', [userId]);
    await q('UPDATE node_revisions SET actorName = NULL WHERE actorId = ?', [userId]);
    await q('UPDATE document_revisions SET actorName = NULL WHERE actorId = ?', [userId]);
    // Entries by others that name the user: sharing with them, assigning them, handing them a project.
    await q(
      `UPDATE activities SET changes = JSON_SET(changes, '$.target.name', NULL)
        WHERE action = 'project.share_changed' AND JSON_VALUE(changes, '$.target.type') = 'user'
          AND JSON_VALUE(changes, '$.target.id') = ?`,
      [userId],
    );
    for (const [action, field] of [
      ['task.assignee_changed', 'assignee'],
      ['project.owner_changed', 'owner'],
      ['comment.deleted', 'author'],
    ]) {
      for (const side of ['from', 'to']) {
        const path = `$.${field}.${side}`;
        await q(
          `UPDATE activities SET changes = JSON_SET(changes, '${path}', JSON_COMPACT('{"deletedUser":true}'))
            WHERE action = ? AND BINARY JSON_VALUE(changes, '${path}') = BINARY ?`,
          [action, username],
        );
      }
    }
  }
}
