import { Module } from '@nestjs/common';
import { ProjectService } from './project.service';
import { ProjectController } from './project.controller';
import { NodeModule } from '../node/node.module';
import { ProjectTeamModule } from '../project-team/project-team.module';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { UserModule } from '../user/user.module';
import { NodeRevisionModule } from '../node-revision/node-revision.module';

@Module({
  imports: [NodeModule, ProjectTeamModule, AppSettingsModule, UserModule, NodeRevisionModule],
  providers: [ProjectService],
  controllers: [ProjectController],
  exports: [ProjectService],
})
export class ProjectModule {}
