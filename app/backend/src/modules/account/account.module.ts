import { Module } from '@nestjs/common';
import { NodeModule } from '../node/node.module';
import { AccountService } from './account.service';
import { DataExportService } from './data-export.service';

@Module({
  imports: [NodeModule],
  providers: [AccountService, DataExportService],
  exports: [AccountService, DataExportService],
})
export class AccountModule {}
