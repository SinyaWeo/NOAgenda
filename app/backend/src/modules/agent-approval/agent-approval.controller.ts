import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import type { AuthRequest } from '../../common/auth-user';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { AgentApprovalService, type ProposalView, type TokenProposalView } from './agent-approval.service';
import { ApprovalListQueryDto, RejectProposalDto, TokenProposalQueryDto } from './dto/agent-approval.dto';
import { OnlyApiTokenGuard } from './only-api-token.guard';

/**
 * What API tokens asked to do, for their owner to approve or reject. Only a signed-in user, never a token: an agent
 * must not be able to approve itself.
 */
@Controller('approvals')
@UseGuards(NoApiTokenGuard)
export class AgentApprovalController {
  constructor(private readonly approvals: AgentApprovalService) {}

  @Get()
  list(@Query() q: ApprovalListQueryDto, @Request() req: AuthRequest): Promise<ProposalView[]> {
    return this.approvals.list(req.user.userId, q.show !== 'decided');
  }

  /** For the counter in the menu. */
  @Get('count')
  async count(@Request() req: AuthRequest): Promise<{ pending: number }> {
    return { pending: await this.approvals.pendingCount(req.user.userId) };
  }

  /** Carry it out now, as the token that asked; answers with what came of it. */
  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  approve(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<ProposalView> {
    return this.approvals.approve(req.user.userId, id);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: RejectProposalDto,
    @Request() req: AuthRequest,
  ): Promise<ProposalView> {
    return this.approvals.reject(req.user.userId, id, body.reason);
  }
}

/** For the token itself: what became of what it asked (status and result only). */
@Controller('approvals/mine')
@UseGuards(OnlyApiTokenGuard)
@LimitedTokens('open')
export class TokenProposalController {
  constructor(private readonly approvals: AgentApprovalService) {}

  @Get()
  list(@Query() q: TokenProposalQueryDto, @Request() req: AuthRequest): Promise<TokenProposalView[]> {
    return this.approvals.listForToken(req.user.apiTokenId!, q.status);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<TokenProposalView> {
    return this.approvals.getForToken(req.user.apiTokenId!, id);
  }
}
