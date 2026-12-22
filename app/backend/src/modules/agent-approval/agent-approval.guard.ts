import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApprovalKind } from '../../common/agent-approval';
import type { AuthRequest } from '../../common/auth-user';
import { NEEDS_APPROVAL_KEY } from '../../common/decorators/needs-approval.decorator';
import { AgentApprovalService } from './agent-approval.service';
import { ApprovalRiskService } from './approval-risk.service';

/**
 * Global, after TokenChangeLimitGuard: an API token's request to a route marked @NeedsApproval() that is risky (and
 * that the token asks approval for) is kept as a proposal for its owner and answered 202 instead of being carried out.
 * The request that carries out an approved proposal (approval ticket) passes, once. Sessions are never asked.
 */
@Injectable()
export class AgentApprovalGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly risks: ApprovalRiskService,
    private readonly approvals: AgentApprovalService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const user = req.user;
    if (!user?.viaApiToken) return true;
    if (user.approvalProposalId !== undefined) {
      await this.approvals.claim(user.approvalProposalId, user.apiTokenId);
      return true;
    }
    const marked = this.reflector.getAllAndOverride<ApprovalKind[]>(NEEDS_APPROVAL_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const kinds = (marked ?? []).filter((k) => user.apiTokenApprovals?.includes(k));
    if (!kinds.length) return true;
    const risk = await this.risks.assess(kinds, req);
    if (!risk) return true;
    return this.approvals.propose(user, req, risk);
  }
}
