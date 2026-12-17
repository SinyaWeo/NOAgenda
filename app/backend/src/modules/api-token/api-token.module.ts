import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NodeModule } from '../node/node.module';
import { ApiToken } from './api-token.entity';
import { ApiTokenProject } from './api-token-project.entity';
import { ApiTokenService } from './api-token.service';
import { ApiTokenController } from './api-token.controller';

@Module({
  imports: [TypeOrmModule.forFeature([ApiToken, ApiTokenProject]), NodeModule],
  providers: [ApiTokenService],
  controllers: [ApiTokenController],
  exports: [ApiTokenService],
})
export class ApiTokenModule {}
