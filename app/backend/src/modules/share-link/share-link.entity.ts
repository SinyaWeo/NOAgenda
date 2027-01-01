import { Entity, Column, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { User } from '../user/user.entity';
import { Node } from '../node/node.entity';

/**
 * A secret URL that shows one project or task (and everything below it) read-only to anyone who has it,
 * without an account. Only the node's owner may create one; it stops working when the creator no longer
 * owns the node, the account is locked, it expires, or an admin turns public links off.
 */
@Entity('share_links')
export class ShareLink extends BaseEntity {
  @ForeignKey(() => Node, { name: 'FK_share_links_nodeId', onDelete: 'CASCADE' })
  @Index('IDX_share_links_nodeId')
  @Column()
  nodeId!: number;

  @ForeignKey(() => User, { name: 'FK_share_links_createdBy', onDelete: 'CASCADE' })
  @Index('IDX_share_links_createdBy')
  @Column()
  createdBy!: number;

  /** SHA-256 of the raw token in the URL (the raw value is shown once, at creation). */
  @Index('UQ_share_links_tokenHash', { unique: true })
  @Column({ length: 64 })
  tokenHash!: string;

  /** First characters of the raw token, so links can be told apart. */
  @Column({ length: 16 })
  tokenPrefix!: string;

  /** The documents of everything it shows can be read too, also ones added later. */
  @Column({ default: false })
  includesDocuments!: boolean;

  /** After this the link answers 404; null = until revoked. */
  @Column({ nullable: true, type: 'datetime' })
  expiresAt!: Date | null;

  @Column({ nullable: true, type: 'datetime' })
  lastUsedAt!: Date | null;
}
