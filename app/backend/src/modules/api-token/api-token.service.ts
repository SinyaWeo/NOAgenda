import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { ApiToken } from './api-token.entity';
import { ApiTokenProject } from './api-token-project.entity';
import { AgentProposal } from '../agent-approval/agent-proposal.entity';
import type { TokenAccessDto } from './dto/api-token.dto';
import { randomToken, sha256 } from '../../common/tokens';
import type { TokenGrant, TokenLimit } from '../../common/token-limit';
import { effectiveApprovalKinds, storedApprovalKinds, type ApprovalKind } from '../../common/agent-approval';
import { effectiveChangeLimit, type TokenChangeState } from '../../common/token-change-limit';
import { toTokenScope, type TokenScope } from '../../common/token-scope';
import { widensAccess, type TokenPowers } from './token-widening';
import { Access, NodeAccessService } from '../node/node-access.service';
import { Node, NodeType } from '../node/node.entity';
import { NodeService } from '../node/node.service';
import { mfaMissingSql } from '../mfa/mfa-policy';

/** Prefix that distinguishes API tokens from JWTs in the Authorization header. */
export const API_TOKEN_PREFIX = 'noa_';

export const TOKEN_SUSPENDED =
  'This API token was stopped by a password reset: its owner must resume it in the app (Settings > API tokens)';
export const TOKEN_NOT_LIMITED = 'Projects, personal tasks and ideas can only be chosen for a limited token';
export const TOKEN_EMPTY = 'Choose at least one project, personal tasks or ideas';

export interface ApiTokenUser {
  id: number;
  username: string;
  role: string;
  tokenId: number;
  tokenName: string;
  scope: TokenScope;
  /** Set for a token limited to chosen projects; `scope` means nothing then. */
  limit?: TokenLimit;
  /** Must use two-factor authentication and has not set it up. */
  mfaMissing: boolean;
  changes: TokenChangeState;
  /** What waits for the owner's approval. */
  approvals: ApprovalKind[];
}

/** A token as its owner sees it. Never the stored hash. */
export interface ApiTokenView {
  id: number;
  name: string;
  tokenPrefix?: string;
  createdAt: Date;
  expiresAt?: Date | null;
  lastUsedAt?: Date | null;
  limited: boolean;
  /** What it may do everywhere; null for a limited token. */
  scope: TokenScope | null;
  /** `name` is null for a project the owner can no longer see (or that is in the trash): the token cannot either. */
  projects: (TokenGrant & { projectId: number; name: string | null })[];
  personal: TokenGrant | null;
  ideas: TokenScope | null;
  /** Its own change limit per hour: null = the default (`defaultChangeLimit`), 0 = none. */
  changeLimit: number | null;
  /** The limit that applies now, the default filled in. */
  effectiveChangeLimit: number;
  /** It reached its limit: it can only read until resumed. */
  pausedAt: Date | null;
  /** Stopped by a password reset: it does nothing until resumed. */
  suspendedAt: Date | null;
  /** What waits for the owner's approval. */
  approvalKinds: ApprovalKind[];
}

export interface TokenProjectOption {
  id: number;
  name: string;
  parentId: number | null;
  /** Other people can see it too. */
  shared: boolean;
}

type AuthRow = Omit<ApiTokenUser, 'mfaMissing' | 'limit' | 'changes' | 'approvals'> & {
  approvalKinds: unknown;
  changeLimit: number | null;
  pausedAt: Date | null;
  suspendedAt: Date | null;
  lastUsedAt: Date | null;
  mfaMissing: unknown;
  limited: unknown;
  personalScope: string | null;
  personalComment: unknown;
  ideasScope: string | null;
};

type PowerColumns = Pick<
  ApiToken,
  'limited' | 'scope' | 'personalScope' | 'personalComment' | 'ideasScope' | 'changeLimit' | 'approvalKinds'
>;

function powers(t: PowerColumns, projects: (TokenGrant & { projectId: number })[]): TokenPowers {
  return {
    limited: t.limited,
    scope: toTokenScope(t.scope),
    projects: new Map(projects.map((p) => [p.projectId, { scope: p.scope, comment: p.comment }])),
    personal: t.personalScope ? { scope: t.personalScope, comment: t.personalComment } : null,
    ideas: t.ideasScope,
    changeLimit: effectiveChangeLimit(t.changeLimit),
    approvalKinds: effectiveApprovalKinds(t.approvalKinds),
  };
}

const isOn = (v: unknown) => Number(v) === 1;

@Injectable()
export class ApiTokenService {
  constructor(
    @InjectRepository(ApiToken)
    private readonly repo: Repository<ApiToken>,
    @InjectRepository(ApiTokenProject)
    private readonly projects: Repository<ApiTokenProject>,
    private readonly nodes: NodeService,
    private readonly access: NodeAccessService,
  ) {}

  async findAll(userId: number): Promise<ApiTokenView[]> {
    return this.views(userId, await this.repo.find({ where: { userId }, order: { createdAt: 'DESC' } }));
  }

  async projectOptions(userId: number): Promise<TokenProjectOption[]> {
    const projects = await this.nodes.findRefs({ userId, type: NodeType.PROJECT, sort: 'name', archived: 'include' });
    const ids = projects.map((p) => p.id);
    const shared = await this.access.sharedProjects(userId, ids);
    return projects.map((p) => ({
      id: p.id,
      name: p.name ?? '',
      parentId: p.parentId ?? null,
      shared: shared.has(p.id),
    }));
  }

  /** The raw token is returned once and only its hash is stored. */
  async create(
    userId: number,
    name: string,
    access: TokenAccessDto = {},
    expiresAt?: Date,
  ): Promise<ApiTokenView & { rawToken: string }> {
    await this.check(userId, access);
    const rawToken = API_TOKEN_PREFIX + randomToken(32);
    const saved = await this.repo.manager.transaction(async (m) => {
      const token = await m.getRepository(ApiToken).save({
        userId,
        name,
        token: sha256(rawToken),
        tokenPrefix: rawToken.slice(0, 8),
        expiresAt,
        ...this.columns(access),
      });
      await this.saveProjects(m, token.id, access);
      return token;
    });
    const [view] = await this.views(userId, [saved]);
    return { ...view, rawToken };
  }

  async setAccess(id: number, userId: number, access: TokenAccessDto): Promise<ApiTokenView> {
    const token = await this.own(id, userId);
    const listed = await this.projects.find({ where: { apiTokenId: token.id } });
    await this.check(userId, access, new Set(listed.map((p) => p.projectId)));
    await this.repo.manager.transaction(async (m) => {
      await m.getRepository(ApiToken).update(token.id, this.columns(access));
      await m.getRepository(ApiTokenProject).delete({ apiTokenId: token.id });
      await this.saveProjects(m, token.id, access);
    });
    const [view] = await this.views(userId, [await this.own(id, userId)]);
    return view;
  }

  /** Whether `setAccess` with this would give the token more than it has now (or might: see `widensAccess`). */
  async widens(id: number, userId: number, access: TokenAccessDto): Promise<boolean> {
    const token = await this.own(id, userId);
    const listed = await this.projects.find({ where: { apiTokenId: token.id } });
    const next = { ...token, ...this.columns(access) };
    const chosen = (access.projects ?? []).map((p) => ({ ...p, comment: p.comment === true }));
    return widensAccess(powers(token, listed), powers(next, chosen));
  }

  async isSuspended(id: number, userId: number): Promise<boolean> {
    return (await this.own(id, userId)).suspendedAt != null;
  }

  /**
   * After a password reset: stop every token of the user until they resume it. Whoever had taken over the account may
   * have made one, and it would go on reading and changing things. Returns how many were stopped.
   */
  async suspendAll(userId: number): Promise<number> {
    const result = await this.repo.update({ userId, suspendedAt: IsNull() }, { suspendedAt: new Date() });
    return result.affected ?? 0;
  }

  /** Let a paused or suspended token work again; the hour counts afresh from now. */
  async resume(id: number, userId: number): Promise<ApiTokenView> {
    const token = await this.own(id, userId);
    // By the database clock, which also dates the changes counted against the limit.
    await this.repo
      .createQueryBuilder()
      .update()
      .set({ pausedAt: null, suspendedAt: null, resumedAt: () => 'NOW()' })
      .where({ id: token.id })
      .execute();
    const [view] = await this.views(userId, [await this.own(id, userId)]);
    return view;
  }

  /** Its proposals still waiting are rejected: nothing could carry them out any more. */
  async remove(id: number, userId: number): Promise<void> {
    const token = await this.own(id, userId);
    await this.repo.manager.transaction(async (m) => {
      await m
        .getRepository(AgentProposal)
        .update({ apiTokenId: token.id, status: 'pending' }, { status: 'rejected', decidedAt: new Date() });
      await m.getRepository(ApiToken).delete(token.id);
    });
  }

  /** Resolve a raw `noa_...` token to its user, or null if unknown/expired; 403 while it is suspended. */
  async authenticate(raw: string): Promise<ApiTokenUser | null> {
    if (!raw.startsWith(API_TOKEN_PREFIX)) return null;
    return this.resolve('t.token = ?', sha256(raw));
  }

  /**
   * The token by its id, for carrying out a proposal its owner approved (an approval ticket stands in for the raw
   * token, which is not kept): the same checks, so a token deleted, expired or of a locked user since does nothing.
   */
  async authenticateById(tokenId: number): Promise<ApiTokenUser | null> {
    return this.resolve('t.id = ?', tokenId);
  }

  private async resolve(match: 't.token = ?' | 't.id = ?', value: string | number): Promise<ApiTokenUser | null> {
    const rows: AuthRow[] = await this.repo.manager.query(
      `SELECT u.id AS id, u.username AS username, u.role AS role, t.id AS tokenId, t.name AS tokenName, t.scope AS scope,
              t.limited AS limited, t.personalScope AS personalScope, t.personalComment AS personalComment,
              t.ideasScope AS ideasScope, t.lastUsedAt AS lastUsedAt, t.changeLimit AS changeLimit,
              t.pausedAt AS pausedAt, t.suspendedAt AS suspendedAt, t.approvalKinds AS approvalKinds, ${mfaMissingSql('u')} AS mfaMissing
         FROM api_tokens t JOIN users u ON u.id = t.userId
        WHERE ${match} AND u.isLocked = 0 AND (t.expiresAt IS NULL OR t.expiresAt > ?)`,
      [value, new Date()],
    );
    const row = rows[0];
    if (!row) return null;
    if (row.suspendedAt) throw new ForbiddenException(TOKEN_SUSPENDED);
    // Record usage at most once a minute to keep reads cheap.
    if (!row.lastUsedAt || Date.now() - new Date(row.lastUsedAt).getTime() > 60_000) {
      await this.repo.update(row.tokenId, { lastUsedAt: new Date() });
    }
    const limited = isOn(row.limited);
    return {
      id: row.id,
      username: row.username,
      role: row.role,
      tokenId: row.tokenId,
      tokenName: row.tokenName,
      scope: limited ? 'read' : toTokenScope(row.scope),
      ...(limited ? { limit: await this.limitOf(row) } : {}),
      mfaMissing: isOn(row.mfaMissing),
      changes: {
        limit: effectiveChangeLimit(row.changeLimit),
        pausedAt: row.pausedAt ? new Date(row.pausedAt) : null,
      },
      approvals: effectiveApprovalKinds(row.approvalKinds),
    };
  }

  private async limitOf(row: AuthRow): Promise<TokenLimit> {
    const projects = await this.projects.find({ where: { apiTokenId: row.tokenId } });
    return {
      projects: new Map(projects.map((p) => [p.projectId, { scope: toTokenScope(p.scope), comment: p.comment }])),
      personal: row.personalScope
        ? { scope: toTokenScope(row.personalScope), comment: isOn(row.personalComment) }
        : null,
      ideas: row.ideasScope ? toTokenScope(row.ideasScope) : null,
    };
  }

  private async own(id: number, userId: number): Promise<ApiToken> {
    const token = await this.repo.findOne({ where: { id, userId } });
    if (!token) throw new NotFoundException();
    return token;
  }

  /** `kept`: projects the token has already; they may stay even when the owner can no longer see them. */
  private async check(userId: number, access: TokenAccessDto, kept = new Set<number>()): Promise<void> {
    const chosen = access.projects ?? [];
    const any = chosen.length > 0 || access.personal != null || access.ideas != null;
    if (!access.limited) {
      if (any) throw new BadRequestException(TOKEN_NOT_LIMITED);
      return;
    }
    if (!any) throw new BadRequestException(TOKEN_EMPTY);
    for (const { projectId } of chosen) {
      if (!kept.has(projectId)) await this.access.assertProject(userId, projectId, Access.READ);
    }
  }

  private columns(access: TokenAccessDto): Partial<ApiToken> {
    const limited = access.limited === true;
    return {
      limited,
      scope: limited ? 'read' : (access.scope ?? 'read'),
      personalScope: access.personal?.scope ?? null,
      personalComment: access.personal?.comment === true,
      ideasScope: access.ideas ?? null,
      ...(access.changeLimit !== undefined ? { changeLimit: access.changeLimit } : {}),
      ...(access.approvalKinds !== undefined ? { approvalKinds: storedApprovalKinds(access.approvalKinds) } : {}),
    };
  }

  private async saveProjects(m: EntityManager, apiTokenId: number, access: TokenAccessDto): Promise<void> {
    const rows = (access.projects ?? []).map((p) => ({
      apiTokenId,
      projectId: p.projectId,
      scope: p.scope,
      comment: p.comment === true,
    }));
    if (rows.length) await m.getRepository(ApiTokenProject).insert(rows);
  }

  private async views(userId: number, tokens: ApiToken[]): Promise<ApiTokenView[]> {
    const ids = tokens.filter((t) => t.limited).map((t) => t.id);
    const rows = ids.length ? await this.projects.find({ where: { apiTokenId: In(ids) }, order: { id: 'ASC' } }) : [];
    const names = await this.projectNames(userId, [...new Set(rows.map((r) => r.projectId))]);
    return tokens.map((t) => ({
      id: t.id,
      name: t.name,
      tokenPrefix: t.tokenPrefix,
      createdAt: t.createdAt,
      expiresAt: t.expiresAt,
      lastUsedAt: t.lastUsedAt,
      limited: t.limited,
      scope: t.limited ? null : t.scope,
      projects: rows
        .filter((r) => r.apiTokenId === t.id)
        .map((r) => ({
          projectId: r.projectId,
          name: names.get(r.projectId) ?? null,
          scope: r.scope,
          comment: r.comment,
        })),
      personal: t.personalScope ? { scope: t.personalScope, comment: t.personalComment } : null,
      ideas: t.ideasScope,
      changeLimit: t.changeLimit ?? null,
      effectiveChangeLimit: effectiveChangeLimit(t.changeLimit),
      pausedAt: t.pausedAt ?? null,
      suspendedAt: t.suspendedAt ?? null,
      approvalKinds: effectiveApprovalKinds(t.approvalKinds),
    }));
  }

  /** The names of those projects the user can see. */
  private async projectNames(userId: number, ids: number[]): Promise<Map<number, string>> {
    if (!ids.length) return new Map();
    const levels = await this.access.levels(userId, ids);
    const visible = ids.filter((id) => (levels.get(id) ?? Access.NONE) >= Access.READ);
    const rows = await this.repo.manager
      .getRepository(Node)
      .find({ where: { id: In(visible) }, select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id, r.name ?? '']));
  }
}
