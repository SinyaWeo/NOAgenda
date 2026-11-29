import { Module } from '@nestjs/common';
import { NodeModule } from '../node/node.module';
import { TemplateModule } from '../template/template.module';
import { ImportService } from './import.service';
import { ImportController } from './import.controller';

@Module({
  imports: [NodeModule, TemplateModule],
  providers: [ImportService],
  controllers: [ImportController],
})
export class ImportModule {}
