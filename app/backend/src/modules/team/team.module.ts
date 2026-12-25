import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Team } from './team.entity';
import { TeamMember } from '../team-member/team-member.entity';
import { TeamService } from './team.service';
import { TeamAccessService } from './team-access.service';
import { UserModule } from '../user/user.module';
import { TeamController } from './team.controller';
import { MfaModule } from '../mfa/mfa.module';
import { NodeModule } from '../node/node.module';
import { SessionModule } from '../session/session.module';

@Module({
  imports: [UserModule, TypeOrmModule.forFeature([Team, TeamMember]), MfaModule, NodeModule, SessionModule],
  providers: [TeamService, TeamAccessService],
  controllers: [TeamController],
  exports: [TeamService, TeamAccessService],
})
export class TeamModule {}
