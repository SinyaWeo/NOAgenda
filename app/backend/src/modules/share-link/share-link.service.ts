import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ShareLink } from './share-link.entity';
import { Node, NodeType } from '../node/node.entity';
import { Document } from '../document/document.entity';
import { NodeAccessService } from '../node/node-access.service';
import { subtreeIds } from '../node/node-sql';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { mfaMissingSql } from '../mfa/mfa-policy';
import { EXPIRY_PAST } from '../../common/expiry';
import { DomainEvents } from '../../common/domain-events';
import { randomToken, sha256 } from '../../common/tokens';
import { chunks, sqlRunner } from '../../common/sql';
import {
  PUBLIC_SHARE_LINKS_KEY,
  SHARE_LINKS_DISABLED,
  SHARE_TOKEN_PATTERN,
  SHARE_TOKEN_PREFIX,
  shareLinksEnabled,
} from './share-link.constants';

/** A shared tree larger than this is cut off (the root and its nearest descendants are kept). */
const MAX_NODES = 2000;
const MAX_DESCRIPTION = 20_000;
/** Titles of documents listed in one view. */
const MAX_DOCUMENTS_SHOWN = 2000;

/** One link as its owner sees it (never the hash). `active` is false when the creator no longer owns the node. */
export interface ShareLinkInfo {
  id: number;
  nodeId: number;
  createdBy: number;
  createdAt: Date;
  tokenPrefix: string;
  includesDocuments: boolean;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  active: boolean;
}

export interface ShareLinksOfNode {
  /** Public links are on for this instance. */
  enabled: boolean;
  /** The caller owns the node, so may create and revoke links for it. */
  canShare: boolean;
  links: ShareLinkInfo[];
}

export interface MyShareLink extends ShareLinkInfo {
  nodeType: 'project' | 'task';
  nodeTitle: string | null;
}

/**
 * What a visitor of a link sees about one node. Only these fields: no people (creator, assignees, comment
 * authors), no labels, attachments or internal settings, so new node fields never leak by accident. Documents
 * only when the link includes them (`SharedView.documents`).
 */
export interface SharedNode {
  id: number;
  type: 'project' | 'task';
  title: string;
  description: string | null;
  status: string | null;
  priority: number | null;
  startDate: Date | null;
  startHasTime: boolean;
  dueDate: Date | null;
  dueHasTime: boolean;
  percentDone: number | null;
  isArchived: boolean;
  /** Null for the shared node itself. */
  parentId: number | null;
  position: number | null;
}

/** A document as the view lists it: by title; `POST /shared/document` gives the text. */
export interface SharedDocument {
  id: number;
  nodeId: number;
  title: string;
}

export interface SharedDocumentText {
  id: number;
  title: string;
  content: string;
}

export interface SharedView {
  rootId: number;
  nodes: SharedNode[];
  /** In the order of each node's documents; empty when the link does not include them. */
  documents: SharedDocument[];
  /** The tree was larger than what is shown. */
  truncated: boolean;
  expiresAt: Date | null;
}

interface LiveLink {
  id: number;
  nodeId: number;
  createdBy: number;
  includesDocuments: boolean;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
}

@Injectable()
export class ShareLinkService implements OnModuleInit {
  constructor(
    @InjectRepository(ShareLink)
    private readonly repo: Repository<ShareLink>,
    @InjectRepository(Node)
    private readonly nodes: Repository<Node>,
    private readonly access: NodeAccessService,
    private readonly settings: AppSettingsService,
    private readonly events: DomainEvents,
  ) {}

  private readonly logger = new Logger(ShareLinkService.name);

  /** Archiving a node revokes every public link on it and on everything below it (archived items are never public). */
  onModuleInit(): void {
    this.events.on(async (e) => {
      const archived = e.changes?.isArchived as { to?: unknown } | undefined;
      if (!e.name.endsWith('.updated') || archived?.to !== true) return;
      try {
        await this.revokeBelow(e.nodeId, e.actorId ?? null);
      } catch (err) {
        this.logger.warn(`Could not revoke the public links of archived node ${e.nodeId}: ${(err as Error).message}`);
      }
    });
  }

  /** Delete every link on the node and on everything below it (what is in the trash may come back), each logged like a revoke; returns how many. */
  async revokeBelow(rootId: number, actorId: number | null): Promise<number> {
    const ids = await subtreeIds(sqlRunner(this.nodes.manager), [rootId], 'all');
    const links: ShareLink[] = [];
    for (const part of chunks(ids)) links.push(...(await this.repo.find({ where: { nodeId: In(part) } })));
    return this.revoke(links, actorId);
  }

  /**
   * After a password reset: delete every link the user created, each logged like a revoke; returns how many. Whoever
   * had taken over the account may have made one. They are not kept to be resumed: a new one is quickly made.
   */
  async revokeAllOf(userId: number): Promise<number> {
    return this.revoke(await this.repo.find({ where: { createdBy: userId } }), userId);
  }

  private async revoke(links: ShareLink[], actorId: number | null): Promise<number> {
    if (!links.length) return 0;
    await this.repo.delete({ id: In(links.map((l) => l.id)) });
    for (const link of links) {
      const ctx = await this.access.ownerContext(link.nodeId, true);
      if (ctx) this.audit('revoked', actorId, ctx, link);
    }
    return links.length;
  }

  /** Public links are on unless an admin set `publicShareLinks` to 'false'. */
  async enabled(): Promise<boolean> {
    return shareLinksEnabled(await this.settings.get(PUBLIC_SHARE_LINKS_KEY));
  }

  /** The links of one node, for its owner. Anyone else who can see the node gets an empty list; others 404. */
  async forNode(userId: number, nodeId: number): Promise<ShareLinksOfNode> {
    await this.access.assertRead(userId, nodeId);
    const enabled = await this.enabled();
    if (!(await this.access.ownsNode(userId, nodeId))) return { enabled, canShare: false, links: [] };
    const rows = await this.repo.find({ where: { nodeId }, order: { createdAt: 'DESC' } });
    return { enabled, canShare: true, links: await this.infos(rows) };
  }

  /** Every link the user created, with the node it shows (links of trashed nodes are left out). */
  async mine(userId: number): Promise<MyShareLink[]> {
    const rows = await this.repo.find({ where: { createdBy: userId }, order: { createdAt: 'DESC' } });
    if (!rows.length) return [];
    const nodes = await this.nodes.find({
      where: { id: In([...new Set(rows.map((r) => r.nodeId))]) },
      select: { id: true, type: true, title: true, name: true },
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const infos = await this.infos(rows.filter((r) => byId.has(r.nodeId)));
    return infos.map((info) => {
      const n = byId.get(info.nodeId) as Node;
      return {
        ...info,
        nodeType: n.type === NodeType.PROJECT ? 'project' : 'task',
        nodeTitle: n.name ?? n.title ?? null,
      };
    });
  }

  /**
   * Create a link (owner only: 404 when the caller cannot see the node, 403 when they can but do not own it).
   * The raw token is returned once; only its hash is stored. The creation goes to the activity log.
   */
  async create(
    userId: number,
    nodeId: number,
    { expiresAt, includesDocuments = false }: { expiresAt?: string; includesDocuments?: boolean } = {},
    now = new Date(),
  ): Promise<ShareLinkInfo & { rawToken: string }> {
    await this.access.assertRead(userId, nodeId);
    const ctx = await this.access.ownerContext(nodeId);
    if (!ctx || !(await this.access.ownsNode(userId, nodeId))) throw new ForbiddenException();
    if (!(await this.enabled())) throw new ForbiddenException(SHARE_LINKS_DISABLED);
    // Nothing new is published from an archived subtree (existing links keep working until revoked).
    await this.access.assertNotArchived(nodeId);
    const expiry = expiresAt ? new Date(expiresAt) : null;
    if (expiry && !(expiry.getTime() > now.getTime())) throw new BadRequestException(EXPIRY_PAST);

    const rawToken = SHARE_TOKEN_PREFIX + randomToken(24);
    const saved = await this.repo.save(
      this.repo.create({
        nodeId,
        createdBy: userId,
        tokenHash: sha256(rawToken),
        tokenPrefix: rawToken.slice(0, 8),
        includesDocuments,
        expiresAt: expiry,
        lastUsedAt: null,
      }),
    );
    this.audit('created', userId, ctx, saved);
    return { ...this.info(saved, true), rawToken };
  }

  /** Revoke a link: its creator, or whoever owns the node now. Anyone else gets 404. Logged like creation. */
  async remove(userId: number, id: number): Promise<void> {
    const link = await this.repo.findOneBy({ id });
    if (!link) throw new NotFoundException();
    if (link.createdBy !== userId && !(await this.access.ownsNode(userId, link.nodeId))) throw new NotFoundException();
    await this.repo.delete(link.id);
    const ctx = await this.access.ownerContext(link.nodeId, true);
    if (ctx) this.audit('revoked', userId, ctx, link);
  }

  /**
   * What a link shows, or null for anything that does not work: malformed, unknown, revoked or expired
   * token, public links off, creator locked or required to set up 2FA first, creator no longer owning the
   * node, node trashed. All of these look the same to the visitor (404).
   */
  async view(rawToken: string, now = new Date()): Promise<SharedView | null> {
    const open = await this.open(rawToken, now);
    if (!open) return null;
    const { link, nodes, truncated } = open;
    if (!link.lastUsedAt || now.getTime() - new Date(link.lastUsedAt).getTime() > 60_000) {
      await this.repo.update(link.id, { lastUsedAt: now });
    }
    return {
      rootId: link.nodeId,
      nodes: nodes.map((n) => this.shared(n, n.id === link.nodeId)),
      documents: link.includesDocuments ? await this.documentsOf(nodes.map((n) => n.id)) : [],
      truncated,
      expiresAt: link.expiresAt,
    };
  }

  /** One document of something the link shows, if it shows documents; null (404) for anything else. */
  async viewDocument(rawToken: string, documentId: number, now = new Date()): Promise<SharedDocumentText | null> {
    const open = await this.open(rawToken, now);
    if (!open?.link.includesDocuments) return null;
    const doc = await this.nodes.manager.getRepository(Document).findOneBy({ id: documentId });
    if (!doc || !open.nodes.some((n) => n.id === doc.nodeId)) return null;
    return { id: doc.id, title: doc.title, content: doc.content };
  }

  private async documentsOf(nodeIds: number[]): Promise<SharedDocument[]> {
    const out: SharedDocument[] = [];
    for (const part of chunks(nodeIds)) {
      const rows = await this.nodes.manager.getRepository(Document).find({
        where: { nodeId: In(part) },
        select: { id: true, nodeId: true, title: true },
        order: { order: 'ASC', id: 'ASC' },
        take: MAX_DOCUMENTS_SHOWN - out.length,
      });
      out.push(...rows.map(({ id, nodeId, title }) => ({ id, nodeId, title })));
      if (out.length >= MAX_DOCUMENTS_SHOWN) break;
    }
    return out;
  }

  /** The link, if it works now, and the nodes it shows. */
  private async open(
    rawToken: string,
    now: Date,
  ): Promise<{ link: LiveLink; nodes: Node[]; truncated: boolean } | null> {
    if (!SHARE_TOKEN_PATTERN.test(rawToken)) return null;
    const link = await this.live(rawToken, now);
    if (!link) return null;
    if (!(await this.enabled())) return null;
    if (!(await this.access.ownsNode(link.createdBy, link.nodeId))) return null;
    // Archived items are never public (archiving revokes their links; this covers anything left over).
    if (await this.access.archivedRoot(link.nodeId)) return null;

    const q = sqlRunner(this.nodes.manager);
    const ids = await subtreeIds(q, [link.nodeId], 'live');
    const truncated = ids.length > MAX_NODES;
    // subtreeIds lists the root first, then each level below in turn: cutting keeps the nearest nodes.
    const shown = truncated ? ids.slice(0, MAX_NODES) : ids;
    const rows = await this.nodes.find({
      where: { id: In(shown), type: In([NodeType.PROJECT, NodeType.TASK]) },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
    if (!rows.some((n) => n.id === link.nodeId)) return null;
    // Only nodes reachable from the root through ones that are not archived: an archived child is left out with its subtree.
    const childrenOf = new Map<number, Node[]>();
    for (const n of rows)
      if (n.parentId != null) childrenOf.set(n.parentId, [...(childrenOf.get(n.parentId) ?? []), n]);
    const reachable = new Set([link.nodeId]);
    for (const queue = [link.nodeId]; queue.length;) {
      for (const c of childrenOf.get(queue.pop() as number) ?? []) {
        if (c.isArchived || reachable.has(c.id)) continue;
        reachable.add(c.id);
        queue.push(c.id);
      }
    }

    return { link, nodes: rows.filter((n) => reachable.has(n.id)), truncated };
  }

  private async live(rawToken: string, now: Date): Promise<LiveLink | null> {
    const rows = await sqlRunner(this.repo.manager)<LiveLink>(
      `SELECT l.id AS id, l.nodeId AS nodeId, l.createdBy AS createdBy, l.expiresAt AS expiresAt, l.includesDocuments AS includesDocuments,
              l.lastUsedAt AS lastUsedAt
         FROM share_links l JOIN users u ON u.id = l.createdBy
        WHERE l.tokenHash = ? AND (l.expiresAt IS NULL OR l.expiresAt > ?)
          AND u.isLocked = 0 AND NOT ${mfaMissingSql('u')}`,
      [sha256(rawToken), now],
    );
    const row = rows[0];
    return row
      ? {
          ...row,
          id: Number(row.id),
          nodeId: Number(row.nodeId),
          createdBy: Number(row.createdBy),
          includesDocuments: Number(row.includesDocuments) === 1,
        }
      : null;
  }

  private shared(n: Node, isRoot: boolean): SharedNode {
    return {
      id: n.id,
      type: n.type === NodeType.PROJECT ? 'project' : 'task',
      title: n.name ?? n.title ?? '',
      description: n.description ? n.description.slice(0, MAX_DESCRIPTION) : null,
      status: n.status ?? null,
      priority: n.priority ?? null,
      startDate: n.startDate ?? null,
      startHasTime: n.startHasTime === true,
      dueDate: n.dueDate ?? null,
      dueHasTime: n.dueHasTime === true,
      percentDone: n.percentDone ?? null,
      isArchived: n.isArchived === true,
      parentId: isRoot ? null : (n.parentId ?? null),
      position: n.position ?? null,
    };
  }

  private async infos(rows: ShareLink[]): Promise<ShareLinkInfo[]> {
    const owns = new Map<string, boolean>();
    const out: ShareLinkInfo[] = [];
    for (const r of rows) {
      const key = `${r.createdBy}:${r.nodeId}`;
      if (!owns.has(key)) owns.set(key, await this.access.ownsNode(r.createdBy, r.nodeId));
      out.push(this.info(r, owns.get(key) === true));
    }
    return out;
  }

  private info(r: ShareLink, active: boolean): ShareLinkInfo {
    return {
      id: r.id,
      nodeId: r.nodeId,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      tokenPrefix: r.tokenPrefix,
      includesDocuments: r.includesDocuments === true,
      expiresAt: r.expiresAt ?? null,
      lastUsedAt: r.lastUsedAt ?? null,
      active,
    };
  }

  /** `project.share_link_created` / `task.share_link_revoked` etc.: activity log only, never webhooks. */
  private audit(
    what: 'created' | 'revoked',
    actorId: number | null,
    ctx: NonNullable<Awaited<ReturnType<NodeAccessService['ownerContext']>>>,
    link: Pick<ShareLink, 'tokenPrefix' | 'expiresAt' | 'includesDocuments'>,
  ): void {
    const type = ctx.node.type === NodeType.PROJECT ? 'project' : 'task';
    this.events.emit({
      name: `${type}.share_link_${what}`,
      data: { id: ctx.node.id },
      nodeId: ctx.node.id,
      projectId: ctx.projectId,
      owner:
        ctx.projectId === null ? ctx.personalOwner : ctx.node.type === NodeType.PROJECT ? ctx.node.ownerId : undefined,
      actorId,
      title: ctx.node.name ?? ctx.node.title ?? null,
      changes: {
        link: {
          prefix: link.tokenPrefix,
          expiresAt: link.expiresAt ?? null,
          ...(link.includesDocuments ? { documents: true } : {}),
        },
      },
      auditOnly: true,
    });
  }
}
