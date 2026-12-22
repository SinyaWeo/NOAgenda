import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { ProposalStatus } from '../agent-proposal.entity';

export const PROPOSAL_STATUSES = [
  'pending',
  'running',
  'done',
  'failed',
  'rejected',
  'expired',
] as const satisfies readonly ProposalStatus[];

export class ApprovalListQueryDto {
  /** `pending` (default): waiting for an answer; `decided`: answered, expired or carried out. */
  @IsOptional()
  @IsIn(['pending', 'decided'])
  show?: 'pending' | 'decided';
}

export class RejectProposalDto {
  /** Why, for the agent. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class TokenProposalQueryDto {
  @IsOptional()
  @IsIn(PROPOSAL_STATUSES)
  status?: ProposalStatus;
}
