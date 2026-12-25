import { ConflictException, HttpException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import type { Repository } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';
import { APPROVAL_HEADER, MAX_OPEN_PROPOSALS } from '../../../common/agent-approval';
import { openTicket } from '../../../common/approval-ticket';
import type { AuthRequest, AuthUser } from '../../../common/auth-user';
import { McpApi, McpApiError } from '../../mcp/mcp-api';
import type { Node } from '../../node/node.entity';
import type { NotificationService } from '../../notification/notification.service';
import { AgentApprovalService, PROPOSAL_CHANGED, PROPOSAL_DECIDED, PROPOSAL_EXPIRED } from '../agent-approval.service';
import type { ApiToken } from '../../api-token/api-token.entity';
import type { AgentProposal, ProposalBasis } from '../agent-proposal.entity';
import { nodeVersion, type ApprovalRiskService } from '../approval-risk.service';

const at = new Date('2026-12-01T10:00:00Z');
const later = () => new Date(Date.now() + 60_000);
const node = (title: string) => asMock<Node>({ id: 10, type: 'task', title, updatedAt: at, deletedAt: null });

const proposal = (over: Partial<AgentProposal> = {}): AgentProposal =>
  ({
    id: 4,
    userId: 1,
    apiTokenId: 7,
    apiTokenName: 'agent',
    kind: 'delete',
    method: 'DELETE',
    path: '/tasks/10',
    body: null,
    summary: { item: { id: 10, type: 'task', title: 'A' } },
    versions: { nodes: { '10': nodeVersion(node('A')) } },
    status: 'pending',
    result: null,
    reason: null,
    createdAt: at,
    updatedAt: at,
    expiresAt: later(),
    decidedAt: null,
    ticketUsedAt: null,
    ...over,
  }) as AgentProposal;

function build(rows: AgentProposal[] = [proposal()], title = 'A', token: Partial<ApiToken> | null = {}) {
  const qb = {
    update: jest.fn(),
    set: jest.fn(),
    where: jest.fn(),
    execute: jest.fn(async () => ({ affected: 1 })),
  };
  qb.update.mockReturnValue(qb);
  qb.set.mockReturnValue(qb);
  qb.where.mockReturnValue(qb);
  const repo = {
    countBy: jest.fn(async () => 0),
    find: jest.fn(async () => rows),
    create: jest.fn((x: object) => x),
    save: jest.fn(async (x: object) => ({ id: 9, ...x })),
    findOneBy: jest.fn(
      async (where: { id: number; userId?: number }) =>
        rows.find((r) => r.id === where.id && (where.userId === undefined || r.userId === where.userId)) ?? null,
    ),
    update: jest.fn(async (where: unknown, set: Partial<AgentProposal>) => {
      for (const r of rows) Object.assign(r, set);
      return { affected: 1 };
    }),
    delete: jest.fn(async () => ({})),
    createQueryBuilder: jest.fn(() => qb),
  };
  // Changed as soon as what it is about reads differently: `stillSo` itself is tested with ApprovalRiskService.
  const risks = {
    stillSo: jest.fn(async (_user: number, basis: ProposalBasis) =>
      Object.values(basis.nodes).every((v) => v === nodeVersion(node(title))),
    ),
  };
  const notifications = { notify: jest.fn(async () => undefined) };
  const http = { httpAdapter: { getHttpServer: () => ({ address: () => ({ port: 3999 }) }) } };
  const tokens = { findOneBy: jest.fn(async () => token), findOne: jest.fn(async () => token) };
  const svc = new AgentApprovalService(
    asMock<Repository<AgentProposal>>(repo),
    asMock<Repository<ApiToken>>(tokens),
    asMock<ApprovalRiskService>(risks),
    asMock<NotificationService>(notifications),
    asMock<HttpAdapterHost>(http),
  );
  return { svc, repo, qb, notifications, rows, risks };
}

const agent: AuthUser = asMock<AuthUser>({ userId: 1, apiTokenId: 7, apiTokenName: 'agent', viaApiToken: true });
const req = asMock<AuthRequest>({ method: 'delete', originalUrl: '/tasks/10', body: undefined, user: agent });
const risk = {
  kind: 'delete' as const,
  summary: { item: { id: 10, type: 'task', title: 'A' } },
  versions: { nodes: {} },
};

describe('AgentApprovalService', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('propose', () => {
    it('keeps the request, tells the owner and answers 202 with the proposal id', async () => {
      const { svc, repo, notifications } = build();
      const error = await svc.propose(agent, req, risk).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(202);
      expect((error as HttpException).getResponse()).toMatchObject({ approvalRequired: true, proposalId: 9 });
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ apiTokenId: 7, method: 'DELETE', path: '/tasks/10', body: null, status: 'pending' }),
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'approval_requested', recipients: [1], actorId: null, title: 'agent' }),
      );
    });

    it(`refuses more than ${MAX_OPEN_PROPOSALS} open ones per token (429), so a looping agent cannot flood its owner`, async () => {
      const { svc, repo } = build();
      repo.countBy.mockResolvedValue(MAX_OPEN_PROPOSALS);
      const error = (await svc.propose(agent, req, risk).catch((e: unknown) => e)) as HttpException;
      expect(error.getStatus()).toBe(429);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('approve', () => {
    it('carries it out as the token, with a ticket for exactly that request, and records the result', async () => {
      const { svc, rows } = build([
        proposal({
          method: 'POST',
          path: '/comments',
          body: { taskId: 10, content: 'hi' },
          kind: 'comment',
          versions: { nodes: {} },
        }),
      ]);
      const call = jest.spyOn(McpApi.prototype, 'call').mockResolvedValue({ status: 201, body: { id: 55 } });
      const view = await svc.approve(1, 4);
      expect(view).toMatchObject({ status: 'done', result: { status: 201, id: 55 } });
      expect(call).toHaveBeenCalledWith('POST', '/comments', { taskId: 10, content: 'hi' });
      const headers = (call.mock.contexts[0] as { credential: Record<string, string> }).credential;
      const ticket = openTicket(headers[APPROVAL_HEADER], {
        method: 'POST',
        originalUrl: '/comments',
        body: { taskId: 10, content: 'hi' },
      });
      expect(ticket).toMatchObject({ proposalId: 4, tokenId: 7 });
      expect(rows[0].decidedAt).toBeInstanceOf(Date);
    });

    it('records a refusal of the route as failed, with its message', async () => {
      const { svc } = build();
      jest.spyOn(McpApi.prototype, 'call').mockRejectedValue(new McpApiError(403, 'This API token is paused'));
      expect(await svc.approve(1, 4)).toMatchObject({
        status: 'failed',
        result: { status: 403, message: 'This API token is paused' },
      });
    });

    it("404s for someone else's proposal", async () => {
      const { svc } = build();
      await expect(svc.approve(2, 4)).rejects.toThrow(NotFoundException);
    });

    it('refuses one answered, expired, of a deleted token, or about something changed since', async () => {
      const call = jest.spyOn(McpApi.prototype, 'call');
      await expect(build([proposal({ status: 'rejected' })]).svc.approve(1, 4)).rejects.toThrow(PROPOSAL_DECIDED);
      const expired = build([proposal({ expiresAt: new Date(Date.now() - 1000) })]);
      await expect(expired.svc.approve(1, 4)).rejects.toThrow(PROPOSAL_EXPIRED);
      expect(expired.rows[0].status).toBe('expired');
      await expect(build([proposal({ apiTokenId: null })]).svc.approve(1, 4)).rejects.toThrow(ConflictException);
      const changed = build([proposal()], 'A, edited since');
      await expect(changed.svc.approve(1, 4)).rejects.toThrow(PROPOSAL_CHANGED);
      expect(changed.rows[0].status).toBe('pending');
      expect(call).not.toHaveBeenCalled();
    });

    it('a second approval racing in finds it taken', async () => {
      const { svc, repo } = build();
      repo.update.mockResolvedValueOnce({ affected: 0 });
      await expect(svc.approve(1, 4)).rejects.toThrow(PROPOSAL_DECIDED);
    });
  });

  it('the list says which can no longer be approved, and never what that was worked out from', async () => {
    const changed = proposal({ id: 5, versions: { nodes: { '10': 'x' }, readers: { parentId: 1, ids: [2] } } });
    const list = await build([proposal(), changed]).svc.list(1, true);
    expect(list.map((p) => [p.id, p.changedSince])).toEqual([
      [4, false],
      [5, true],
    ]);
    for (const p of list) expect(p).not.toHaveProperty('versions');
  });

  it('reject keeps the reason for the agent', async () => {
    const { svc } = build();
    expect(await svc.reject(1, 4, '  not now ')).toMatchObject({ status: 'rejected', reason: 'not now' });
    await expect(svc.reject(1, 4)).rejects.toThrow(PROPOSAL_DECIDED);
  });

  it('a ticket works once, and only while its proposal is being carried out', async () => {
    const { svc, qb } = build();
    await svc.claim(4, 7);
    expect(qb.where).toHaveBeenCalledWith(expect.objectContaining({ id: 4, apiTokenId: 7, status: 'running' }));
    qb.execute.mockResolvedValueOnce({ affected: 0 });
    await expect(svc.claim(4, 7)).rejects.toThrow(UnauthorizedException);
  });

  it('the token sees only its own proposals, without the summary', async () => {
    const { svc } = build();
    const view = await svc.getForToken(7, 4);
    expect(view).toMatchObject({ proposalId: 4, kind: 'delete', status: 'pending' });
    expect(view).not.toHaveProperty('summary');
  });
});
