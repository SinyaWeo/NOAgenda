import { Entity, Column, Index, ForeignKey } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { encryptedColumn } from '@common/secret-box';
import { Node } from '../node/node.entity';
import { User } from '../user/user.entity';

@Entity()
export class Webhook extends BaseEntity {
  /** Delivery address. Encrypted at rest: chat-service hook URLs (Slack, Discord, ...) carry their own credential. */
  @Column({ type: 'text', transformer: encryptedColumn('webhook.url') })
  url!: string;

  @Column()
  event!: string;

  /** HMAC signing secret. Encrypted at rest (it must be readable to sign deliveries, so it cannot be hashed). */
  @Column({ type: 'text', nullable: true, transformer: encryptedColumn('webhook.secret') })
  secret?: string | null;

  @Column({ default: true })
  active!: boolean;

  /** When a password reset switched it off (`active` = false); cleared when it is switched on again. */
  @Column({ type: 'datetime', nullable: true })
  suspendedAt?: Date | null;

  @Column({ type: 'json', nullable: true })
  config?: Record<string, unknown>;

  /** Outcome of the latest delivery attempt: HTTP status, or null when it never got a response. */
  @Column({ type: 'int', nullable: true })
  lastStatus?: number | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  lastError?: string | null;

  @Column({ type: 'datetime', nullable: true })
  lastDeliveryAt?: Date | null;

  /** Failed deliveries in a row; the webhook is switched off after too many over too long a time. */
  @Column({ type: 'int', default: 0 })
  failureCount!: number;

  /** When that row of failures began; null while deliveries arrive. */
  @Column({ type: 'datetime', nullable: true })
  failingSince?: Date | null;

  /** When deliveries were last given up because too many were waiting. */
  @Column({ type: 'datetime', nullable: true })
  droppedAt?: Date | null;

  /** Scoping: set when this webhook belongs to a project */
  @ForeignKey(() => Node, { name: 'FK_webhook_projectId', onDelete: 'CASCADE' })
  @Index('IDX_webhook_projectId')
  @Column({ nullable: true, type: 'int' })
  projectId?: number;

  /**
   * Project webhooks: the Manager who added it (or last saved it). It sends only while they manage the project; null:
   * added before this was recorded, so it keeps sending. Goes with their account.
   */
  @ForeignKey(() => User, { name: 'FK_webhook_createdBy', onDelete: 'CASCADE' })
  @Index('IDX_webhook_createdBy')
  @Column({ nullable: true, type: 'int' })
  createdBy?: number | null;

  /** Scoping: set for user-level (global) webhooks */
  @ForeignKey(() => User, { name: 'FK_webhook_userId', onDelete: 'CASCADE' })
  @Index('IDX_webhook_userId')
  @Column({ nullable: true, type: 'int' })
  userId?: number;
}
