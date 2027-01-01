import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { Document } from './document.entity';

/** One saved state of a document, the current one included. Written in the transaction that saves the document. */
@Entity('document_revisions')
@Index('IDX_document_revisions_document', ['documentId', 'id'])
@Index('IDX_document_revisions_actor', ['actorId', 'id'])
export class DocumentRevision extends BaseEntity {
  @ForeignKey(() => Document, { name: 'FK_document_revisions_documentId', onDelete: 'CASCADE' })
  @Column({ type: 'int' })
  documentId!: number;

  @Column({ type: 'int' })
  version!: number;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'mediumtext' })
  content!: string;

  @Column({ type: 'int', nullable: true })
  actorId!: number | null;

  /** A snapshot, forgotten with the account (AccountService.forgetInHistory). */
  @Column({ type: 'varchar', length: 100, nullable: true })
  actorName!: string | null;
}
