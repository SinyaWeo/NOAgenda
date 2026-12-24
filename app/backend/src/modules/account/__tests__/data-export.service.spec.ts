import { PassThrough } from 'stream';
import { text } from 'stream/consumers';
import type { DataSource } from 'typeorm';
import { asMock, onDemo } from '../../../common/__tests__/test-utils';
import { Access, type NodeAccessService } from '../../node/node-access.service';
import { DataExportService, EXPORT_RUNNING } from '../data-export.service';

type Row = Record<string, unknown>;
type ExportShape = Record<string, unknown> & {
  profile: Row;
  ownedProjectsAndTasks: Row[];
  tasksCreatedInOtherProjects: Row[];
  savedFilters: { filters: unknown }[];
  note: string;
};

/** `readable`: ids of other people's nodes the user can still open. */
function build(handler: (sql: string, params: unknown[]) => Row[] | undefined = () => undefined, readable = [77]) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return handler(sql, params) ?? [];
  });
  const levels = jest.fn(
    async (_user: number, ids: number[]) =>
      new Map(ids.map((id) => [id, readable.includes(id) ? Access.READ : Access.NONE])),
  );
  const svc = new DataExportService(asMock<DataSource>({ query }), asMock<NodeAccessService>({ levels }));
  const exportData = async (userId: number): Promise<ExportShape> => {
    const out = new PassThrough();
    const [json] = await Promise.all([text(out), svc.write(userId, out, () => undefined)]);
    return JSON.parse(json) as ExportShape;
  };
  return { svc: { exportData }, service: svc, calls };
}

describe('exportData', () => {
  it('includes calendar links, public links, linked sign-ins, Telegram and reminders of the user', async () => {
    const tables = ['calendar_feeds', 'share_links', 'user_identities', 'telegram_links', 'task_reminders'];
    const { svc, calls } = build((sql) => {
      const table = tables.find((name) => sql.includes(`FROM ${name}`));
      return table ? [{ table }] : undefined;
    });
    const out = await svc.exportData(3);
    expect(out).toMatchObject({
      calendarLinks: [{ table: tables[0] }],
      publicShareLinks: [{ table: tables[1] }],
      linkedSignIns: [{ table: tables[2] }],
      telegram: [{ table: tables[3] }],
      reminders: [{ table: tables[4] }],
    });
    for (const name of tables) expect(calls.find((c) => c.sql.includes(`FROM ${name}`))!.params[0]).toBe(3);
  });

  it('exports the user data scoped by id, parses filters JSON and omits secrets', async () => {
    const { svc, calls } = build((sql, params) => {
      if (sql.includes('FROM users WHERE id')) return [{ id: 3, username: 'ann' }];
      if (sql.includes("type = 'project'")) return [{ id: 10 }];
      if (sql.startsWith('SELECT * FROM nodes WHERE id IN')) return (params as number[]).map((id) => ({ id }));
      if (sql.startsWith('SELECT id, type FROM nodes WHERE createdBy'))
        return [10, 77].map((id) => ({ id, type: 'task' }));
      if (sql.includes('FROM saved_filters'))
        return [
          { id: 1, filters: '{"a":1}' },
          { id: 2, filters: 'not json' },
        ];
      return undefined;
    });
    const out = await svc.exportData(3);
    expect(out.format).toBe('noagenda-export-v1');
    expect(out.profile).toEqual({ id: 3, username: 'ann', avatarImage: null });
    expect(out.ownedProjectsAndTasks).toEqual([{ id: 10 }]);
    expect(out.tasksCreatedInOtherProjects).toEqual([{ id: 77 }]);
    expect(out.savedFilters[0].filters).toEqual({ a: 1 });
    expect(out.savedFilters[1].filters).toBe('not json');
    const sqls = calls.map((c) => c.sql).join('\n');
    expect(sqls).not.toMatch(/password/i);
    expect(sqls).not.toMatch(/\btoken\b|tokenHash|secret/);
    expect(calls.find((c) => c.sql.includes('FROM api_tokens'))!.params).toEqual([3]);
    expect(out.note).toMatch(/not exported/);
    for (const k of ['apiTokens', 'sessions', 'webhooks', 'notifications', 'comments']) expect(out[k]).toEqual([]);
  });

  it('every query is parameterised with the user id or node ids', async () => {
    const { svc, calls } = build();
    await svc.exportData(3);
    for (const c of calls) expect(c.params.length).toBeGreaterThan(0);
  });

  it('reads long tables page after page, and is one valid document', async () => {
    const { svc, calls } = build((sql, params) => {
      if (!sql.includes('FROM comments')) return undefined;
      const after = Number(params[1]);
      return after < 200 ? Array.from({ length: 100 }, (_, i) => ({ id: after + i + 1, content: 'x' })) : [{ id: 201 }];
    });
    const out = await svc.exportData(3);
    expect((out.comments as Row[]).map((c) => c.id)).toEqual(Array.from({ length: 201 }, (_, i) => i + 1));
    expect(calls.filter((c) => c.sql.includes('FROM comments')).map((c) => c.params[1])).toEqual([0, 100, 200]);
  });

  it('leaves out what the user can no longer open, and keeps their ideas', async () => {
    const { svc } = build((sql, params) => {
      if (sql.startsWith('SELECT id, type FROM nodes WHERE createdBy'))
        return [
          { id: 77, type: 'task' },
          { id: 78, type: 'task' },
          { id: 79, type: 'idea' },
        ];
      if (sql.startsWith('SELECT * FROM nodes WHERE id IN')) return (params as number[]).map((id) => ({ id }));
      if (sql.includes('FROM node_revisions') && params[1] === 0) return [77, 78, 79].map((id) => ({ id, nodeId: id }));
      return undefined;
    });
    const out = await svc.exportData(3);
    expect(out.tasksCreatedInOtherProjects.map((n) => n.id)).toEqual([77, 79]);
    expect((out.textHistory as Row[]).map((r) => r.nodeId)).toEqual([77, 79]);
  });

  it('one at a time per user; after a failure or an aborted download the next one can start', async () => {
    const { service } = build();
    const stalled = new PassThrough({ highWaterMark: 1 });
    const first = service.write(3, stalled, () => undefined);
    await expect(service.write(3, new PassThrough(), () => undefined)).rejects.toThrow(EXPORT_RUNNING);
    const other = new PassThrough();
    await Promise.all([text(other), service.write(4, other, () => undefined)]);
    stalled.destroy();
    await first;
    const again = new PassThrough();
    await Promise.all([text(again), service.write(3, again, () => undefined)]);
  });

  it("on the demo lists only the caller's own session, elsewhere all of them", async () => {
    const { service } = build((sql) => (sql.includes('FROM user_sessions') ? [{ id: 5 }, { id: 6 }] : undefined));
    const sessions = async () => {
      const out = new PassThrough();
      const [json] = await Promise.all([text(out), service.write(3, out, () => undefined, 6)]);
      return (JSON.parse(json) as ExportShape).sessions;
    };
    expect(await sessions()).toEqual([{ id: 5 }, { id: 6 }]);
    expect(await onDemo(sessions)).toEqual([{ id: 6 }]);
  });
});
