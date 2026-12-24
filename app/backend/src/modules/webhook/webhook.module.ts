import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Webhook } from './webhook.entity';
import { WebhookService } from './webhook.service';
import { WebhookController } from './webhook.controller';
import { NodeModule } from '../node/node.module';
import { UserModule } from '../user/user.module';
import { Node } from '../node/node.entity';
import { NotificationModule } from '../notification/notification.module';
import { WebhookDispatcher } from './webhook-dispatcher.service';

@Module({
  imports: [TypeOrmModule.forFeature([Webhook, Node]), NodeModule, UserModule, NotificationModule],
  providers: [WebhookService, WebhookDispatcher],
  controllers: [WebhookController],
  exports: [WebhookService],
})
export class WebhookModule {}
