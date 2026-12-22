import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { asMock, authReq } from '../../../common/__tests__/test-utils';
import type { AuthRequest, AuthUser } from '../../../common/auth-user';
import { NEEDS_APPROVAL_KEY } from '../../../common/decorators/needs-approval.decorator';
import { AgentApprovalGuard } from '../agent-approval.guard';
import type { AgentApprovalService } from '../agent-approval.service';
import type { ApprovalRiskService } from '../approval-risk.service';

function build(kinds: string[] | undefined, user: Partial<AuthUser>, risky = true) {
  const handler = () => undefined;
  if (kinds) Reflect.defineMetadata(NEEDS_APPROVAL_KEY, kinds, handler);
  const req: AuthRequest = authReq(2, user);
  const context = asMock<ExecutionContext>({
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => class {},
  });
  const risk = { kind: 'delete', summary: {}, versions: {} };
  const risks = { assess: jest.fn(async () => (risky ? risk : null)) };
  const approvals = {
    claim: jest.fn(async () => undefined),
    propose: jest.fn(async () => {
      throw new Error('202');
    }),
  };
  const guard = new AgentApprovalGuard(
    new Reflector(),
    asMock<ApprovalRiskService>(risks),
    asMock<AgentApprovalService>(approvals),
  );
  return { run: () => guard.canActivate(context), risks, approvals, risk, req };
}

const token = { viaApiToken: true, apiTokenId: 7, apiTokenApprovals: ['delete', 'move', 'comment', 'bulk'] as const };

describe('AgentApprovalGuard', () => {
  it('never asks a signed-in user', async () => {
    const { run, risks } = build(['delete'], {});
    await expect(run()).resolves.toBe(true);
    expect(risks.assess).not.toHaveBeenCalled();
  });

  it('lets a token through routes that are not marked, and kinds it does not ask for', async () => {
    let t = build(undefined, { ...token, apiTokenApprovals: [...token.apiTokenApprovals] });
    await expect(t.run()).resolves.toBe(true);
    t = build(['delete'], { ...token, apiTokenApprovals: ['move'] });
    await expect(t.run()).resolves.toBe(true);
    expect(t.risks.assess).not.toHaveBeenCalled();
  });

  it('asks only about the kinds the token has on, and passes what is not risky', async () => {
    const t = build(['bulk', 'move'], { ...token, apiTokenApprovals: ['move'] }, false);
    await expect(t.run()).resolves.toBe(true);
    expect(t.risks.assess).toHaveBeenCalledWith(['move'], t.req);
  });

  it('keeps a risky request as a proposal instead of carrying it out', async () => {
    const t = build(['delete'], { ...token, apiTokenApprovals: [...token.apiTokenApprovals] });
    await expect(t.run()).rejects.toThrow('202');
    expect(t.approvals.propose).toHaveBeenCalledWith(t.req.user, t.req, t.risk);
  });

  it('lets the approved request through once its ticket is claimed, without asking again', async () => {
    const t = build(['delete'], { ...token, apiTokenApprovals: [...token.apiTokenApprovals], approvalProposalId: 4 });
    await expect(t.run()).resolves.toBe(true);
    expect(t.approvals.claim).toHaveBeenCalledWith(4, 7);
    expect(t.risks.assess).not.toHaveBeenCalled();
    t.approvals.claim.mockRejectedValueOnce(new Error('used'));
    await expect(t.run()).rejects.toThrow('used');
  });
});
