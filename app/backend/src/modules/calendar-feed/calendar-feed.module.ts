import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CalendarFeed } from './calendar-feed.entity';
import { Node } from '../node/node.entity';
import { NodeModule } from '../node/node.module';
import { TaskModule } from '../task/task.module';
import { CalendarFeedService } from './calendar-feed.service';
import { CalendarFeedController, CalendarSubscriptionController } from './calendar-feed.controller';

@Module({
  imports: [TypeOrmModule.forFeature([CalendarFeed, Node]), NodeModule, TaskModule],
  providers: [CalendarFeedService],
  controllers: [CalendarSubscriptionController, CalendarFeedController],
  exports: [CalendarFeedService],
})
export class CalendarFeedModule {}
