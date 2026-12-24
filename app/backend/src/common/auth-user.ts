import type { Request } from 'express';
import type { ApprovalKind } from './agent-approval';
import type { TokenChangeState } from './token-change-limit';
import type { TokenLimit, TokenNeed } from './token-limit';
import type { UserRole } from '../modules/user/user-role.enum';

/** What the 'jwt' passport strategy attaches to `req.user` (session JWT or API token). */
export interface AuthUser {
  userId: number;
  username: string;
  role: UserRole;
  sessionId?: number;
  apiTokenId?: number;
  apiTokenScope?: string;
  /** Only for a token limited to chosen projects: what it may reach. `apiTokenScope` says nothing then. */
  apiTokenLimit?: TokenLimit;
  /** What the route being handled needs of a limited token (set by JwtAuthGuard, read by NodeAccessService). */
  apiTokenNeed?: TokenNeed;
  /** What the user called the token: shown in the activity log as who made a change. */
  apiTokenName?: string;
  /** The token's limit on changes per hour (TokenChangeLimitGuard). */
  apiTokenChanges?: TokenChangeState;
  /** Changes the token may still make this hour, set by TokenChangeLimitGuard on a changing route with a limit. */
  apiTokenChangesLeft?: number;
  /** What the token's owner must approve before it is done (AgentApprovalGuard). */
  apiTokenApprovals?: ApprovalKind[];
  /** The request carries out this approved proposal (an approval ticket, see common/approval-ticket.ts). */
  approvalProposalId?: number;
  viaApiToken?: boolean;
  /** Must use two-factor authentication and has not set it up (see MfaEnrollmentGuard). */
  mfaMissing?: boolean;
}

/** An express request that has passed the global JWT guard. */
export type AuthRequest = Request & { user: AuthUser };

/** Set by UploadPrecheckGuard once the `taskId` query parameter has been validated. */
export type UploadRequest = AuthRequest & { uploadTaskId?: number };
