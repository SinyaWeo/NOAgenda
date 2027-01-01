import { Column, DeleteDateColumn, Entity, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { Node } from '../node/node.entity';
import { User } from '../user/user.entity';

/** A Markdown text that belongs to a task, project or idea. Who may open it is decided by that item alone. */
@Entity('documents')
export class Document extends BaseEntity {
  /** Set while the document is in the trash (hidden from every normal query). One of a trashed item has none. */
  @Index('IDX_documents_deletedAt')
  @DeleteDateColumn({ type: 'datetime', precision: 6 })
  deletedAt?: Date | null;

  @Column({ nullable: true, type: 'int' })
  deletedBy?: number | null;

  @ForeignKey(() => Node, { name: 'FK_documents_nodeId', onDelete: 'CASCADE' })
  @Index('IDX_documents_nodeId')
  @Column({ type: 'int' })
  nodeId!: number;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'mediumtext' })
  content!: string;

  /** The place among the item's documents, the same for everybody. A reserved word in SQL: write it in backticks. */
  @Column({ type: 'double' })
  order!: number;

  /** Goes up with every change of the title or text (not of the place): an edit says which one it started from. */
  @Column({ type: 'int', default: 1 })
  version!: number;

  @ForeignKey(() => User, { name: 'FK_documents_createdBy', onDelete: 'SET NULL' })
  @Index('IDX_documents_createdBy')
  @Column({ nullable: true, type: 'int' })
  createdBy?: number | null;

  /** Who saved the title or text last. */
  @ForeignKey(() => User, { name: 'FK_documents_updatedBy', onDelete: 'SET NULL' })
  @Index('IDX_documents_updatedBy')
  @Column({ nullable: true, type: 'int' })
  updatedBy?: number | null;
}
