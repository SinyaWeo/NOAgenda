import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserSession } from './session.entity';
import { SessionService } from './session.service';
import { ReauthLimitService } from './reauth-limit.service';
import { SessionController } from './session.controller';

@Module({
  imports: [TypeOrmModule.forFeature([UserSession])],
  providers: [SessionService, ReauthLimitService],
  controllers: [SessionController],
  exports: [SessionService, ReauthLimitService],
})
export class SessionModule {}
