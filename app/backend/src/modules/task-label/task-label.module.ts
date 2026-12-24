import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LabelModule } from '../label/label.module';
import { TaskLabel } from './task-label.entity';
import { TaskLabelService } from './task-label.service';

/** Labels on tasks. `TaskLabelController` is declared by `TaskModule`, which also labels new tasks through this service. */
@Module({
  imports: [LabelModule, TypeOrmModule.forFeature([TaskLabel])],
  providers: [TaskLabelService],
  exports: [TaskLabelService],
})
export class TaskLabelModule {}
