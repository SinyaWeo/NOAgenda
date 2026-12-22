import { SetMetadata } from '@nestjs/common';
import type { ApprovalKind } from '../agent-approval';

export const NEEDS_APPROVAL_KEY = 'needsApproval';

/**
 * An API token's request to this route may be risky in these ways; `AgentApprovalGuard` asks `ApprovalRiskService`
 * whether this very request is (a move within one project tree is not, for instance), and keeps it as a proposal for
 * the token's owner if so. A jest test lists every such route (agent-approval-routes.spec.ts).
 */
export const NeedsApproval = (...kinds: ApprovalKind[]) => SetMetadata(NEEDS_APPROVAL_KEY, kinds);
