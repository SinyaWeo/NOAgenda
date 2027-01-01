import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Node } from '../node/node.entity';
import { NodeModule } from '../node/node.module';
import { NodeRevisionModule } from '../node-revision/node-revision.module';
import { IdeaTeam } from './idea-team.entity';
import { IdeaService } from './idea.service';
import { IdeaController } from './idea.controller';
import { IdeaDocumentController } from './idea-document.controller';
import { DocumentModule } from '../document/document.module';
import { TaskModule } from '../task/task.module';
import { ProjectModule } from '../project/project.module';
import { IdempotencyModule } from '../idempotency/idempotency.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Node, IdeaTeam]),
    NodeModule,
    NodeRevisionModule,
    DocumentModule,
    TaskModule,
    ProjectModule,
    IdempotencyModule,
  ],
  providers: [IdeaService],
  exports: [IdeaService],
  controllers: [IdeaController, IdeaDocumentController],
})
export class IdeaModule {}
