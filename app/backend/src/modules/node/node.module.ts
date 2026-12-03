import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Node } from './node.entity';
import { ChecklistItem } from '../checklist-item/checklist-item.entity';
import { NodeService } from './node.service';
import { NodeAccessService } from './node-access.service';
import { NodeController } from './node.controller';
import { NodeTrashService } from './node-trash.service';
import { NodeTrashController } from './node-trash.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Node, ChecklistItem])],
  providers: [NodeService, NodeAccessService, NodeTrashService],
  controllers: [NodeController, NodeTrashController],
  exports: [NodeService, NodeAccessService],
})
export class NodeModule {}
