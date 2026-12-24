import { BadRequestException, NotFoundException } from '@nestjs/common';
import { asMock, authReq, locksGranted } from '../../../common/__tests__/test-utils';
import { runInRequest } from '../../../common/request-context';
import { Node, NodeStatus, NodeType, RepeatMode } from '../../node/node.entity';
import { KanbanBucket } from '../../kanban-bucket/kanban-bucket.entity';
import { TaskLabel } from '../../task-label/task-label.entity';
import { Label } from '../../label/label.entity';
import { TaskRelation, RelationKind } from '../../task-relation/task-relation.entity';
import { TaskReminder } from '../../task-reminder/task-reminder.entity';
import { TaskAssignee } from '../../task-assignee/task-assignee.entity';
import { TemplateService } from '../template.service';
import { TemplateController } from '../template.controller';
import type { Template } from '../template.entity';
import { BUILTIN_TEMPLATES } from '../template.builtins';
import {
  MAX_LABELS_PER_NODE,
  MAX_NEW_LABELS,
  MAX_TEMPLATES_PER_USER,
  TEMPLATE_WRONG_PARENT,
  type TemplateTree,
} from '../template.types';

import { Comment } from '../../comment/comment.entity';
import { ChecklistItem } from '../../checklist-item/checklist-item.entity';
import { walk } from '../template-tree';

type Row = Record<string, unknown>;

const same = (a: unknown, b: unknown) => String(a).localeCompare(String(b), 'en', { sensitivity: 'base' }) === 0;

/** An in-memory stand-in for the repositories `instantiate` writes through. */
function fakeDb(existingLabels: Row[] = []) {
  let nextId = 100;
  const rows = new Map<unknown, Row[]>([[Label, [...existingLabels]]]);
  const table = (entity: unknown) => {
    if (!rows.has(entity)) rows.set(entity, []);
    return rows.get(entity) as Row[];
  };
  const repo = (entity: unknown) => ({
    create: (x: Row) => ({ ...x }),
    save: jest.fn(async (x: Row | Row[]) => {
      const list = Array.isArray(x) ? x : [x];
      const saved = list.map((r) => ({ id: nextId++, ...r }));
      table(entity).push(...saved);
      return Array.isArray(x) ? saved : saved[0];
    }),
    insert: jest.fn(async (x: Row[]) => {
      table(entity).push(...x);
    }),
    find: jest.fn(async ({ where }: { where: Row }) =>
      'builtinKey' in where
        ? table(entity).filter((r) => r.builtinKey)
        : table(entity).filter((r) => r.createdBy === where.createdBy),
    ),
    // As the database compares names: neither case nor accents matter.
    findOne: jest.fn(
      async ({ where }: { where: Row }) =>
        table(entity).find((r) => r.createdBy === where.createdBy && same(r.title, where.title)) ?? null,
    ),
  });
  const repos = new Map<unknown, ReturnType<typeof repo>>();
  const manager = {
    query: locksGranted(),
    getRepository: (entity: unknown) => {
      if (!repos.has(entity)) repos.set(entity, repo(entity));
      return repos.get(entity);
    },
  };
  const ds = {
    query: jest.fn(async () => [{ language: 'cs', timezone: 'Europe/Prague' }]),
    transaction: jest.fn(async (_level: string, fn: (m: object) => unknown) => fn(manager)),
    manager,
  };
  return { ds, rows: (entity: unknown) => table(entity) };
}

function build(existingLabels: Row[] = []) {
  const db = fakeDb(existingLabels);
  const nodes = {
    announceCreated: jest.fn(),
    findTree: jest.fn(),
    findById: jest.fn(),
    subprojectOwner: jest.fn(async () => 77),
    assertSubprojectsFit: jest.fn(async () => undefined),
  };
  const translator = { t: jest.fn((lang: string, key: string) => `${lang}:${key}`) };
  const templateRepo = {
    countBy: jest.fn(async () => 0),
    findOneBy: jest.fn(async (): Promise<Template | null> => null),
    find: jest.fn(async () => []),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 1, ...x })),
    delete: jest.fn(),
  };
  const svc = new TemplateService(asMock(templateRepo), asMock(db.ds), asMock(nodes), asMock(translator));
  return { svc, db, nodes, templateRepo };
}

const projectTree: TemplateTree = {
  version: 1,
  kind: 'project',
  root: {
    type: 'project',
    title: 'Launch',
    description: null,
    priority: null,
    buckets: [
      { title: 'Backlog', status: NodeStatus.OPEN, limit: null },
      { title: 'Next', status: NodeStatus.OPEN, limit: null },
      { title: 'Doing', status: NodeStatus.IN_PROGRESS, limit: 2 },
      { title: 'Done', status: NodeStatus.DONE, limit: null },
    ],
    labels: [],
    reminders: [],
    children: [
      {
        type: 'task',
        title: 'Design',
        description: 'd',
        priority: 2,
        bucket: 1,
        due: { day: 3, time: '17:00' },
        labels: [
          { title: 'ux', color: '#f00' },
          { title: 'new', color: null },
        ],
        reminders: [{ daysBefore: 1, atTime: '08:00' }],
        children: [
          {
            type: 'task',
            title: 'Sketch',
            description: null,
            priority: null,
            labels: [{ title: 'ux', color: '#f00' }],
            reminders: [],
            children: [],
          },
        ],
      },
      {
        type: 'task',
        title: 'Ship',
        description: null,
        priority: null,
        due: { day: 0, time: '09:00' },
        repeatMode: RepeatMode.DEFAULT,
        repeatAfter: 1,
        labels: [],
        reminders: [],
        children: [],
      },
    ],
  },
  relations: [{ from: 1, to: 3, kind: RelationKind.BLOCKS }],
};

describe('TemplateService.instantiate', () => {
  it('creates the whole subtree in one transaction and announces only its root', async () => {
    const { svc, db, nodes } = build([{ id: 7, title: 'ux', createdBy: 5 }]);
    const root = await svc.instantiate(projectTree, 5, { name: 'My launch', startDate: '2027-01-04' });

    expect(db.ds.transaction).toHaveBeenCalledTimes(1);
    const created = db.rows(Node);
    expect(created.map((n) => [n.type, n.name ?? n.title])).toEqual([
      [NodeType.PROJECT, 'My launch'],
      [NodeType.TASK, 'Design'],
      [NodeType.TASK, 'Sketch'],
      [NodeType.TASK, 'Ship'],
    ]);
    const [project, design, sketch, ship] = created;
    expect(project).toMatchObject({ ownerId: 5, parentId: null });
    expect(design).toMatchObject({ parentId: project.id, status: NodeStatus.OPEN, createdBy: 5, priority: 2 });
    expect(sketch.parentId).toBe(design.id);
    // Day 3 after 2027-01-04; without `dueTimed` a whole day.
    expect((design.dueDate as Date).toISOString()).toBe('2027-01-07T12:00:00.000Z');
    expect(ship).toMatchObject({ repeatMode: RepeatMode.DEFAULT, repeatAfter: 1 });

    // The template's columns, and the task in the second open one.
    const buckets = db.rows(KanbanBucket);
    expect(buckets.map((b) => b.title)).toEqual(['Backlog', 'Next', 'Doing', 'Done']);
    expect(design.bucketId).toBe(buckets[1].id);

    // Every task is assigned to its creator.
    expect(db.rows(TaskAssignee)).toHaveLength(3);

    // The user's existing "ux" label is reused, "new" is created for them.
    const labels = db.rows(Label);
    expect(labels.map((l) => l.title).sort()).toEqual(['new', 'ux']);
    expect(labels.find((l) => l.title === 'new')).toMatchObject({ createdBy: 5 });
    const links = db.rows(TaskLabel) as { node: { id: number }; label: { id: number } }[];
    expect(links.filter((l) => l.label.id === 7).map((l) => l.node.id)).toEqual([design.id, sketch.id]);

    expect(db.rows(TaskRelation)).toEqual([
      { node: { id: design.id }, relatedNode: { id: ship.id }, kind: RelationKind.BLOCKS },
    ]);
    const [reminder] = db.rows(TaskReminder);
    expect(reminder).toMatchObject({ node: { id: design.id }, daysBefore: 1, atTime: '08:00', createdBy: 5 });
    expect((reminder.reminderDate as Date).toISOString()).toBe('2027-01-06T07:00:00.000Z');

    expect(nodes.announceCreated).toHaveBeenCalledTimes(1);
    expect(nodes.announceCreated).toHaveBeenCalledWith(root, 5, 4);
    expect(root).toBe(project);
  });

  it('refuses an API token that has fewer changes left than there is to create, and creates nothing', async () => {
    const { svc, db, nodes } = build();
    const user = { ...authReq(5).user, viaApiToken: true, apiTokenChangesLeft: 3 };
    await runInRequest({ user }, () =>
      expect(svc.instantiate(projectTree, 5, { imported: true })).rejects.toThrow('only 3 more changes'),
    );
    expect(db.ds.transaction).not.toHaveBeenCalled();
    expect(nodes.announceCreated).not.toHaveBeenCalled();
    await runInRequest({ user: { ...user, apiTokenChangesLeft: 4 } }, () => svc.instantiate(projectTree, 5, {}));
    expect(nodes.announceCreated).toHaveBeenCalledTimes(1);
  });

  it('a project without the template columns gets the default ones, in the user’s language', async () => {
    const { svc, db } = build();
    const tree = BUILTIN_TEMPLATES.find((b) => b.key === 'simple-project')?.tree as TemplateTree;
    await svc.instantiate(tree, 5, {});
    expect(db.rows(KanbanBucket).map((b) => b.title)).toEqual([
      'cs:kanban.default.open',
      'cs:kanban.default.in_progress',
      'cs:kanban.default.done',
    ]);
  });

  it('a task template goes under the chosen parent', async () => {
    const { svc, db } = build();
    const tree: TemplateTree = { ...projectTree, kind: 'task', root: projectTree.root.children[0], relations: [] };
    await svc.instantiate(tree, 5, { parentId: 42 });
    expect(db.rows(Node)[0]).toMatchObject({ type: NodeType.TASK, parentId: 42, title: 'Design' });
  });

  it("projects made under someone else's project belong to its owner", async () => {
    const { svc, db } = build();
    await svc.instantiate(projectTree, 5, { parentId: 42 });
    await svc.instantiate(projectTree, 5, {});
    const owners = db
      .rows(Node)
      .filter((n) => n.type === NodeType.PROJECT)
      .map((n) => n.ownerId);
    expect([owners[0], owners.at(-1)]).toEqual([77, 5]);
  });

  it('a timed date stays timed, a whole day stays a whole day', async () => {
    const { svc, db } = build();
    const tree: TemplateTree = {
      ...projectTree,
      relations: [],
      root: {
        ...projectTree.root,
        children: [{ ...projectTree.root.children[1], dueTimed: true }, { ...projectTree.root.children[1] }],
      },
    };
    await svc.instantiate(tree, 5, { startDate: '2027-01-04' });
    expect(
      db
        .rows(Node)
        .slice(1)
        .map((r) => r.dueHasTime),
    ).toEqual([true, false]);
  });

  it('a template resets status and progress and adds no comments; an import keeps them', async () => {
    const tree: TemplateTree = {
      ...projectTree,
      relations: [],
      root: {
        ...projectTree.root,
        children: [
          {
            type: 'task',
            title: 'Done already',
            description: null,
            priority: null,
            labels: [],
            reminders: [],
            children: [],
            status: NodeStatus.DONE,
            percentDone: 100,
            comments: ['from trello'],
          },
        ],
      },
    };
    const plain = build();
    await plain.svc.instantiate(tree, 5, {});
    expect(plain.db.rows(Node)[1]).toMatchObject({ status: NodeStatus.OPEN });
    expect(plain.db.rows(Node)[1].percentDone).toBeUndefined();
    expect(plain.db.rows(Comment)).toEqual([]);

    const imported = build();
    await imported.svc.instantiate(tree, 5, { imported: true });
    expect(imported.db.rows(Node)[1]).toMatchObject({ status: NodeStatus.DONE, percentDone: 100 });
    expect(imported.db.rows(Comment)).toEqual([
      { content: 'from trello', node: { id: imported.db.rows(Node)[1].id }, author: { id: 5 } },
    ]);
  });

  it('a label that differs only by case or accents is the same one', async () => {
    const { svc, db } = build([{ id: 7, title: 'Zahrada', createdBy: 5 }]);
    const tree = structuredClone(projectTree);
    tree.root.children[0].labels = [{ title: 'zahrada', color: null }];
    tree.root.children[0].children[0].labels = [{ title: 'Kavárna', color: null }];
    tree.root.children[1].labels = [
      { title: 'kavarna', color: null },
      { title: 'Kavárna', color: null },
    ];
    await svc.instantiate(tree, 5, {});
    expect(db.rows(Label).map((l) => l.title)).toEqual(['Zahrada', 'Kavárna']);
    const links = db.rows(TaskLabel) as { node: { id: number }; label: { id: number } }[];
    expect(links).toHaveLength(3); // the last task has the label once
  });

  it('a subproject from a template respects the deadline of its parent', async () => {
    const { svc, nodes, db } = build();
    const tree = structuredClone(projectTree);
    tree.root.due = { day: 3, time: '12:00' };
    nodes.assertSubprojectsFit.mockRejectedValueOnce(new BadRequestException('late'));
    await expect(svc.instantiate(tree, 5, { parentId: 9, startDate: '2027-01-04' })).rejects.toThrow('late');
    expect(nodes.assertSubprojectsFit).toHaveBeenCalledWith(
      expect.anything(),
      9,
      [{ dueDate: new Date('2027-01-07T12:00:00.000Z'), dueHasTime: false }],
      'Europe/Prague',
    );
    expect(db.rows(Node)).toHaveLength(0);
  });

  it('every built-in can be used', async () => {
    for (const b of BUILTIN_TEMPLATES) {
      const { svc, db } = build();
      await svc.instantiate(svc.builtinTree(b.key, 'en'), 5, { startDate: '2027-01-04' });
      expect(db.rows(Node).length).toBe(walk(b.tree).length);
    }
  });

  it('creates a checklist task with its items, unticked and in order', async () => {
    const { svc, db } = build();
    await svc.instantiate(svc.builtinTree('daily-checklist', 'en'), 5, { startDate: '2027-01-04' });
    const [task] = db.rows(Node);
    expect(task).toMatchObject({ type: NodeType.TASK, isChecklist: true, repeatAfter: 1 });
    const items = db.rows(ChecklistItem);
    expect(items).toHaveLength(5);
    expect(items[0]).toMatchObject({ nodeId: task.id, title: 'en:template.checklist.water', position: 1, done: false });
  });

  it('does not make a project a checklist, and reads a version 1 tree without checklists', async () => {
    const { svc, db } = build();
    await svc.instantiate(projectTree, 5, {});
    expect(db.rows(Node).every((r) => r.isChecklist === false)).toBe(true);
    expect(db.rows(ChecklistItem)).toEqual([]);
  });
});

describe('TemplateService ownership', () => {
  it('another user’s template is not found', async () => {
    const { svc, templateRepo } = build();
    await expect(svc.detail(1, 5)).rejects.toThrow(NotFoundException);
    expect(templateRepo.findOneBy).toHaveBeenCalledWith({ id: 1, userId: 5 });
    await expect(svc.remove(1, 5)).rejects.toThrow(NotFoundException);
    expect(templateRepo.delete).not.toHaveBeenCalled();
  });

  it('refuses a template beyond the per-user limit', async () => {
    const { svc, templateRepo } = build();
    templateRepo.countBy.mockResolvedValue(MAX_TEMPLATES_PER_USER);
    await expect(svc.create(5, 1, 'x')).rejects.toThrow(BadRequestException);
  });

  it('an unknown built-in is not found', () => {
    const { svc } = build();
    expect(() => svc.builtinTree('nope', 'en')).toThrow(NotFoundException);
  });
});

describe('TemplateController', () => {
  function controller() {
    const templates = {
      findOwn: jest.fn(async () => ({ data: projectTree })),
      instantiate: jest.fn(async () => ({ id: 1 })),
      create: jest.fn(async () => ({ id: 3 })),
      detail: jest.fn(async () => ({ id: 3 })),
    };
    const access = { assertCanCopy: jest.fn(), assertCanUseAsParent: jest.fn() };
    const nodes = { findById: jest.fn() };
    const ctl = new TemplateController(asMock(templates), asMock(access), asMock(nodes));
    const req = authReq(5);
    return { ctl, templates, access, nodes, req };
  }

  it('saving needs the right to copy the source', async () => {
    const { ctl, access, templates, req } = controller();
    access.assertCanCopy.mockRejectedValue(new NotFoundException());
    await expect(ctl.create({ nodeId: 9, name: 'T' }, req)).rejects.toThrow(NotFoundException);
    expect(templates.create).not.toHaveBeenCalled();
  });

  it('using one under a parent needs write access there', async () => {
    const { ctl, access, templates, req } = controller();
    access.assertCanUseAsParent.mockRejectedValue(new NotFoundException());
    await expect(ctl.useOwn(1, { parentId: 9 }, req)).rejects.toThrow(NotFoundException);
    expect(templates.instantiate).not.toHaveBeenCalled();
  });

  it('a project template only goes under a project', async () => {
    const { ctl, nodes, templates, req } = controller();
    nodes.findById.mockResolvedValue({ id: 9, type: NodeType.TASK });
    await expect(ctl.useOwn(1, { parentId: 9 }, req)).rejects.toThrow(TEMPLATE_WRONG_PARENT);
    nodes.findById.mockResolvedValue({ id: 9, type: NodeType.PROJECT });
    await ctl.useOwn(1, { parentId: 9 }, req);
    expect(templates.instantiate).toHaveBeenCalledWith(projectTree, 5, {
      name: undefined,
      parentId: 9,
      startDate: undefined,
    });
  });
  describe('built-in labels', () => {
    const builtins: Row[] = [
      { id: 1, builtinKey: 'urgent', title: 'Urgent', color: '#ef4444' },
      { id: 2, builtinKey: 'bug', title: 'Bug', color: '#e11d48' },
    ];
    const taskWith = (labels: TemplateTree['root']['labels']): TemplateTree => ({
      version: 1,
      kind: 'task',
      root: {
        type: 'task',
        title: 'T',
        description: null,
        priority: null,
        labels,
        reminders: [],
        children: [],
      },
      relations: [],
    });
    const linked = (db: ReturnType<typeof build>['db']) =>
      (db.rows(TaskLabel) as { label: { id: number } }[]).map((l) => l.label.id).sort();

    it('attaches a built-in by key and by its title in any language, and creates no personal copy', async () => {
      const { svc, db } = build([...builtins]);
      await svc.instantiate(
        taskWith([
          { title: 'Urgent', color: null, builtinKey: 'urgent' },
          { title: 'urgent', color: null },
          { title: 'cs:label.builtin.bug', color: null },
        ]),
        5,
        { imported: true },
      );
      expect(linked(db)).toEqual([1, 2]);
      expect(db.rows(Label).filter((l) => l.createdBy === 5)).toEqual([]);
    });

    it('creates at most MAX_NEW_LABELS new labels per use, and links at most MAX_LABELS_PER_NODE per task', async () => {
      const { svc, db } = build([...builtins]);
      const tree = taskWith(Array.from({ length: 30 }, (_, i) => ({ title: `a${i}`, color: null })));
      tree.root.children = Array.from({ length: 10 }, (_, n) => ({
        ...taskWith(Array.from({ length: 30 }, (_, i) => ({ title: `t${n}-${i}`, color: null }))).root,
      }));
      await svc.instantiate(tree, 5, { imported: true });
      expect(db.rows(Label).filter((l) => l.createdBy === 5)).toHaveLength(MAX_NEW_LABELS);
      const perNode = new Map<number, number>();
      for (const l of db.rows(TaskLabel) as { node: { id: number } }[])
        perNode.set(l.node.id, (perNode.get(l.node.id) ?? 0) + 1);
      expect(Math.max(...perNode.values())).toBeLessThanOrEqual(MAX_LABELS_PER_NODE);
    });

    it("prefers the user's own label of the same name over a built-in", async () => {
      const { svc, db } = build([...builtins, { id: 7, title: 'Bug', color: '#000', createdBy: 5 }]);
      await svc.instantiate(taskWith([{ title: 'Bug', color: null }]), 5, { imported: true });
      expect(linked(db)).toEqual([7]);
    });
  });
});
