import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NodeModule } from '../node/node.module';
import { ChecklistItem } from './checklist-item.entity';
import { ChecklistItemService } from './checklist-item.service';
import { ChecklistItemController } from './checklist-item.controller';

@Module({
  imports: [NodeModule, TypeOrmModule.forFeature([ChecklistItem])],
  providers: [ChecklistItemService],
  controllers: [ChecklistItemController],
  exports: [ChecklistItemService],
})
export class ChecklistItemModule {}
