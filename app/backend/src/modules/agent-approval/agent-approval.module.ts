import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiToken } from '../api-token/api-token.entity';
import { Node } from '../node/node.entity';
import { NodeModule } from '../node/node.module';
import { NotificationModule } from '../notification/notification.module';
import { TeamModule } from '../team/team.module';
import { UserModule } from '../user/user.module';
import { AgentApprovalController, TokenProposalController } from './agent-approval.controller';
import { AgentApprovalService } from './agent-approval.service';
import { AgentProposal } from './agent-proposal.entity';
import { ApprovalRiskService } from './approval-risk.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([AgentProposal, ApiToken, Node]),
    NodeModule,
    NotificationModule,
    TeamModule,
    UserModule,
  ],
  providers: [AgentApprovalService, ApprovalRiskService],
  controllers: [AgentApprovalController, TokenProposalController],
  exports: [AgentApprovalService, ApprovalRiskService],
})
export class AgentApprovalModule {}
