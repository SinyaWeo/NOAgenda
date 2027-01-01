import { Module } from '@nestjs/common';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { DocumentModule } from '../document/document.module';
import { NodeModule } from '../node/node.module';

@Module({
  imports: [NodeModule, DocumentModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
