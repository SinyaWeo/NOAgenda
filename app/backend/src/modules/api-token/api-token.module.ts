import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NodeModule } from '../node/node.module';
import { ApiToken } from './api-token.entity';
import { ApiTokenProject } from './api-token-project.entity';
import { ApiTokenService } from './api-token.service';
import { ApiTokenController } from './api-token.controller';
import { SessionModule } from '../session/session.module';
import { NotificationModule } from '../notification/notification.module';
import { TokenChangeLimitService } from './token-change-limit.service';

@Module({
  imports: [TypeOrmModule.forFeature([ApiToken, ApiTokenProject]), NodeModule, NotificationModule, SessionModule],
  providers: [ApiTokenService, TokenChangeLimitService],
  controllers: [ApiTokenController],
  exports: [ApiTokenService, TokenChangeLimitService],
})
export class ApiTokenModule {}
