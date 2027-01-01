import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { readFile } from 'fs/promises';
import { Readable, type Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { DataSource } from 'typeorm';
import { sniffBuffer } from '../../common/file-sniff';
import { secretBox } from '../../common/secret-box';
import { marks, type SqlRunner, sqlRunner } from '../../common/sql';
import { Access, NodeAccessService } from '../node/node-access.service';
import { createdNodeIds, nodeTitles, ownedRootIds, rowsByIds, subtreeIds } from '../node/node-sql';
import { avatarFile } from './account.service';
import { isDemoMode } from '../../common/demo-users';

export const EXPORT_RUNNING = 'Your data export is already being prepared: wait until it is finished';
type Row = Record<string, unknown>;

/** Rows read at a time: few where one row may hold a long text. */
const LONG = 100;
const SHORT = 500;

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function* parts<T>(items: T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

/**
 * Everything the app stores about a user, as one JSON document. It is read and written piece by piece, never held in
 * memory whole (an account can hold hundreds of megabytes), one export per user at a time. Secrets are never
 * included, nor are items the user can no longer open.
 */
@Injectable()
export class DataExportService {
  private readonly logger = new Logger(DataExportService.name);
  private readonly running = new Set<number>();

  constructor(
    private readonly ds: DataSource,
    private readonly access: NodeAccessService,
  ) {}

  /** Writes the document to `out`; `start` is called once it is sure to be written. Refused while another one of the user runs. */
  async write(userId: number, out: Writable, start: () => void, sessionId?: number): Promise<void> {
    if (this.running.has(userId)) throw new ConflictException(EXPORT_RUNNING);
    this.running.add(userId);
    try {
      start();
      await pipeline(Readable.from(this.pieces(userId, sessionId)), out);
    } catch (e) {
      // Part of it is out, so the connection was cut instead of an error answer: the browser shows a failed download.
      if ((e as { code?: string }).code !== 'ERR_STREAM_PREMATURE_CLOSE')
        this.logger.error(`Data export of user ${userId} failed: ${(e as Error).message}`);
    } finally {
      this.running.delete(userId);
    }
  }

  private async *pieces(userId: number, sessionId?: number): AsyncGenerator<string> {
    let first = true;
    const value = (name: string, v: unknown) => {
      const text = `${first ? '{' : ','}\n${JSON.stringify(name)}: ${JSON.stringify(v)}`;
      first = false;
      return text;
    };
    yield value('exportedAt', new Date().toISOString());
    yield value('format', 'noagenda-export-v1');
    for await (const [name, content] of this.sections(userId, sessionId)) {
      if (!Array.isArray(content) && !isPages(content)) {
        yield value(name, content);
        continue;
      }
      yield `,\n${JSON.stringify(name)}: [`;
      let empty = true;
      for await (const rows of (Array.isArray(content) ? [content as Row[]] : content) as AsyncIterable<Row[]>) {
        if (!rows.length) continue;
        yield `${empty ? '' : ','}\n${rows.map((r: Row) => JSON.stringify(r)).join(',\n')}`;
        empty = false;
      }
      yield ']';
    }
    yield '\n}\n';
  }

  /** Name and content of each part: a value, rows, or pages of rows. */
  private async *sections(
    userId: number,
    sessionId?: number,
  ): AsyncGenerator<[string, unknown[] | AsyncIterable<Row[]> | Row | string]> {
    const q = sqlRunner(this.ds);
    const mine = (sql: string) => q(sql, [userId]);
    /** `sql` ends in the condition on the user; read by id, page after page. */
    const pages = async function* (sql: string, size: number, id = 'id'): AsyncGenerator<Row[]> {
      for (let after = 0; ;) {
        const rows = await q<Row & { id: number }>(`${sql} AND ${id} > ? ORDER BY ${id} LIMIT ?`, [
          userId,
          after,
          size,
        ]);
        if (rows.length) yield rows;
        if (rows.length < size) return;
        after = Number(rows[rows.length - 1].id);
      }
    };

    const [profile] = await mine(
      `SELECT id, username, email, name, language, timezone, theme,
              avatarUrl, role, isEmailConfirmed, termsAcceptedAt, createdAt
         FROM users WHERE id = ?`,
    );
    yield ['profile', { ...profile, avatarImage: await avatarImage(profile?.avatarUrl) }];

    const ownedIds = await subtreeIds(q, await ownedRootIds(q, userId), 'all');
    const owned = new Set(ownedIds);
    const created = (await createdNodeIds(q, userId)).filter((n) => !owned.has(n.id));
    const ideas = created.filter((n) => n.type === 'idea').map((n) => n.id);
    const own = new Set([...ownedIds, ...ideas]);
    const readable = this.reader(userId, own);
    const elsewhere = [...ideas, ...(await readable(created.filter((n) => n.type !== 'idea').map((n) => n.id)))].sort(
      (a, b) => a - b,
    );
    const byIds = async function* (ids: number[], read: (part: number[]) => Promise<Row[]>, size: number) {
      for (const part of parts(ids, size)) yield await read(part);
    };
    yield ['ownedProjectsAndTasks', byIds(ownedIds, (part) => rowsByIds(q, part), LONG)];
    yield ['tasksCreatedInOtherProjects', byIds(elsewhere, (part) => rowsByIds(q, part), LONG)];
    const perNode = (sql: (list: string) => string) =>
      byIds([...ownedIds, ...elsewhere], (part) => q(sql(marks(part.length)), part), SHORT);
    yield [
      'checklistItems',
      perNode(
        (list) => `SELECT id, nodeId, title, done, position, doneAt, createdAt FROM checklist_items
          WHERE nodeId IN (${list}) ORDER BY nodeId, position, id`,
      ),
    ];
    yield [
      'kanbanBuckets',
      byIds(
        ownedIds,
        (part) =>
          q(
            `SELECT id, projectId, title, status, position FROM kanban_buckets
              WHERE projectId IN (${marks(part.length)}) ORDER BY projectId, position, id`,
            part,
          ),
        SHORT,
      ),
    ];
    yield [
      'taskLabels',
      perNode((list) => `SELECT nodeId, labelId FROM task_labels WHERE nodeId IN (${list}) ORDER BY nodeId, labelId`),
    ];
    yield ['assignedTasks', this.assigned(q, userId, readable)];
    yield ['textHistory', this.history(pages, readable)];

    yield ['documents', this.documents(q, userId, own, readable)];
    yield ['documentHistory', this.documentHistory(q, userId, readable)];

    yield ['comments', pages('SELECT id, content, nodeId, createdAt, editedAt FROM comments WHERE authorId = ?', LONG)];
    yield [
      'attachments',
      pages('SELECT id, filename, size, nodeId, createdAt FROM attachments WHERE uploaderId = ?', SHORT),
    ];
    yield ['labels', await mine('SELECT id, title, color, createdAt FROM labels WHERE createdBy = ?')];
    yield [
      'savedFilters',
      (await mine('SELECT id, name, description, filters, createdAt FROM saved_filters WHERE userId = ?')).map((f) => ({
        ...f,
        filters: parseJson(f.filters),
      })),
    ];
    yield [
      'templates',
      parsed(pages('SELECT id, name, description, kind, data, createdAt FROM templates WHERE userId = ?', 1), 'data'),
    ];
    yield ['teamsOwned', await mine('SELECT id, name, description, createdAt FROM teams WHERE ownerId = ?')];
    yield [
      'teamMemberships',
      await mine(
        `SELECT t.id AS teamId, t.name AS teamName, m.role, m.createdAt
           FROM team_members m JOIN teams t ON t.id = m.teamId WHERE m.userId = ?`,
      ),
    ];
    yield ['sharedProjectsWithMe', await mine('SELECT projectId, permission FROM project_users WHERE userId = ?')];
    yield [
      'reactions',
      pages('SELECT id, entityType, entityId, reaction, createdAt FROM reactions WHERE userId = ?', SHORT),
    ];
    yield [
      'notifications',
      pages('SELECT id, type, message, `read`, createdAt FROM notifications WHERE userId = ?', SHORT),
    ];
    yield [
      'activity',
      parsed(
        // The other end of a link may be something the user cannot open.
        pages(
          `SELECT id, createdAt, action, nodeType, nodeId, nodeTitle, projectId, apiTokenName AS apiToken,
                  IF(action LIKE '%.relation_changed', NULL, changes) AS changes
             FROM activities WHERE actorId = ?`,
          SHORT,
        ),
        'changes',
      ),
    ];
    const webhooks = async (column: 'userId' | 'createdBy') =>
      (
        await mine(
          `SELECT id, url, event, active, projectId, createdAt FROM webhook WHERE ${column} = ?${column === 'createdBy' ? ' AND projectId IS NOT NULL' : ''}`,
        )
      ).map((w) => ({ ...w, url: secretBox().decrypt(w.url as string, 'webhook.url') }));
    yield ['webhooks', await webhooks('userId')];
    yield ['projectWebhooks', await webhooks('createdBy')];
    yield [
      'notificationChannels',
      await mine('SELECT pluginKey AS plugin, enabled, types, createdAt FROM user_plugin_settings WHERE userId = ?'),
    ];
    yield [
      'apiTokens',
      await mine('SELECT id, name, tokenPrefix, expiresAt, lastUsedAt, createdAt FROM api_tokens WHERE userId = ?'),
    ];
    yield [
      'agentRequests',
      pages(
        'SELECT id, apiTokenName AS apiToken, kind, status, createdAt FROM agent_proposals WHERE userId = ?',
        SHORT,
      ),
    ];
    const sessions = await mine(
      'SELECT id, userAgent, ipAddress, createdAt, lastUsedAt, expiresAt FROM user_sessions WHERE userId = ?',
    );
    // The demo's accounts are shared: the other sessions are other visitors' addresses and browsers.
    yield ['sessions', isDemoMode() ? sessions.filter((s) => Number(s.id) === sessionId) : sessions];
    yield [
      'calendarLinks',
      await mine(
        'SELECT id, name, projectId, tokenPrefix, lastUsedAt, suspendedAt, createdAt FROM calendar_feeds WHERE userId = ?',
      ),
    ];
    yield [
      'publicShareLinks',
      await mine(
        'SELECT id, nodeId, tokenPrefix, expiresAt, lastUsedAt, createdAt FROM share_links WHERE createdBy = ?',
      ),
    ];
    yield [
      'linkedSignIns',
      await mine(
        `SELECT p.name AS provider, i.subject, i.email, i.lastLoginAt, i.createdAt
           FROM user_identities i JOIN oidc_providers p ON p.id = i.providerId WHERE i.userId = ?`,
      ),
    ];
    yield ['telegram', await mine('SELECT chatId, label, createdAt FROM telegram_links WHERE userId = ?')];
    yield [
      'reminders',
      pages(
        'SELECT id, nodeId, reminderDate, daysBefore, atTime, sentAt, createdAt FROM task_reminders WHERE createdBy = ?',
        SHORT,
      ),
    ];
    yield [
      'note',
      'Passwords, token hashes, webhook secrets and notification channel settings are not exported. Attachment files are not included, only their metadata. Tasks in projects you can no longer open are left out.',
    ];
  }

  /** Those of the nodes the user can open now (or that are their own, also in the trash). Remembers its answers. */
  private reader(userId: number, own: Set<number>): (ids: number[]) => Promise<number[]> {
    const known = new Map<number, boolean>();
    return async (ids) => {
      const asked = [...new Set(ids)].filter((id) => !own.has(id) && !known.has(id));
      for (const part of parts(asked, SHORT)) {
        for (const [id, level] of await this.access.levels(userId, part)) known.set(id, level >= Access.READ);
      }
      return ids.filter((id) => own.has(id) || known.get(id));
    };
  }

  private async *assigned(q: SqlRunner, userId: number, readable: (ids: number[]) => Promise<number[]>) {
    const rows = await q<{ nodeId: number }>('SELECT nodeId FROM task_assignees WHERE userId = ? ORDER BY nodeId', [
      userId,
    ]);
    for (const part of parts(rows, SHORT)) {
      const ids = await readable(part.map((r) => Number(r.nodeId)));
      if (ids.length) yield (await nodeTitles(q, ids)) as unknown as Row[];
    }
  }

  /**
   * Every document of the user's own items (also deleted ones), and those they wrote or changed elsewhere, as long as
   * they can open the item.
   */
  private async *documents(
    q: SqlRunner,
    userId: number,
    own: Set<number>,
    readable: (ids: number[]) => Promise<number[]>,
  ): AsyncGenerator<Row[]> {
    const fields = 'id, nodeId, title, content, `order`, version, deletedAt, createdAt, updatedAt';
    for (const part of parts([...own], SHORT)) {
      const ids = await q<{ id: number }>(
        `SELECT id FROM documents WHERE nodeId IN (${marks(part.length)}) ORDER BY id`,
        part,
      );
      for (const { id } of ids) yield await q(`SELECT ${fields} FROM documents WHERE id = ?`, [id]);
    }
    const written = await q<{ id: number; nodeId: number }>(
      `SELECT id, nodeId FROM documents WHERE createdBy = ? AND deletedAt IS NULL
       UNION SELECT id, nodeId FROM documents WHERE updatedBy = ? AND deletedAt IS NULL ORDER BY id`,
      [userId, userId],
    );
    for (const part of parts(
      written.filter((d) => !own.has(Number(d.nodeId))),
      SHORT,
    )) {
      const open = new Set(await readable(part.map((d) => Number(d.nodeId))));
      for (const d of part.filter((d) => open.has(Number(d.nodeId)))) {
        yield await q(`SELECT ${fields} FROM documents WHERE id = ?`, [d.id]);
      }
    }
  }

  /** The versions of documents the user wrote. */
  private async *documentHistory(
    q: SqlRunner,
    userId: number,
    readable: (ids: number[]) => Promise<number[]>,
  ): AsyncGenerator<Row[]> {
    const rows = await q<{ id: number; nodeId: number }>(
      `SELECT r.id, d.nodeId FROM document_revisions r JOIN documents d ON d.id = r.documentId
        WHERE r.actorId = ? ORDER BY r.id`,
      [userId],
    );
    for (const part of parts(rows, SHORT)) {
      const open = new Set(await readable(part.map((r) => Number(r.nodeId))));
      for (const r of part.filter((r) => open.has(Number(r.nodeId)))) {
        yield await q(
          'SELECT id, documentId, version, title, content, createdAt FROM document_revisions WHERE id = ?',
          [r.id],
        );
      }
    }
  }

  /** The versions of titles and descriptions the user wrote. */
  private async *history(
    pages: (sql: string, size: number) => AsyncIterable<Row[]>,
    readable: (ids: number[]) => Promise<number[]>,
  ): AsyncGenerator<Row[]> {
    for await (const rows of pages(
      'SELECT id, nodeId, title, description, createdAt FROM node_revisions WHERE actorId = ?',
      LONG,
    )) {
      const open = new Set(await readable(rows.map((r) => Number(r.nodeId))));
      yield rows.filter((r) => open.has(Number(r.nodeId)));
    }
  }
}

const isPages = (v: unknown): v is AsyncIterable<Row[]> =>
  typeof v === 'object' && v !== null && Symbol.asyncIterator in v;

async function* parsed(pages: AsyncIterable<Row[]>, column: string): AsyncGenerator<Row[]> {
  for await (const rows of pages) yield rows.map((r) => ({ ...r, [column]: parseJson(r[column]) }));
}

/** The user's picture as a `data:` address, so the document holds it whole. */
async function avatarImage(url: unknown): Promise<string | null> {
  if (typeof url !== 'string' || !url) return null;
  const file = await readFile(avatarFile(url)).catch(() => null);
  const type = file && sniffBuffer(file);
  return file && type ? `data:${type};base64,${file.toString('base64')}` : null;
}
