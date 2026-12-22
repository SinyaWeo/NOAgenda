import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import type { AddressInfo } from 'node:net';
import { In, IsNull, LessThan, Repository } from 'typeorm';
import {
  APPROVAL_HEADER,
  APPROVAL_REQUIRED,
  MAX_OPEN_PROPOSALS,
  PROPOSAL_TTL_MS,
  TOO_MANY_PROPOSALS,
} from '../../common/agent-approval';
import { canonicalBody, sealTicket } from '../../common/approval-ticket';
import type { AuthRequest, AuthUser } from '../../common/auth-user';
import { McpApi, McpApiError } from '../mcp/mcp-api';
import { Node } from '../node/node.entity';
import { NotificationService } from '../notification/notification.service';
import { AgentProposal, type ProposalResult, type ProposalStatus, type ProposalSummary } from './agent-proposal.entity';
import { nodeVersion, type Risk } from './approval-risk.service';

/** A proposal as its owner sees it: what was asked, and what came of it. Never the stored request. */
export interface ProposalView {
  id: number;
  kind: AgentProposal['kind'];
  status: ProposalStatus;
  apiTokenId: number | null;
  apiTokenName: string;
  summary: ProposalSummary;
  /** Pending only: something it touches has changed since, so it can no longer be approved. */
  changedSince?: boolean;
  result: ProposalResult | null;
  reason: string | null;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
}

/** A proposal as the token that made it sees it: no summary (it may name things outside the token's reach). */
export interface TokenProposalView {
  proposalId: number;
  kind: AgentProposal['kind'];
  status: ProposalStatus;
  result: ProposalResult | null;
  reason: string | null;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
}

export const PROPOSAL_DECIDED = 'This proposal has been answered already';
export const PROPOSAL_EXPIRED = 'This proposal has expired';
export const PROPOSAL_CHANGED = 'Something it is about has changed since it was asked; reject it or ask again';

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
/** A proposal still `running` after this was cut off (the process stopped while carrying it out). */
const RUNNING_STUCK_MS = 10 * 60 * 1000;
/** Answered proposals are kept this long for the owner and the agent to look up. */
const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_LIMIT = 100;

/**
 * Risky requests of API tokens, kept until the token's owner answers them. An approved one is sent again through the
 * app's own REST API, as the token, with a one-time ticket (common/approval-ticket.ts): so it does exactly what the
 * token could do at that moment, with every check, the change limit and the activity log, and never more.
 */
@Injectable()
export class AgentApprovalService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentApprovalService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(AgentProposal) private readonly repo: Repository<AgentProposal>,
    @InjectRepository(Node) private readonly nodes: Repository<Node>,
    private readonly notifications: NotificationService,
    private readonly http: HttpAdapterHost,
  ) {}

  onModuleInit() {
    const sweep = () => this.sweep().catch((e) => this.logger.warn(`Proposal sweep failed: ${(e as Error).message}`));
    void sweep();
    this.timer = setInterval(sweep, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Keep the request as a proposal, tell the owner, and answer the agent 202 (an exception, so the route never runs). */
  async propose(user: AuthUser, req: AuthRequest, risk: Risk): Promise<never> {
    const tokenId = user.apiTokenId!;
    const open = await this.repo.countBy({ apiTokenId: tokenId, status: 'pending' });
    if (open >= MAX_OPEN_PROPOSALS) throw new HttpException(TOO_MANY_PROPOSALS, HttpStatus.TOO_MANY_REQUESTS);
    const body = canonicalBody(req.body);
    const saved = await this.repo.save(
      this.repo.create({
        userId: user.userId,
        apiTokenId: tokenId,
        apiTokenName: (user.apiTokenName ?? '').slice(0, 100),
        kind: risk.kind,
        method: req.method.toUpperCase(),
        path: req.originalUrl,
        body: body === null ? null : (JSON.parse(body) as unknown),
        summary: risk.summary,
        versions: risk.versions,
        status: 'pending',
        expiresAt: new Date(Date.now() + PROPOSAL_TTL_MS),
      }),
    );
    void this.notifications.notify({
      type: 'approval_requested',
      recipients: [user.userId],
      actorId: null,
      nodeId: null,
      kind: 'token',
      title: saved.apiTokenName,
    });
    throw new HttpException(
      {
        statusCode: HttpStatus.ACCEPTED,
        approvalRequired: true,
        proposalId: saved.id,
        kind: saved.kind,
        expiresAt: saved.expiresAt,
        message: APPROVAL_REQUIRED,
      },
      HttpStatus.ACCEPTED,
    );
  }

  /** The approval ticket of the request being handled: valid once, while its proposal is being carried out. */
  async claim(proposalId: number, tokenId: number | undefined): Promise<void> {
    const res = await this.repo
      .createQueryBuilder()
      .update()
      .set({ ticketUsedAt: new Date() })
      .where({ id: proposalId, apiTokenId: tokenId, status: 'running', ticketUsedAt: IsNull() })
      .execute();
    if (!res.affected) throw new UnauthorizedException('Invalid approval');
  }

  async list(userId: number, pending: boolean): Promise<ProposalView[]> {
    const rows = await this.repo.find({
      where: { userId, status: pending ? 'pending' : In(['running', 'done', 'failed', 'rejected', 'expired']) },
      order: { id: 'DESC' },
      take: LIST_LIMIT,
    });
    const now = new Date();
    const live = rows.filter((p) => p.status === 'pending' && p.expiresAt > now);
    const changed = await this.changed(live);
    return rows
      .filter((p) => !pending || p.expiresAt > now)
      .map((p) => this.view(p, p.status === 'pending' ? changed.has(p.id) : undefined));
  }

  async pendingCount(userId: number): Promise<number> {
    return this.repo
      .createQueryBuilder('p')
      .where('p.userId = :userId AND p.status = :status AND p.expiresAt > :now', {
        userId,
        status: 'pending',
        now: new Date(),
      })
      .getCount();
  }

  /** Carry out an approved proposal, as the token that asked, and record what came of it. */
  async approve(userId: number, id: number): Promise<ProposalView> {
    const p = await this.own(userId, id);
    await this.assertOpen(p);
    if (p.apiTokenId === null) throw new ConflictException(PROPOSAL_DECIDED);
    if ((await this.changed([p])).has(p.id)) throw new ConflictException(PROPOSAL_CHANGED);
    const taken = await this.repo.update({ id: p.id, status: 'pending' }, { status: 'running', decidedAt: new Date() });
    if (!taken.affected) throw new ConflictException(PROPOSAL_DECIDED);
    const result = await this.carryOut(p);
    await this.repo.update(p.id, { status: result.status < 300 ? 'done' : 'failed', result });
    return this.view(await this.own(userId, id));
  }

  async reject(userId: number, id: number, reason?: string): Promise<ProposalView> {
    const p = await this.own(userId, id);
    await this.assertOpen(p);
    const done = await this.repo.update(
      { id: p.id, status: 'pending' },
      { status: 'rejected', decidedAt: new Date(), reason: reason?.trim() || null },
    );
    if (!done.affected) throw new ConflictException(PROPOSAL_DECIDED);
    return this.view(await this.own(userId, id));
  }

  /** For the token itself: its own proposals, newest first. */
  async listForToken(tokenId: number, status?: ProposalStatus): Promise<TokenProposalView[]> {
    const rows = await this.repo.find({
      where: { apiTokenId: tokenId, ...(status ? { status } : {}) },
      order: { id: 'DESC' },
      take: LIST_LIMIT,
    });
    return rows.map((p) => this.tokenView(p));
  }

  async getForToken(tokenId: number, id: number): Promise<TokenProposalView> {
    const p = await this.repo.findOneBy({ id, apiTokenId: tokenId });
    if (!p) throw new NotFoundException();
    return this.tokenView(p);
  }

  /** Expire what was not answered in time, cut off what a stopped process left running, forget old answers. */
  async sweep(now = new Date()): Promise<void> {
    await this.repo.update({ status: 'pending', expiresAt: LessThan(now) }, { status: 'expired' });
    await this.repo.update(
      { status: 'running', decidedAt: LessThan(new Date(now.getTime() - RUNNING_STUCK_MS)) },
      { status: 'failed', result: { status: 500, message: 'Interrupted' } },
    );
    await this.repo.delete({ expiresAt: LessThan(new Date(now.getTime() - KEEP_DAYS * DAY_MS)) });
  }

  private async carryOut(p: AgentProposal): Promise<ProposalResult> {
    const body = p.body === null || p.body === undefined ? null : JSON.stringify(p.body);
    const ticket = sealTicket({ proposalId: p.id, tokenId: p.apiTokenId!, method: p.method, path: p.path, body });
    const api = new McpApi(this.ownAddress(), { [APPROVAL_HEADER]: ticket });
    try {
      const answer = await api.call(p.method, p.path, p.body === null ? undefined : (p.body as object));
      const created = (answer.body as { id?: unknown } | null)?.id;
      return { status: answer.status, ...(typeof created === 'number' && p.method === 'POST' ? { id: created } : {}) };
    } catch (error) {
      if (error instanceof McpApiError) return { status: error.status, message: error.message };
      this.logger.error(`Proposal ${p.id} failed: ${(error as Error).message}`, (error as Error).stack);
      return { status: 500, message: 'The server failed to handle this request' };
    }
  }

  private async own(userId: number, id: number): Promise<AgentProposal> {
    const p = await this.repo.findOneBy({ id, userId });
    if (!p) throw new NotFoundException();
    return p;
  }

  private async assertOpen(p: AgentProposal): Promise<void> {
    if (p.status !== 'pending') throw new ConflictException(PROPOSAL_DECIDED);
    if (p.expiresAt <= new Date()) {
      await this.repo.update({ id: p.id, status: 'pending' }, { status: 'expired' });
      throw new ConflictException(PROPOSAL_EXPIRED);
    }
  }

  /** Which of the proposals touch something that has changed (or gone) since they were made. */
  private async changed(proposals: AgentProposal[]): Promise<Set<number>> {
    const ids = [...new Set(proposals.flatMap((p) => Object.keys(p.versions ?? {}).map(Number)))];
    if (!ids.length) return new Set();
    // Trashed ones too: their fingerprint differs, so they count as changed rather than as gone unnoticed.
    const nodes = await this.nodes.find({ where: { id: In(ids) }, withDeleted: true });
    const now = new Map(nodes.map((n) => [String(n.id), nodeVersion(n)]));
    return new Set(
      proposals.filter((p) => Object.entries(p.versions ?? {}).some(([id, at]) => now.get(id) !== at)).map((p) => p.id),
    );
  }

  private view(p: AgentProposal, changedSince?: boolean): ProposalView {
    return {
      id: p.id,
      kind: p.kind,
      status: p.status,
      apiTokenId: p.apiTokenId,
      apiTokenName: p.apiTokenName,
      summary: p.summary,
      ...(changedSince !== undefined ? { changedSince } : {}),
      result: p.result,
      reason: p.reason,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
      decidedAt: p.decidedAt,
    };
  }

  private tokenView(p: AgentProposal): TokenProposalView {
    return {
      proposalId: p.id,
      kind: p.kind,
      status: p.status,
      result: p.result,
      reason: p.reason,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
      decidedAt: p.decidedAt,
    };
  }

  /** This very process, over loopback. */
  private ownAddress(): string {
    const { port } = this.http.httpAdapter.getHttpServer().address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }
}
