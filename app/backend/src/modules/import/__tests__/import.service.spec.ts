import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { NodeType } from '../../node/node.entity';
import type { NodeAccessService } from '../../node/node-access.service';
import type { NodeService } from '../../node/node.service';
import type { TemplateService } from '../../template/template.service';
import type { Translator } from '../../../i18n/translator.service';
import { ImportService } from '../import.service';
import { asMock } from '../../../common/__tests__/test-utils';

const CSV = 'title,due\nFirst,2026-12-05\nSecond,2026-12-07\n';

function build(parent: { type: NodeType } | null = null) {
  const templates = {
    userSettings: jest.fn(async () => ({ language: 'en', timeZone: 'Europe/Prague' })),
    instantiate: jest.fn(async (_tree: unknown, _user: number, opts: { name: string }) => ({
      id: 77,
      name: opts.name,
    })),
  };
  const translator = { t: jest.fn((_l: string, key: string) => `t:${key}`) };
  const access = { assertCanUseAsParent: jest.fn(async () => undefined) };
  const nodes = { findById: jest.fn(async () => parent) };
  const svc = new ImportService(
    asMock<TemplateService>(templates),
    asMock<Translator>(translator),
    asMock<NodeAccessService>(access),
    asMock<NodeService>(nodes),
  );
  return { svc, templates, access };
}

describe('ImportService', () => {
  it('creates the project as an import, dates anchored on the earliest one', async () => {
    const { svc, templates } = build();
    const res = await svc.run('csv', Buffer.from(CSV), 3, { fileName: 'groceries.csv' });
    expect(res).toEqual({
      id: 77,
      name: 'groceries',
      projects: 1,
      tasks: 2,
      source: 'csv',
      detected: false,
      encoding: 'utf-8',
      skipped: {},
    });
    const [tree, user, opts] = templates.instantiate.mock.calls[0];
    expect(user).toBe(3);
    expect(opts).toMatchObject({ imported: true, parentId: null, startDate: '2026-12-05', name: 'groceries' });
    expect((tree as { root: { children: unknown[] } }).root.children).toHaveLength(2);
  });

  it('prefers the given name, then the export title, then the file name', async () => {
    const { svc, templates } = build();
    await svc.run('csv', Buffer.from(CSV), 3, { name: '  Mine ', fileName: 'x.csv' });
    expect(templates.instantiate.mock.calls[0][2]).toMatchObject({ name: 'Mine' });
    await svc.run(
      'trello',
      Buffer.from(
        JSON.stringify({ name: 'Board', lists: [{ id: 'l', name: 'A' }], cards: [{ name: 'c', idList: 'l' }] }),
      ),
      3,
      {
        fileName: 'x.json',
      },
    );
    expect(templates.instantiate.mock.calls[1][2]).toMatchObject({ name: 'Board' });
    await svc.run('csv', Buffer.from(CSV), 3, {});
    expect(templates.instantiate.mock.calls[2][2]).toMatchObject({ name: 't:template.import.defaultName' });
  });

  it('checks the target: write access, and it must be a project', async () => {
    const denied = build({ type: NodeType.PROJECT });
    denied.access.assertCanUseAsParent.mockRejectedValueOnce(new ForbiddenException());
    await expect(denied.svc.run('csv', Buffer.from(CSV), 3, { parentId: 5 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(denied.templates.instantiate).not.toHaveBeenCalled();

    const task = build({ type: NodeType.TASK });
    await expect(task.svc.run('csv', Buffer.from(CSV), 3, { parentId: 5 })).rejects.toThrow(
      'only be placed in a project',
    );

    const ok = build({ type: NodeType.PROJECT });
    await ok.svc.run('csv', Buffer.from(CSV), 3, { parentId: 5 });
    expect(ok.access.assertCanUseAsParent).toHaveBeenCalledWith(3, 5);
    expect(ok.templates.instantiate.mock.calls[0][2]).toMatchObject({ parentId: 5 });
  });

  it('rejects binary or empty files', async () => {
    const { svc } = build();
    await expect(svc.run('csv', Buffer.from([0x89, 0x50, 0x00, 0x47]), 3, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.run('csv', Buffer.from('  \n'), 3, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uses the importer the file matches, and says so', async () => {
    const { svc, templates } = build();
    const todoist = 'TYPE,CONTENT,PRIORITY,INDENT\nsection,Later,,\ntask,Plan,4,1\ntask,Sub,1,2\n';
    const res = await svc.run('csv', Buffer.from(todoist), 3, {});
    expect(res).toMatchObject({ source: 'todoist', detected: true, tasks: 2 });
    const tree = templates.instantiate.mock.calls[0][0] as { root: { children: { children: unknown[] }[] } };
    expect(tree.root.children[0].children).toHaveLength(1);
  });

  it('reports the encoding and what was left out', async () => {
    const { svc } = build();
    // "title,due\nÚklid,someday\n,2026-01-01" with a Windows-1250 "Ú".
    const bytes = Buffer.concat([
      Buffer.from('title,due\n'),
      Buffer.from([0xda]),
      Buffer.from('klid,someday\n,2026-01-01\nOK,\n'),
    ]);
    const res = await svc.run('csv', bytes, 3, {});
    expect(res).toMatchObject({ encoding: 'windows-1250', skipped: { untitled: 1, invalidDate: 1 }, tasks: 2 });
  });
});
