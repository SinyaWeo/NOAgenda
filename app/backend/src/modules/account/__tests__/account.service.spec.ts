import { resolve } from 'path';

jest.mock('fs', () => ({ ...jest.requireActual('fs'), existsSync: jest.fn(() => true), unlink: jest.fn() }));
import * as fs from 'fs';
import { ConflictException, type Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';
import { realTranslator } from '../../../i18n/__tests__/fake-i18n';
import type { MailService } from '../../mail/mail.service';
import { AccountService, LAST_ADMIN } from '../account.service';

const UPLOADS = resolve(process.cwd(), 'uploads');

const ANN = {
  id: 5,
  username: 'ann',
  email: 'ann@example.com',
  language: 'en',
  timezone: 'Europe/Prague',
  isEmailConfirmed: true,
};
const settle = () => new Promise((r) => setImmediate(r));
const isLastAdminQuery = (sql: string) => sql.startsWith('SELECT me.id FROM users me');

type Row = Record<string, unknown>;
type Handler = (sql: string, params: unknown[]) => Row[] | undefined;
type Manager = { query: (sql: string, params?: unknown[]) => Promise<Row[]> };

function build(handler: Handler = () => undefined) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const run = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return handler(sql, params) ?? [];
  };
  const manager = { query: jest.fn(run) };
  const ds = {
    query: jest.fn(run),
    transaction: jest.fn(async (_level: string, fn: (m: Manager) => Promise<unknown>) => fn(manager)),
  };
  const mail = {
    enabled: true,
    send: jest.fn(async (_mail: { to: string; subject: string; text: string }) => true),
    appName: jest.fn(async () => 'Acme'),
    link: jest.fn((path: string) => `https://app${path}`),
  };
  const svc = new AccountService(asMock<DataSource>(ds), asMock<MailService>(mail), realTranslator());
  return { svc, ds, calls, manager, mail };
}

describe('AccountService', () => {
  beforeEach(() => {
    (fs.unlink as unknown as jest.Mock).mockClear();
    (fs.existsSync as jest.Mock).mockReturnValue(true);
  });

  describe('deletion request', () => {
    it('refuses while the user is the only manager of a team (one-person teams included)', async () => {
      const { svc, calls } = build((sql) =>
        sql.startsWith('SELECT t.name FROM teams') ? [{ name: 'Ops' }] : undefined,
      );
      await expect(svc.requestDeletion(ANN)).rejects.toBeInstanceOf(ConflictException);
      expect(calls.some((c) => c.sql.startsWith('UPDATE users'))).toBe(false);
    });

    it('schedules deletion after the grace period for that user only', async () => {
      const { svc, ds } = build();
      const before = Date.now();
      const { scheduledAt } = await svc.requestDeletion(ANN);
      const days = (scheduledAt.getTime() - before) / 86_400_000;
      expect(days).toBeGreaterThan(svc.graceDays - 0.01);
      expect(days).toBeLessThan(svc.graceDays + 0.01);
      const [sql, params] = ds.query.mock.calls.find(([q]) => /^UPDATE users SET isDeletionRequested = 1/.test(q))!;
      expect(sql).toMatch(/UPDATE users SET isDeletionRequested = 1/);
      expect(params).toEqual([scheduledAt, 5]);
    });

    it('emails the owner when it will happen, in their zone, and where to cancel', async () => {
      const { svc, mail } = build();
      jest.useFakeTimers({ now: new Date('2026-12-24T12:00:00Z'), doNotFake: ['setImmediate'] });
      await svc.requestDeletion(ANN);
      jest.useRealTimers();
      await settle();
      const [msg] = mail.send.mock.calls[0];
      expect(msg.to).toBe('ann@example.com');
      expect(msg.subject).toBe('Your Acme account will be deleted');
      expect(msg.text).toMatch(/December 31, 2026 at 1:00\sPM/);
      expect(msg.text).toContain('https://app/user/settings/deletion');
    });

    it('is refused for the last administrator who could still sign in', async () => {
      const { svc, calls, mail } = build((sql) => (isLastAdminQuery(sql) ? [{ id: 5 }] : undefined));
      await expect(svc.requestDeletion(ANN)).rejects.toThrow(LAST_ADMIN);
      await settle();
      expect(calls.some((c) => c.sql.startsWith('UPDATE users'))).toBe(false);
      expect(mail.send).not.toHaveBeenCalled();
      const { sql, params } = calls.find((c) => isLastAdminQuery(c.sql))!;
      expect(sql).toMatch(/isLocked = 0[\s\S]*invitedAt[\s\S]*isDeletionRequested = 0/);
      expect(params).toEqual([5]);
    });

    it('a password reset cancels it and tells the owner, only when there was one', async () => {
      const { svc, ds, mail } = build();
      await svc.cancelDeletionAfterReset(ANN);
      await settle();
      expect(mail.send).not.toHaveBeenCalled();
      ds.query.mockResolvedValueOnce(asMock<Row[]>({ affectedRows: 1 }));
      await svc.cancelDeletionAfterReset({ ...ANN, language: 'cs' });
      await settle();
      expect(mail.send.mock.calls[0][0].subject).toBe('Smazání vašeho účtu Acme bylo zrušeno');
    });

    it('cancelDeletion clears the flags for that user only', async () => {
      const { svc, ds } = build();
      await svc.cancelDeletion(5);
      expect(ds.query.mock.calls[0][0]).toMatch(/isDeletionRequested = 0, deletionScheduledAt = NULL WHERE id = \?/);
      expect(ds.query.mock.calls[0][1]).toEqual([5]);
    });
  });

  describe('purgeDue', () => {
    it('purges every due user, continuing past a failure, and counts successes', async () => {
      const { svc } = build((sql) => (sql.startsWith('SELECT id FROM users') ? [{ id: 1 }, { id: 2 }, { id: 3 }] : []));
      jest.spyOn((svc as unknown as { logger: Logger }).logger, 'error').mockImplementation();
      jest.spyOn((svc as unknown as { logger: Logger }).logger, 'log').mockImplementation();
      const spy = jest.spyOn(svc, 'purgeUser').mockImplementation(async (id) => {
        if (id === 2) throw new Error('fail');
        return [];
      });
      expect(await svc.purgeDue()).toBe(2);
      expect(spy).toHaveBeenCalledTimes(3);
    });

    it('only selects accounts with a deletion request whose date has passed', async () => {
      const { svc, ds } = build();
      await svc.purgeDue();
      const [sql, params] = ds.query.mock.calls[0];
      expect(sql).toMatch(/isDeletionRequested = 1/);
      expect(sql).toMatch(/deletionScheduledAt <= \?/);
      expect(params?.[0]).toBeInstanceOf(Date);
    });
  });

  describe('purgeUnconfirmed', () => {
    it('only takes self-registered accounts nobody confirmed in time, checked again under the lock', async () => {
      const { svc, calls, ds } = build(() => []);
      await svc.purgeUnconfirmed();
      const [sql] = ds.query.mock.calls[0];
      for (const part of ['isEmailConfirmed = 0', 'invitedAt IS NULL', "role <> 'admin'", 'confirmBy <= ?'])
        expect(sql).toContain(part);
      calls.length = 0;
      await expect(svc.purgeUser(9, { onlyIfUnconfirmed: true })).rejects.toThrow(/cancelled meanwhile/);
      expect(calls[0].sql).toMatch(/confirmBy <= \? FOR UPDATE$/);
      expect(calls).toHaveLength(1);
    });

    it('does nothing where addresses need no confirming', async () => {
      const { svc, mail, ds } = build();
      mail.enabled = false;
      expect(await svc.purgeUnconfirmed()).toBe(0);
      expect(ds.query).not.toHaveBeenCalled();
    });
  });

  describe('purgeUser', () => {
    const handler: Handler = (sql) => {
      if (sql.startsWith('SELECT id, username, avatarUrl FROM users'))
        return [{ id: 9, username: 'me', avatarUrl: '/uploads/avatars/me.png' }];
      if (sql.includes("type = 'project'")) return [{ id: 100 }];
      if (sql.includes("type <> 'idea'") && sql.includes('parentId IN')) return [{ id: 101 }];
      if (sql.startsWith('SELECT path FROM attachments WHERE nodeId'))
        return [{ path: `${UPLOADS}/a.txt` }, { path: '/etc/passwd' }];
      if (sql.startsWith('SELECT path FROM attachments WHERE uploaderId')) return [{ path: `${UPLOADS}/b.txt` }];
      return undefined;
    };

    it('runs in one transaction, scopes deletes to the user and deletes the user row last', async () => {
      const { svc, ds, calls } = build(handler);
      await svc.purgeUser(9);
      expect(ds.transaction).toHaveBeenCalledTimes(1);
      const last = calls[calls.length - 1];
      expect(last.sql).toBe('DELETE FROM users WHERE id = ?');
      expect(last.params).toEqual([9]);
      const nodeDelete = calls.find((c) => c.sql.startsWith('DELETE FROM nodes WHERE id IN'))!;
      expect(nodeDelete.params.sort()).toEqual([100, 101]);
      expect(calls.some((c) => c.sql === 'DELETE FROM comments WHERE authorId = ?' && c.params[0] === 9)).toBe(true);
      expect(calls.some((c) => c.sql === 'UPDATE nodes SET createdBy = NULL WHERE createdBy = ?')).toBe(true);
      expect(calls.some((c) => c.sql.includes("type = 'idea' AND createdBy = ?") && c.params[0] === 9)).toBe(true);
      expect(calls.some((c) => c.sql.startsWith('DELETE FROM api_tokens WHERE userId'))).toBe(true);
      expect(calls.some((c) => c.sql.startsWith('DELETE FROM user_sessions WHERE userId'))).toBe(true);
      // teams survive the user; only their memberships are removed
      expect(calls.some((c) => c.sql.startsWith('DELETE FROM teams'))).toBe(false);
      expect(calls.some((c) => c.sql === 'DELETE FROM team_members WHERE userId = ?' && c.params[0] === 9)).toBe(true);
    });

    it('when due, checks the request again under the lock: a late cancellation counts', async () => {
      const { svc, calls } = build(() => []);
      await expect(svc.purgeUser(9, { onlyIfDue: true })).rejects.toThrow(/cancelled meanwhile/);
      expect(calls[0].sql).toMatch(/isDeletionRequested = 1 AND deletionScheduledAt <= \? FOR UPDATE$/);
      expect(calls).toHaveLength(1);
    });

    it('is refused, deleting nothing, for the last administrator', async () => {
      const { svc, calls } = build((sql, params) => (isLastAdminQuery(sql) ? [{ id: 9 }] : handler(sql, params)));
      await expect(svc.purgeUser(9)).rejects.toThrow(LAST_ADMIN);
      expect(calls.some((c) => c.sql.startsWith('DELETE'))).toBe(false);
    });

    it('is refused, deleting nothing, when the user is the last manager of a team', async () => {
      const { svc, calls } = build((sql, params) => {
        if (sql.startsWith('SELECT t.name FROM teams')) return [{ name: 'Ops' }, { name: 'Sales' }];
        return handler(sql, params);
      });
      await expect(svc.purgeUser(9)).rejects.toThrow(/only manager of: Ops, Sales\. Delete the team/);
      expect(calls.some((c) => c.sql.startsWith('DELETE'))).toBe(false);
    });

    it('unlinks files after commit, only from inside uploads/ (avatar included)', async () => {
      const { svc } = build(handler);
      await svc.purgeUser(9);
      const removed = (fs.unlink as unknown as jest.Mock).mock.calls.map((c) => c[0]).sort();
      expect(removed).toEqual([`${UPLOADS}/a.txt`, `${UPLOADS}/avatars/me.png`, `${UPLOADS}/b.txt`].sort());
      expect(removed).not.toContain('/etc/passwd');
    });

    it('does not delete files when the transaction fails', async () => {
      const { svc, ds } = build(handler);
      ds.transaction.mockImplementation(async (_level: string, fn: (m: Manager) => Promise<unknown>) => {
        await fn({ query: async (sql: string) => handler(sql, []) ?? [] });
        throw new Error('commit failed');
      });
      await expect(svc.purgeUser(9)).rejects.toThrow('commit failed');
      expect(fs.unlink).not.toHaveBeenCalled();
    });

    it('is a no-op for an unknown user', async () => {
      const { svc, calls } = build(() => []);
      await svc.purgeUser(404);
      expect(calls).toHaveLength(1);
      expect(fs.unlink).not.toHaveBeenCalled();
    });

    it('with transferProjectsTo, hands the owned projects over in the same transaction before deleting', async () => {
      const { svc, ds, calls } = build((sql, params) => {
        if (sql.includes('FOR UPDATE') && sql.includes("type = 'project'")) return [{ id: 100, name: 'Shared' }];
        if (sql.includes("type = 'project'")) return []; // after the transfer the user owns no project
        return handler(sql, params);
      });
      const transferred = await svc.purgeUser(9, { transferProjectsTo: 4 });
      expect(transferred).toEqual([{ id: 100, name: 'Shared' }]);
      expect(ds.transaction).toHaveBeenCalledTimes(1);
      const idx = (pred: (c: { sql: string; params: unknown[] }) => boolean) => calls.findIndex(pred);
      const update = idx((c) => c.sql.startsWith('UPDATE nodes SET ownerId = ? WHERE id IN'));
      expect(calls[update].params).toEqual([4, 100]);
      const share = idx((c) => c.sql.startsWith('DELETE FROM project_users WHERE userId = ? AND projectId IN'));
      expect(calls[share].params).toEqual([4, 100]);
      expect(update).toBeLessThan(idx((c) => c.sql === 'DELETE FROM users WHERE id = ?'));
      expect(calls.some((c) => c.sql.startsWith('DELETE FROM nodes WHERE id IN (') && c.params.includes(100))).toBe(
        false,
      );
    });

    it('hands over their files and leaves their comments there without an author', async () => {
      const { svc, calls } = build((sql, params) => {
        if (sql.includes('FOR UPDATE') && sql.includes("type = 'project'")) return [{ id: 100, name: 'Shared' }];
        if (sql.includes("type = 'project'")) return [];
        return handler(sql, params);
      });
      await svc.purgeUser(9, { transferProjectsTo: 4 });
      const at = (start: string) => calls.findIndex((c) => c.sql.startsWith(start));
      const files = at('UPDATE attachments SET uploaderId = ? WHERE uploaderId = ? AND nodeId IN');
      expect(calls[files].params).toEqual([4, 9, 100, 101]);
      expect(files).toBeLessThan(at('DELETE FROM attachments WHERE uploaderId = ?'));
      const comments = at('UPDATE comments SET authorId = NULL WHERE authorId = ? AND nodeId IN');
      expect(calls[comments].params).toEqual([9, 100, 101]);
      expect(comments).toBeLessThan(at('DELETE FROM comments WHERE authorId = ?'));
    });

    it('the activity log and the text history forget the name, and everything about private items', async () => {
      const { svc, calls } = build(handler);
      await svc.purgeUser(9);
      const has = (start: string, ...params: unknown[]) =>
        calls.some((c) => c.sql.startsWith(start) && params.every((p) => c.params.includes(p)));
      expect(has('DELETE FROM node_revisions WHERE nodeId IN', 100, 101)).toBe(true);
      expect(has("DELETE FROM node_revisions WHERE nodeId IN (SELECT id FROM nodes WHERE type = 'idea'", 9)).toBe(true);
      expect(has('DELETE FROM activities WHERE ownerId = ? AND projectId IS NULL', 9)).toBe(true);
      expect(has('UPDATE activities SET actorName = NULL, apiTokenName = NULL', 9)).toBe(true);
      expect(has('UPDATE node_revisions SET actorName = NULL WHERE actorId = ?', 9)).toBe(true);
      for (const action of ['task.assignee_changed', 'project.owner_changed']) {
        expect(calls.filter((c) => c.params[0] === action && c.params[1] === 'me')).toHaveLength(2);
      }
    });

    it('transfers nothing when the purge is refused (last manager of a team)', async () => {
      const { svc, calls } = build((sql, params) => {
        if (sql.startsWith('SELECT t.name FROM teams')) return [{ name: 'Ops' }];
        return handler(sql, params);
      });
      await expect(svc.purgeUser(9, { transferProjectsTo: 4 })).rejects.toBeInstanceOf(ConflictException);
      expect(calls.some((c) => c.sql.startsWith('UPDATE nodes SET ownerId'))).toBe(false);
    });

    it('without transferProjectsTo returns no transferred projects', async () => {
      const { svc, calls } = build(handler);
      expect(await svc.purgeUser(9)).toEqual([]);
      expect(calls.some((c) => c.sql.startsWith('UPDATE nodes SET ownerId'))).toBe(false);
    });

    it('cuts long lists of nodes (100 per statement, see common/sql.ts)', async () => {
      const roots = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1 }));
      const { svc, calls } = build((sql) => {
        if (sql.startsWith('SELECT id, username, avatarUrl')) return [{ id: 9 }];
        if (sql.includes("type = 'project'")) return roots;
        return undefined;
      });
      await svc.purgeUser(9);
      const dels = calls.filter((c) => c.sql.startsWith('DELETE FROM nodes WHERE id IN'));
      expect(dels.map((c) => c.params.length)).toEqual(Array(12).fill(100));
    });
  });

  describe('ownedProjects', () => {
    it('lists the owned projects with trash state and share counts as numbers', async () => {
      const { svc, calls } = build((sql) =>
        sql.includes('AS shares') ? [{ id: 5, name: 'Home', trashed: '1', shares: '3' }] : undefined,
      );
      expect(await svc.ownedProjects(9)).toEqual([{ id: 5, name: 'Home', trashed: true, shares: 3 }]);
      expect(calls[0].params).toEqual([9]);
    });
  });
});
