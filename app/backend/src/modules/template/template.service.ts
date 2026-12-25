import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository, type EntityManager } from 'typeorm';
import { Node, NodeStatus, NodeType } from '../node/node.entity';
import { BUCKET_STATUSES, NodeService } from '../node/node.service';
import { KanbanBucket } from '../kanban-bucket/kanban-bucket.entity';
import { TaskLabel } from '../task-label/task-label.entity';
import { Label } from '../label/label.entity';
import { TaskRelation, type RelationKind } from '../task-relation/task-relation.entity';
import { TaskReminder } from '../task-reminder/task-reminder.entity';
import { TaskAssignee } from '../task-assignee/task-assignee.entity';
import { Comment } from '../comment/comment.entity';
import { ChecklistItem, MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_TITLE } from '../checklist-item/checklist-item.entity';
import { SUPPORTED_LANGUAGES, Translator } from '../../i18n/translator.service';
import { assertTokenChangeRoom } from '../../common/token-change-limit';
import { chunks, sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { holdLive } from '../node/node-sql';
import { safeTimeZone, toZoned } from '../../common/zoned-time';
import { daysBeforeAt } from '../../common/whole-day';
import { Template } from './template.entity';
import { BUILTIN_TEMPLATES, builtinTemplate } from './template.builtins';
import {
  assertSize,
  buildTree,
  countTasks,
  hasDates,
  mapTexts,
  parseDay,
  plan,
  type SourceNode,
  type SnapshotInput,
} from './template-tree';
import {
  MAX_LABELS_PER_NODE,
  MAX_NEW_LABELS,
  MAX_TEMPLATES_PER_USER,
  TEMPLATE_LIMIT_REACHED,
  type TemplateBucket,
  type TemplateLabel,
  type TemplateSummary,
  type TemplateTree,
} from './template.types';

/** Imported comments per INSERT (each up to 20,000 characters). */
const COMMENTS_PER_INSERT = 100;

export interface UseOptions {
  /** Name of the new project, or title of the new task (default: the template's). */
  name?: string;
  parentId?: number | null;
  /** "YYYY-MM-DD": the day the template's earliest date lands on (default: today). */
  startDate?: string;
  /**
   * An import, not a template: keep each node's status, progress and comments, and skip the template size
   * cap (the importer applies its own limits).
   */
  imported?: boolean;
  /** Told how many of the labels were not created, when there are more new ones than one use may add. */
  onLabelsLeftOut?: (count: number) => void;
}

/** A template as `GET /templates/:id` returns it. */
export type TemplateDetail = TemplateSummary & { tree: TemplateTree };

@Injectable()
export class TemplateService {
  constructor(
    @InjectRepository(Template) private readonly repo: Repository<Template>,
    private readonly ds: DataSource,
    private readonly nodes: NodeService,
    private readonly translator: Translator,
  ) {}

  /** The user's own templates, then the built-ins, in the user's language. */
  async list(userId: number): Promise<TemplateSummary[]> {
    const { language } = await this.userSettings(userId);
    const ids = await this.repo.find({ where: { userId }, order: { name: 'ASC', id: 'ASC' }, select: { id: true } });
    // One at a time: each may hold MAX_TEMPLATE_BYTES, and only its summary is kept.
    const own: TemplateSummary[] = [];
    for (const { id } of ids) {
      const t = await this.repo.findOneBy({ id, userId });
      if (t) own.push(summary(t));
    }
    return [...BUILTIN_TEMPLATES.map((b) => this.builtinSummary(b.key, language)), ...own];
  }

  async findOwn(id: number, userId: number): Promise<Template> {
    const template = await this.repo.findOneBy({ id, userId });
    if (!template) throw new NotFoundException();
    return template;
  }

  async detail(id: number, userId: number): Promise<TemplateDetail> {
    const t = await this.findOwn(id, userId);
    return { ...summary(t), tree: t.data };
  }

  async builtinDetail(key: string, userId: number): Promise<TemplateDetail> {
    const { language } = await this.userSettings(userId);
    return { ...this.builtinSummary(key, language), tree: this.builtinTree(key, language) };
  }

  /** Save a live project or task (with everything below it) as a new template of the user's. */
  async create(userId: number, nodeId: number, name: string, description?: string | null): Promise<Template> {
    if ((await this.repo.countBy({ userId })) >= MAX_TEMPLATES_PER_USER)
      throw new BadRequestException(TEMPLATE_LIMIT_REACHED);
    const tree = await this.snapshot(nodeId, userId);
    return this.repo.save(
      this.repo.create({ userId, name, description: description || null, kind: tree.kind, data: tree }),
    );
  }

  async update(id: number, userId: number, data: { name?: string; description?: string | null }): Promise<Template> {
    const t = await this.findOwn(id, userId);
    if (data.name !== undefined) t.name = data.name;
    if (data.description !== undefined) t.description = data.description || null;
    return this.repo.save(t);
  }

  async remove(id: number, userId: number): Promise<void> {
    await this.findOwn(id, userId);
    await this.repo.delete({ id, userId });
  }

  /** The template tree of a live subtree. The caller checks read access to `nodeId`. */
  async snapshot(nodeId: number, userId: number): Promise<TemplateTree> {
    const root = await this.nodes.findTree(nodeId, { full: true });
    if (!root || (root.type !== NodeType.PROJECT && root.type !== NodeType.TASK)) throw new NotFoundException();
    const all: SourceNode[] = [];
    const collect = (n: SourceNode) => {
      all.push(n);
      for (const c of n.children ?? []) collect(c);
    };
    collect(root);
    const ids = all.map((n) => n.id);
    const projectIds = all.filter((n) => n.type === NodeType.PROJECT).map((n) => n.id);
    const m = this.ds.manager;

    const labels = new Map<number, TemplateLabel[]>();
    const labelRows: { nodeId: number; title: string; color: string | null; builtinKey: string | null }[] = [];
    for (const part of chunks(ids))
      labelRows.push(
        ...(await m
          .getRepository(TaskLabel)
          .createQueryBuilder('tl')
          .innerJoin('tl.label', 'l')
          .select('tl.nodeId', 'nodeId')
          .addSelect('l.title', 'title')
          .addSelect('l.color', 'color')
          .addSelect('l.builtinKey', 'builtinKey')
          .where('tl.nodeId IN (:...part)', { part })
          .orderBy('l.title', 'ASC')
          .getRawMany<(typeof labelRows)[number]>()),
      );
    for (const r of labelRows) {
      const list = labels.get(Number(r.nodeId)) ?? [];
      if (r.builtinKey) {
        if (!list.some((l) => l.builtinKey === r.builtinKey))
          list.push({ title: r.title, color: r.color ?? null, builtinKey: r.builtinKey });
      } else if (!list.some((l) => !l.builtinKey && l.title === r.title)) {
        list.push({ title: r.title, color: r.color ?? null });
      }
      labels.set(Number(r.nodeId), list);
    }

    const reminders = new Map<number, { daysBefore: number; atTime: string }[]>();
    const reminderRows: { nodeId: number; daysBefore: number; atTime: string }[] = [];
    for (const part of chunks(ids))
      reminderRows.push(
        ...(await m
          .getRepository(TaskReminder)
          .createQueryBuilder('r')
          .select('r.nodeId', 'nodeId')
          .addSelect('r.daysBefore', 'daysBefore')
          .addSelect('r.atTime', 'atTime')
          .where('r.nodeId IN (:...part)', { part })
          .andWhere('r.daysBefore IS NOT NULL')
          .andWhere('r.atTime IS NOT NULL')
          // Other people's reminders are theirs: they must not go off for whoever uses the template.
          .andWhere('r.createdBy = :userId', { userId })
          .getRawMany<(typeof reminderRows)[number]>()),
      );
    for (const r of reminderRows) {
      const list = reminders.get(Number(r.nodeId)) ?? [];
      if (!list.some((x) => x.daysBefore === Number(r.daysBefore) && x.atTime === r.atTime))
        list.push({ daysBefore: Number(r.daysBefore), atTime: r.atTime });
      reminders.set(Number(r.nodeId), list);
    }

    const checklists = new Map<number, string[]>();
    const checklistIds = all.filter((n) => n.type === NodeType.TASK && n.isChecklist).map((n) => n.id);
    if (checklistIds.length) {
      const rows = await m.getRepository(ChecklistItem).find({
        where: { nodeId: In(checklistIds) },
        order: { position: 'ASC', id: 'ASC' },
      });
      for (const r of rows) checklists.set(r.nodeId, [...(checklists.get(r.nodeId) ?? []), r.title]);
    }

    // `buildTree` keeps only those with both ends in the template.
    const relations: SnapshotInput['relations'] = [];
    for (const part of chunks(ids)) {
      const rows = await m
        .getRepository(TaskRelation)
        .createQueryBuilder('r')
        .select('r.nodeId', 'nodeId')
        .addSelect('r.relatedNodeId', 'relatedId')
        .addSelect('r.kind', 'kind')
        .where('r.nodeId IN (:...part)', { part })
        .getRawMany<{ nodeId: number; relatedId: number; kind: RelationKind }>();
      relations.push(...rows.map((r) => ({ nodeId: Number(r.nodeId), relatedId: Number(r.relatedId), kind: r.kind })));
    }

    const buckets = new Map<number, (TemplateBucket & { id: number })[]>();
    if (projectIds.length) {
      const rows = await m.getRepository(KanbanBucket).find({
        where: { projectId: In(projectIds) },
        order: { position: 'ASC', id: 'ASC' },
      });
      for (const b of rows) {
        const list = buckets.get(b.projectId) ?? [];
        list.push({ id: b.id, title: b.title, status: b.status, limit: b.limit ?? null });
        buckets.set(b.projectId, list);
      }
    }

    const { timeZone } = await this.userSettings(userId);
    return buildTree({ root, labels, reminders, checklists, relations, buckets, timeZone });
  }

  /** The tree of a built-in, its texts in `language`. */
  builtinTree(key: string, language: string | null): TemplateTree {
    const b = builtinTemplate(key);
    if (!b) throw new NotFoundException();
    return mapTexts(b.tree, (k) => this.translator.t(language, k));
  }

  async userSettings(userId: number): Promise<{ language: string | null; timeZone: string }> {
    const rows: { language?: string | null; timezone?: string | null }[] = await this.ds.query(
      'SELECT language, timezone FROM users WHERE id = ?',
      [userId],
    );
    return { language: rows[0]?.language ?? null, timeZone: safeTimeZone(rows[0]?.timezone) };
  }

  /**
   * Create real nodes from a template, all in one transaction. Access to the target was checked by the
   * caller. Every task is assigned to the user, as with `POST /tasks`; labels are the user's own (found by
   * title or created). Only the new root is announced, so activity and webhooks get one entry.
   */
  async instantiate(tree: TemplateTree, userId: number, opts: UseOptions): Promise<Node> {
    if (!opts.imported) assertSize(tree);
    const { language, timeZone } = await this.userSettings(userId);
    const startDay = opts.startDate ? parseDay(opts.startDate) : toZoned(new Date(), timeZone);
    const planned = plan(tree, startDay, timeZone);
    assertTokenChangeRoom(planned.length);
    const name = opts.name?.trim();

    // Under a project the new projects belong to that project's owner, like any subproject.
    const ownerId = opts.parentId != null ? await this.nodes.subprojectOwner(opts.parentId, userId) : userId;

    let labelsLeftOut = 0;
    const root = await inTransaction(this.ds, async (m) => {
      if (opts.parentId != null) {
        if (!(await holdLive(sqlRunner(m), opts.parentId))) throw new NotFoundException();
        const dues = planned.flatMap((p) =>
          p.node.type === 'project' && p.dueDate ? [{ dueDate: p.dueDate, dueHasTime: p.node.dueTimed === true }] : [],
        );
        await this.nodes.assertSubprojectsFit(m, opts.parentId, dues, timeZone);
      }
      const nodeRepo = m.getRepository(Node);
      const created: Node[] = [];
      const columns = new Map<number, KanbanBucket[]>();
      const siblings = new Map<number, number>();
      for (const p of planned) {
        const n = p.node;
        const isProject = n.type === 'project';
        const parentId = p.parent === null ? (opts.parentId ?? null) : created[p.parent].id;
        const position = p.parent === null ? undefined : (siblings.get(p.parent) ?? 0);
        if (p.parent !== null) siblings.set(p.parent, (position ?? 0) + 1);
        const title = p.parent === null && name ? name : n.title;
        const bucket =
          !isProject && n.bucket !== undefined && p.project !== null ? columns.get(p.project)?.[n.bucket] : undefined;
        const repeats = !isProject && !!n.repeatAfter;
        const saved = await nodeRepo.save(
          nodeRepo.create({
            type: isProject ? NodeType.PROJECT : NodeType.TASK,
            ...(isProject
              ? { name: title, ownerId }
              : {
                  title,
                  status: (opts.imported && n.status) || NodeStatus.OPEN,
                  createdBy: userId,
                  ...(opts.imported && n.percentDone != null ? { percentDone: n.percentDone } : {}),
                }),
            description: n.description ?? undefined,
            priority: n.priority ?? undefined,
            position,
            parentId,
            startDate: p.startDate ?? undefined,
            dueDate: p.dueDate ?? undefined,
            startHasTime: !!p.startDate && n.startTimed === true,
            dueHasTime: !!p.dueDate && n.dueTimed === true,
            ...(repeats
              ? {
                  repeatMode: n.repeatMode ?? undefined,
                  repeatAfter: n.repeatAfter ?? undefined,
                  repeatWeekdays: n.repeatWeekdays ?? null,
                  repeatUntil: p.repeatUntil,
                  repeatCount: n.repeatCount ?? null,
                  repeatZone: timeZone,
                  repeatAnchor: p.repeatAnchor,
                }
              : {}),
            repeatResetSubtasks: n.repeatResetSubtasks !== false,
            isChecklist: !isProject && n.isChecklist === true,
            bucketId: bucket?.id ?? null,
          }),
        );
        created.push(saved);
        if (isProject) columns.set(p.index, await this.createBuckets(m, saved.id, n.buckets, language));
      }

      const tasks = created.filter((n) => n.type === NodeType.TASK);
      if (tasks.length)
        await m.getRepository(TaskAssignee).insert(tasks.map((t) => ({ node: { id: t.id }, user: { id: userId } })));

      labelsLeftOut = await this.attachLabels(m, userId, planned, created);

      const items = planned.flatMap((p) =>
        p.node.type === 'task' && p.node.isChecklist
          ? (p.node.checklist ?? [])
              .map((t) => t.trim().slice(0, MAX_CHECKLIST_TITLE))
              .filter((t) => t.length > 0)
              .slice(0, MAX_CHECKLIST_ITEMS)
              .map((title, i) => ({ nodeId: created[p.index].id, title, position: i + 1, done: false }))
          : [],
      );
      if (items.length) await m.getRepository(ChecklistItem).insert(items);

      const relations = tree.relations.filter((r) => created[r.from] && created[r.to] && r.from !== r.to);
      if (relations.length)
        await m.getRepository(TaskRelation).insert(
          relations.map((r) => ({
            node: { id: created[r.from].id },
            relatedNode: { id: created[r.to].id },
            kind: r.kind,
          })),
        );

      if (opts.imported) {
        const comments = planned.flatMap((p) =>
          (p.node.comments ?? []).map((content) => ({
            content,
            node: { id: created[p.index].id },
            author: { id: userId },
          })),
        );
        // In parts: comments can be long, and the database refuses a statement over its packet size (16 MB).
        for (let i = 0; i < comments.length; i += COMMENTS_PER_INSERT)
          await m.getRepository(Comment).insert(comments.slice(i, i + COMMENTS_PER_INSERT));
      }

      const now = new Date();
      const reminders = planned.flatMap((p) =>
        p.dueDate && p.node.type === 'task'
          ? p.node.reminders.map((r) => {
              const due = { date: p.dueDate as Date, hasTime: p.node.dueTimed === true };
              const at = daysBeforeAt(due, r.daysBefore, r.atTime, timeZone);
              return {
                node: { id: created[p.index].id },
                reminderDate: at,
                createdBy: userId,
                daysBefore: r.daysBefore,
                atTime: r.atTime,
                // A reminder already in the past would fire at once: it counts as sent.
                sentAt: at.getTime() > now.getTime() ? null : now,
              };
            })
          : [],
      );
      if (reminders.length) await m.getRepository(TaskReminder).insert(reminders);

      return created[0];
    });

    if (labelsLeftOut) opts.onLabelsLeftOut?.(labelsLeftOut);
    this.nodes.announceCreated(root, userId, planned.length);
    return root;
  }

  /** A new project's Kanban columns: the template's, or the defaults when it has none for some status. */
  private async createBuckets(
    m: EntityManager,
    projectId: number,
    buckets: TemplateBucket[] | undefined,
    language: string | null,
  ): Promise<KanbanBucket[]> {
    const complete = !!buckets && BUCKET_STATUSES.every((s) => buckets.some((b) => b.status === s));
    const rows = complete
      ? buckets.map((b, position) => ({ projectId, title: b.title, status: b.status, limit: b.limit, position }))
      : BUCKET_STATUSES.map((status, position) => ({
          projectId,
          status,
          position,
          title: this.translator.t(language, `kanban.default.${status}`),
          limit: null,
        }));
    const repo = m.getRepository(KanbanBucket);
    const saved = await repo.save(rows.map((r) => repo.create(r)));
    // Without the template's columns a task's column index means nothing.
    return complete ? saved : [];
  }

  /**
   * Links the planned labels. A built-in (by key) is used as it is; a title is the user's own label of that
   * name (as the database compares names: case and accents do not matter, and two such labels cannot exist), else a
   * built-in whose title matches in any language (so an import's "urgent" or "naléhavé" lands on the built-in), else a
   * new personal label. Returns how many new labels were over the limit and left out.
   */
  private async attachLabels(
    m: EntityManager,
    userId: number,
    planned: ReturnType<typeof plan>,
    created: Node[],
  ): Promise<number> {
    if (!planned.some((p) => p.node.labels.length)) return 0;
    const repo = m.getRepository(Label);
    const builtins = await repo.find({ where: { builtinKey: Not(IsNull()) } });
    const byKey = new Map(builtins.map((l) => [l.builtinKey as string, l]));
    const norm = (t: string) => t.trim().toLocaleLowerCase();
    const builtinByTitle = new Map<string, Label>();
    for (const l of builtins) {
      builtinByTitle.set(norm(l.title), l);
      for (const lang of SUPPORTED_LANGUAGES)
        builtinByTitle.set(norm(this.translator.t(lang, `label.builtin.${l.builtinKey}`)), l);
    }

    // At most MAX_LABELS_PER_NODE labels per node, and at most MAX_NEW_LABELS new personal labels per use: a file
    // must not be able to fill someone's label list with thousands of entries.
    const labelsOf = (p: (typeof planned)[number]) => p.node.labels.slice(0, MAX_LABELS_PER_NODE);
    const wanted = new Map<string, string | null>();
    for (const p of planned)
      for (const l of labelsOf(p))
        if (!(l.builtinKey && byKey.has(l.builtinKey)) && l.title && !wanted.has(l.title)) wanted.set(l.title, l.color);
    const byTitle = new Map<string, Label>();
    const byFolded = new Map<string, Label>();
    const known = (l: Label) => {
      byTitle.set(l.title, l);
      if (!byFolded.has(folded(l.title))) byFolded.set(folded(l.title), l);
    };
    for (const titles of chunks([...wanted.keys()]))
      (await repo.find({ where: { createdBy: userId, title: In(titles) } })).forEach(known);
    let added = 0;
    let leftOut = 0;
    for (const [title, color] of wanted) {
      if (byTitle.has(title)) continue;
      const existing = byFolded.get(folded(title)) ?? builtinByTitle.get(norm(title));
      if (existing) byTitle.set(title, existing);
      else if (added < MAX_NEW_LABELS) {
        added++;
        // The last word on "the same name" is the database's: its unique index would refuse the whole import.
        const same = await repo.findOne({ where: { createdBy: userId, title } });
        const label = same ?? (await repo.save(repo.create({ title, color: color ?? undefined, createdBy: userId })));
        known(label);
        byTitle.set(title, label);
      } else leftOut++;
    }
    const links = planned.flatMap((p) => {
      const ids = new Set<number>();
      for (const l of labelsOf(p)) {
        const label = (l.builtinKey && byKey.get(l.builtinKey)) || byTitle.get(l.title);
        if (label) ids.add(label.id);
      }
      return [...ids].map((id) => ({ node: { id: created[p.index].id }, label: { id } }));
    });
    if (links.length) await m.getRepository(TaskLabel).insert(links);
    return leftOut;
  }

  private builtinSummary(key: string, language: string | null): TemplateSummary {
    const b = builtinTemplate(key);
    if (!b) throw new NotFoundException();
    return {
      id: null,
      key: b.key,
      builtIn: true,
      kind: b.tree.kind,
      name: this.translator.t(language, b.tree.root.title),
      description: this.translator.t(language, b.description),
      taskCount: countTasks(b.tree),
      hasDates: hasDates(b.tree),
      createdAt: null,
    };
  }
}

/** A label name without case and accents, close to how the database compares names. */
const folded = (title: string): string => title.trim().normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

function summary(t: Template): TemplateSummary {
  return {
    id: t.id,
    key: null,
    builtIn: false,
    kind: t.kind,
    name: t.name,
    description: t.description ?? null,
    taskCount: countTasks(t.data),
    hasDates: hasDates(t.data),
    createdAt: t.createdAt,
  };
}
