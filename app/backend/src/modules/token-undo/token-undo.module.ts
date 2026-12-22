import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Activity } from '../activity/activity.entity';
import { ApiToken } from '../api-token/api-token.entity';
import { NodeModule } from '../node/node.module';
import { TokenUndoController } from './token-undo.controller';
import { TokenUndoService } from './token-undo.service';

@Module({
  imports: [TypeOrmModule.forFeature([Activity, ApiToken]), NodeModule],
  providers: [TokenUndoService],
  controllers: [TokenUndoController],
})
export class TokenUndoModule {}
