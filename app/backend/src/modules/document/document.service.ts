import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  type EntityManager,
  In,
  IsNull,
  LessThan,
  LessThanOrEqual,
  Not,
  type Repository,
  type SelectQueryBuilder,
} from 'typeorm';
import { DomainEvents } from '../../common/domain-events';
import { tokenLimitOf } from '../../common/request-context';
import { likeText, searchWords } from '../../common/search-text';
import { publicUser, type UserSummary } from '../../common/public-user';
import { sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { Access, NodeAccessService } from '../node/node-access.service';
import { Node, NodeType } from '../node/node.entity';
import {
  IN_TOKEN_REACH_SQL,
  lockLive,
  type TrashCursor,
  trashedDocuments,
  VISIBLE_IDEA_SQL,
  VISIBLE_UNARCHIVED_SQL,
} from '../node/node-sql';
import { TRASH_PAGE, trashRetentionDays } from '../node/node-trash.service';
import { User } from '../user/user.entity';
import { DocumentRevision } from './document-revision.entity';
import { Document } from './document.entity';
import type { DocumentCreateDto, DocumentUpdateDto } from './dto/document.dto';

/** Live documents one task, project or idea may have. */
export const MAX_DOCUMENTS = 100;
export const TOO_MANY_DOCUMENTS = `One item can have at most ${MAX_DOCUMENTS} documents`;
/** Versions kept per document, the oldest go first; fewer when together they are longer than this (in bytes). */
export const MAX_DOCUMENT_REVISIONS = 50;
const MAX_REVISION_BYTES = 2_000_000;
const REVISION_PAGE = 10;
/** Places closer together than this are numbered anew. */
const MIN_GAP = 1e-6;
const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** A document without its text, as lists give it. */
export interface DocumentInfo {
  id: number;
  nodeId: number;
  title: string;
  order: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  createdBy: UserSummary | null;
  /** Who saved the title or text last. */
  updatedBy: UserSummary | null;
}

export interface DocumentView extends DocumentInfo {
  content: string;
}

/** One document as its page needs it. */
export interface DocumentPage extends DocumentView {
  /** The caller may change it: not only read its item, which is not archived either. */
  canWrite: boolean;
  /** What it belongs to. */
  item: { id: number; type: 'task' | 'project' | 'idea'; title: string };
}

export interface DocumentTrashEntry {
  id: number;
  title: string;
  deletedAt: Date;
  deletedBy: { id: number | null; username: string | null };
  /** When it will be deleted for good. */
  purgeAt: Date;
  /** Whether the caller may delete it for good (only the item's owner may). */
  canPurge: boolean;
  /** The item it belongs to. */
  node: { id: number; type: 'task' | 'project' | 'idea'; title: string };
}

export interface DocumentRevisionPage {
  items: {
    id: number;
    version: number;
    title: string;
    content: string;
    createdAt: Date;
    actor: { id: number | null; username: string | null };
  }[];
  /** Pass as `before` to get the next (older) page; null at the end. */
  next: number | null;
}

/** A document that a search found. */
export interface FoundDocument {
  id: number;
  title: string;
  /** A piece of the text around the first word, or its start. */
  excerpt: string;
  node: { id: number; type: 'task' | 'project' | 'idea'; title: string };
}

type Op = 'created' | 'edited' | 'moved' | 'deleted' | 'restored' | 'purged';

interface FoundRow {
  id: number;
  title: string;
  nodeId: number;
  updatedAt: Date;
  excerpt: string;
  nodeType: 'task' | 'project' | 'idea';
  nodeTitle: string | null;
  place: number | string;
}

const unixLines = (text: string) => text.replace(/\r\n?/g, '\n');
const nodeTitle = (n: Partial<Pick<Node, 'name' | 'title' | 'description'>>) =>
  (n.name ?? n.title ?? n.description ?? '').split('\n', 1)[0].slice(0, 255);

/**
 * Documents of one task, project or idea. Nothing here checks who asks: the two controllers do, each by the rules of
 * its kind of item. Every write locks the item first, so changes to its documents run one after another.
 */
@Injectable()
export class DocumentService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DocumentService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(Document) private readonly repo: Repository<Document>,
    private readonly access: NodeAccessService,
    private readonly events: DomainEvents,
  ) {}

  onModuleInit() {
    const purge = () =>
      this.purgeExpired()
        .then((n) => n && this.logger.log(`Removed ${n} expired trashed document${n === 1 ? '' : 's'}`))
        .catch((e) => this.logger.warn(`Document purge failed: ${(e as Error).message}`));
    void purge();
    this.timer = setInterval(purge, PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async purgeExpired(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - trashRetentionDays() * DAY_MS);
    return (await this.repo.delete({ deletedAt: LessThan(cutoff) })).affected ?? 0;
  }

  async list(nodeId: number): Promise<DocumentInfo[]> {
    const rows = await this.repo.find({
      where: { nodeId },
      select: {
        id: true,
        nodeId: true,
        title: true,
        order: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        createdBy: true,
        updatedBy: true,
      },
      order: { order: 'ASC', id: 'ASC' },
    });
    const people = await this.people(rows);
    return rows.map((d) => this.info(d, people));
  }

  async get(nodeId: number, id: number): Promise<DocumentView> {
    const doc = await this.repo.findOneBy({ id, nodeId });
    if (!doc) throw new NotFoundException();
    return { ...this.info(doc, await this.people([doc])), content: doc.content };
  }

  async page(nodeId: number, id: number, canWrite: boolean): Promise<DocumentPage> {
    const [doc, node] = await Promise.all([
      this.get(nodeId, id),
      this.repo.manager.getRepository(Node).findOneBy({ id: nodeId }),
    ]);
    if (!node) throw new NotFoundException();
    return { ...doc, canWrite, item: { id: node.id, type: node.type, title: nodeTitle(node) } };
  }

  async create(nodeId: number, dto: DocumentCreateDto, userId: number): Promise<DocumentView> {
    const doc = await this.locked(nodeId, async (m) => {
      await this.assertRoom(m, nodeId);
      const repo = m.getRepository(Document);
      const saved = await repo.save(
        repo.create({
          nodeId,
          title: dto.title,
          content: unixLines(dto.content ?? ''),
          order: await this.lastPlace(m, nodeId),
          version: 1,
          createdBy: userId,
          updatedBy: userId,
        }),
      );
      await this.keepRevision(m, saved, userId);
      return saved;
    });
    await this.announce('created', doc, userId, { from: null, to: doc.title });
    return this.get(nodeId, doc.id);
  }

  /** Save a title, a text or both. Saving what is there already changes nothing. */
  async update(nodeId: number, id: number, dto: DocumentUpdateDto, userId: number): Promise<DocumentView> {
    const change = await this.locked(nodeId, async (m) => {
      const doc = await this.one(m, nodeId, id);
      const content = dto.content === undefined ? undefined : unixLines(dto.content);
      if (content !== undefined) await this.assertSameText(m, doc, content, dto.versionWas);
      const title = dto.title ?? doc.title;
      if (title === doc.title && (content === undefined || content === doc.content)) return null;
      const revisions = m.getRepository(DocumentRevision);
      const last = await revisions.findOne({
        where: { documentId: id },
        select: { id: true },
        order: { id: 'DESC' },
      });
      const was = doc.title;
      Object.assign(doc, { title, content: content ?? doc.content, version: doc.version + 1, updatedBy: userId });
      await m.getRepository(Document).save(doc);
      await this.keepRevision(m, doc, userId);
      return { doc, was, revisionId: last?.id };
    });
    if (change) {
      const { doc, was, revisionId } = change;
      await this.announce('edited', doc, userId, { from: was, to: doc.title }, { revisionId });
    }
    return this.get(nodeId, id);
  }

  /** Put the document right after another one of the same item, or first. Not a new version. */
  async move(nodeId: number, id: number, afterId: number | null, userId: number): Promise<DocumentInfo[]> {
    const moved = await this.locked(nodeId, async (m) => {
      const repo = m.getRepository(Document);
      const all = await repo.find({
        where: { nodeId },
        select: { id: true, nodeId: true, title: true, order: true },
        order: { order: 'ASC', id: 'ASC' },
      });
      const from = all.findIndex((d) => d.id === id);
      if (from < 0) throw new NotFoundException();
      const doc = all[from];
      const rest = all.filter((d) => d.id !== id);
      const at = afterId === null ? 0 : rest.findIndex((d) => d.id === afterId) + 1;
      if (afterId !== null && at === 0) throw new NotFoundException();
      if (at === from) return null;
      const before = rest[at - 1]?.order;
      const after = rest[at]?.order;
      const order =
        before === undefined ? (after ?? 1) - 1 : after === undefined ? before + 1 : before + (after - before) / 2;
      const room =
        (before === undefined || order - before > MIN_GAP) && (after === undefined || after - order > MIN_GAP);
      // `updatedAt` says when the text changed, not the place.
      const place = (docId: number, value: number) =>
        repo.update(docId, { order: value, updatedAt: () => 'updatedAt' });
      if (room) await place(id, order);
      else {
        rest.splice(at, 0, doc);
        for (const [i, d] of rest.entries()) await place(d.id, i + 1);
      }
      return { doc, afterId: all[from - 1]?.id ?? null };
    });
    if (moved) {
      const { title } = moved.doc;
      await this.announce('moved', moved.doc, userId, { from: title, to: title }, { afterId: moved.afterId });
    }
    return this.list(nodeId);
  }

  /** To the trash. */
  async remove(nodeId: number, id: number, userId: number): Promise<void> {
    const doc = await this.locked(nodeId, async (m) => {
      const found = await this.one(m, nodeId, id);
      await m
        .getRepository(Document)
        .update(id, { deletedAt: new Date(), deletedBy: userId, updatedAt: () => 'updatedAt' });
      return found;
    });
    await this.announce('deleted', doc, userId, { from: doc.title, to: null });
  }

  /** Back from the trash, as the last one. */
  async restore(nodeId: number, id: number, userId: number): Promise<DocumentView> {
    const doc = await this.locked(nodeId, async (m) => {
      const found = await this.trashedOne(m, nodeId, id);
      await this.assertRoom(m, nodeId);
      const order = await this.lastPlace(m, nodeId);
      await m
        .getRepository(Document)
        .update(id, { deletedAt: null, deletedBy: null, order, updatedAt: () => 'updatedAt' });
      return found;
    });
    await this.announce('restored', doc, userId, { from: null, to: doc.title });
    return this.get(nodeId, id);
  }

  /** Delete a trashed document for good. */
  async purge(nodeId: number, id: number, userId: number): Promise<void> {
    const doc = await this.locked(nodeId, async (m) => {
      const found = await this.trashedOne(m, nodeId, id);
      await m.getRepository(Document).delete(id);
      return found;
    });
    await this.announce('purged', doc, userId, { from: doc.title, to: null });
  }

  /** The deleted documents of one item, newest first. */
  async trashOf(nodeId: number, canPurge: boolean): Promise<DocumentTrashEntry[]> {
    const node = await this.repo.manager.getRepository(Node).findOneBy({ id: nodeId });
    if (!node) throw new NotFoundException();
    const rows = await this.repo.find({
      where: { nodeId, deletedAt: Not(IsNull()) },
      withDeleted: true,
      select: { id: true, title: true, deletedAt: true, deletedBy: true },
      order: { deletedAt: 'DESC', id: 'DESC' },
      take: TRASH_PAGE,
    });
    const names = await this.users(rows.map((r) => r.deletedBy));
    return rows.map((r) =>
      this.trashEntry(
        {
          ...r,
          deletedAt: r.deletedAt!,
          deletedBy: r.deletedBy ?? null,
          deletedByName: names.get(r.deletedBy ?? 0)?.username ?? null,
        },
        canPurge,
        { id: node.id, type: node.type, title: nodeTitle(node) },
      ),
    );
  }

  /**
   * What the user deleted or created that lies in the trash while its item is live, newest first, as long as they may
   * still write there. Documents of a trashed item come back with that.
   */
  async myTrash(userId: number, after?: TrashCursor): Promise<DocumentTrashEntry[]> {
    const q = sqlRunner(this.repo.manager);
    const out: DocumentTrashEntry[] = [];
    for (let cursor = after; ;) {
      const rows = await trashedDocuments(q, userId, TRASH_PAGE, cursor);
      const others = rows.filter((r) => r.nodeType !== 'idea').map((r) => r.nodeId);
      const levels = await this.access.levels(userId, others);
      for (const r of rows) {
        if (r.nodeType !== 'idea' && (levels.get(r.nodeId) ?? Access.NONE) < Access.WRITE) continue;
        const canPurge = r.nodeType === 'idea' || (await this.access.ownsNode(userId, r.nodeId));
        out.push(
          this.trashEntry(r, canPurge, {
            id: r.nodeId,
            type: r.nodeType,
            title: (r.nodeTitle ?? '').split('\n', 1)[0],
          }),
        );
        if (out.length === TRASH_PAGE) return out;
      }
      if (rows.length < TRASH_PAGE) return out;
      const last = rows[rows.length - 1];
      cursor = { deletedAt: new Date(last.deletedAt), id: last.id };
    }
  }

  /**
   * The best matches among the documents the user can read, those with all the words in the title first, then the
   * latest. Not those of archived items, nor of ideas with an API token limited to chosen projects.
   */
  async search(userId: number, text: string, limit: number): Promise<FoundDocument[]> {
    const words = searchWords(text);
    if (!words.length) return [];
    const token = tokenLimitOf(userId);
    // Two searches, not one with an OR, which would read every document of the instance.
    const inNodes = this.matching('node', words, limit).andWhere(VISIBLE_UNARCHIVED_SQL, { uid: userId });
    if (token) {
      const { projects, personal } = token.limit;
      inNodes.andWhere(IN_TOKEN_REACH_SQL, {
        tokenProjects: [0, ...projects.keys()],
        tokenPersonal: personal ? 1 : 0,
      });
    }
    const found = [await inNodes.getRawMany<FoundRow>()];
    if (!token) {
      found.push(
        await this.matching('n', words, limit)
          .andWhere("n.type = 'idea' AND n.deletedAt IS NULL")
          .andWhere(VISIBLE_IDEA_SQL, { userId })
          .getRawMany<FoundRow>(),
      );
    }
    return found
      .flat()
      .sort((a, b) => Number(a.place) - Number(b.place) || +new Date(b.updatedAt) - +new Date(a.updatedAt))
      .slice(0, limit)
      .map((r) => ({
        id: r.id,
        title: r.title,
        excerpt: r.excerpt.replace(/\s+/g, ' ').trim(),
        node: { id: r.nodeId, type: r.nodeType, title: nodeTitle({ title: r.nodeTitle ?? '' }) },
      }));
  }

  private matching(node: string, words: string[], limit: number): SelectQueryBuilder<Document> {
    const qb = this.repo
      .createQueryBuilder('d')
      .innerJoin(Node, node, `${node}.id = d.nodeId`)
      .select('d.id', 'id')
      .addSelect('d.title', 'title')
      .addSelect('d.nodeId', 'nodeId')
      .addSelect('d.updatedAt', 'updatedAt')
      .addSelect('SUBSTRING(d.content, GREATEST(1, CAST(LOCATE(:first, d.content) AS SIGNED) - 40), 160)', 'excerpt')
      .addSelect(`${node}.type`, 'nodeType')
      .addSelect(`COALESCE(${node}.name, ${node}.title, LEFT(${node}.description, 100))`, 'nodeTitle')
      .addSelect(`CASE WHEN ${words.map((_, i) => `d.title LIKE :word${i}`).join(' AND ')} THEN 0 ELSE 1 END`, 'place')
      .setParameter('first', words[0]);
    words.forEach((word, i) => {
      qb.andWhere(`(d.title LIKE :word${i} OR d.content LIKE :word${i})`, { [`word${i}`]: `%${likeText(word)}%` });
    });
    return qb.orderBy('place', 'ASC').addOrderBy('d.updatedAt', 'DESC').addOrderBy('d.id', 'DESC').limit(limit);
  }

  /** Saved versions, newest first, the current one included. */
  async history(nodeId: number, id: number, before?: number, limit = REVISION_PAGE): Promise<DocumentRevisionPage> {
    if (!(await this.repo.existsBy({ id, nodeId }))) throw new NotFoundException();
    const rows = await this.repo.manager.getRepository(DocumentRevision).find({
      where: { documentId: id, ...(before ? { id: LessThan(before) } : {}) },
      order: { id: 'DESC' },
      take: limit + 1,
    });
    const items = rows.slice(0, limit).map((r) => ({
      id: r.id,
      version: r.version,
      title: r.title,
      content: r.content,
      createdAt: r.createdAt,
      actor: { id: r.actorId, username: r.actorName },
    }));
    return { items, next: rows.length > limit ? items[items.length - 1].id : null };
  }

  /** Put an earlier version back, as a new one. */
  async restoreRevision(nodeId: number, id: number, revisionId: number, userId: number): Promise<DocumentView> {
    const doc = await this.repo.findOne({ where: { id, nodeId }, select: { id: true, version: true } });
    const revision =
      doc && (await this.repo.manager.getRepository(DocumentRevision).findOneBy({ id: revisionId, documentId: id }));
    if (!revision) throw new NotFoundException();
    const { title, content } = revision;
    return this.update(nodeId, id, { title, content, versionWas: doc.version }, userId);
  }

  /**
   * Copy the live documents of one item to another, inside the caller's transaction (an idea that becomes a task or a
   * project: the idea keeps its own in the trash). The copies start with one version.
   */
  async copyAll(m: EntityManager, fromNodeId: number, toNodeId: number, userId: number): Promise<void> {
    const repo = m.getRepository(Document);
    const ids = await repo.find({
      where: { nodeId: fromNodeId },
      select: { id: true },
      order: { order: 'ASC', id: 'ASC' },
    });
    for (const { id } of ids) {
      const { title, content, order } = await repo.findOneByOrFail({ id });
      const copy = await repo.save(
        repo.create({ nodeId: toNodeId, title, content, order, version: 1, createdBy: userId, updatedBy: userId }),
      );
      await this.keepRevision(m, copy, userId);
    }
  }

  // ---- inside a transaction that has locked the item

  private locked<T>(nodeId: number, work: (m: EntityManager) => Promise<T>): Promise<T> {
    return inTransaction(this.repo.manager, async (m) => {
      if (!(await lockLive(sqlRunner(m), [nodeId])).length) throw new NotFoundException();
      return work(m);
    });
  }

  /** One of another item is answered like a missing id. */
  private async one(m: EntityManager, nodeId: number, id: number): Promise<Document> {
    const doc = await m.getRepository(Document).findOneBy({ id, nodeId });
    if (!doc) throw new NotFoundException();
    return doc;
  }

  private async trashedOne(m: EntityManager, nodeId: number, id: number): Promise<Document> {
    const doc = await m
      .getRepository(Document)
      .findOne({ where: { id, nodeId, deletedAt: Not(IsNull()) }, withDeleted: true });
    if (!doc) throw new NotFoundException();
    return doc;
  }

  private async assertRoom(m: EntityManager, nodeId: number): Promise<void> {
    if ((await m.getRepository(Document).countBy({ nodeId })) >= MAX_DOCUMENTS) {
      throw new BadRequestException(TOO_MANY_DOCUMENTS);
    }
  }

  private async lastPlace(m: EntityManager, nodeId: number): Promise<number> {
    return ((await m.getRepository(Document).maximum('order', { nodeId })) ?? 0) + 1;
  }

  /** 409 when the text was changed since the version the edit started from. A new title alone does not count. */
  private async assertSameText(m: EntityManager, doc: Document, next: string, was?: number): Promise<void> {
    if (was === doc.version || next === doc.content) return;
    const base = was && (await m.getRepository(DocumentRevision).findOneBy({ documentId: doc.id, version: was }));
    if (base && base.content === doc.content) return;
    throw new ConflictException({
      statusCode: 409,
      code: 'TEXT_CHANGED',
      message: 'Somebody else changed this text in the meantime',
      current: doc.content,
      version: doc.version,
    });
  }

  private async keepRevision(m: EntityManager, doc: Document, userId: number): Promise<void> {
    const repo = m.getRepository(DocumentRevision);
    const { title, content, version } = doc;
    const actorName = (
      await m.getRepository(User).findOne({ where: { id: userId }, select: { id: true, username: true } })
    )?.username;
    await repo.insert({ documentId: doc.id, version, title, content, actorId: userId, actorName: actorName ?? null });
    const sizes = await repo
      .createQueryBuilder('r')
      .select('r.id', 'id')
      .addSelect('LENGTH(r.content)', 'bytes')
      .where('r.documentId = :id', { id: doc.id })
      .orderBy('r.id', 'DESC')
      .getRawMany<{ id: number; bytes: string }>();
    let bytes = 0;
    // The current version and the one before it always stay.
    const cut = sizes.findIndex((r, i) => {
      bytes += Number(r.bytes);
      return i >= MAX_DOCUMENT_REVISIONS || (i >= 2 && bytes > MAX_REVISION_BYTES);
    });
    if (cut > 0) await repo.delete({ documentId: doc.id, id: LessThanOrEqual(Number(sizes[cut].id)) });
  }

  // ---- answers

  private async users(ids: (number | null | undefined)[]): Promise<Map<number, UserSummary>> {
    const known = [...new Set(ids.filter((id): id is number => id != null))];
    if (!known.length) return new Map();
    const rows = await this.repo.manager.getRepository(User).find({
      where: { id: In(known) },
      select: { id: true, username: true, name: true, avatarUrl: true },
    });
    return new Map(rows.map((u) => [u.id, publicUser(u)]));
  }

  private people(docs: Document[]): Promise<Map<number, UserSummary>> {
    return this.users(docs.flatMap((d) => [d.createdBy, d.updatedBy]));
  }

  private info(d: Document, people: Map<number, UserSummary>): DocumentInfo {
    return {
      id: d.id,
      nodeId: d.nodeId,
      title: d.title,
      order: d.order,
      version: d.version,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      createdBy: people.get(d.createdBy ?? 0) ?? null,
      updatedBy: people.get(d.updatedBy ?? 0) ?? null,
    };
  }

  private trashEntry(
    r: { id: number; title: string; deletedAt: Date; deletedBy: number | null; deletedByName: string | null },
    canPurge: boolean,
    node: DocumentTrashEntry['node'],
  ): DocumentTrashEntry {
    const deletedAt = new Date(r.deletedAt);
    return {
      id: r.id,
      title: r.title,
      deletedAt,
      deletedBy: { id: r.deletedBy, username: r.deletedByName },
      purgeAt: new Date(deletedAt.getTime() + trashRetentionDays() * DAY_MS),
      canPurge,
      node,
    };
  }

  /**
   * For the activity log only (never webhooks): the title, never the text. `undo` is what an API token's change needs
   * to be taken back (token-undo.plan.ts). Never throws: the change is saved already.
   */
  private async announce(
    op: Op,
    doc: Pick<Document, 'id' | 'nodeId'>,
    actorId: number,
    title: { from: string | null; to: string | null },
    undo: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      const node = await this.repo.manager.getRepository(Node).findOneBy({ id: doc.nodeId });
      if (!node) return;
      this.events.emit({
        name: `${node.type}.document_changed`,
        data: { id: node.id },
        nodeId: node.id,
        // An idea is private: never part of a project's history.
        ...(node.type === NodeType.IDEA ? { projectId: null } : {}),
        ...(node.type === NodeType.PROJECT ? { projectId: node.id } : {}),
        owner: (node.type === NodeType.PROJECT ? node.ownerId : node.createdBy) ?? null,
        actorId,
        title: node.name ?? node.title ?? null,
        changes: { document: title, op },
        undo: { ...undo, op, documentId: doc.id },
        auditOnly: true,
      });
    } catch (err) {
      this.logger.warn(`Could not announce a document change: ${(err as Error).message}`);
    }
  }
}
