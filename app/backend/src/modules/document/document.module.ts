import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NodeModule } from '../node/node.module';
import { DocumentRevision } from './document-revision.entity';
import { DocumentTrashController, NodeDocumentController } from './document.controller';
import { Document } from './document.entity';
import { DocumentService } from './document.service';

@Module({
  imports: [NodeModule, TypeOrmModule.forFeature([Document, DocumentRevision])],
  providers: [DocumentService],
  controllers: [NodeDocumentController, DocumentTrashController],
  exports: [DocumentService],
})
export class DocumentModule {}
