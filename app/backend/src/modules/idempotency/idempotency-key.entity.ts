import { Column, CreateDateColumn, Entity, ForeignKey, Index, PrimaryGeneratedColumn } from 'typeorm';
import { User } from '../user/user.entity';

/**
 * A creation request the client may send more than once (a change made offline and sent again after its answer
 * was lost): the key the client chose, and what the first request created. Kept for a week
 * (`IdempotencyService`).
 */
@Entity('idempotency_keys')
@Index('UQ_idempotency_keys_user_scope_key', ['userId', 'scope', 'key'], { unique: true })
export class IdempotencyKey {
  @PrimaryGeneratedColumn()
  id!: number;

  @ForeignKey(() => User, { name: 'FK_idempotency_keys_userId', onDelete: 'CASCADE' })
  @Column()
  userId!: number;

  /** What kind of thing the request creates, e.g. `task` or `idea`. */
  @Column({ length: 32 })
  scope!: string;

  @Column({ length: 64 })
  key!: string;

  /** Id of what the first request created; null while that request is still running. */
  @Column({ type: 'int', nullable: true })
  resourceId!: number | null;

  @Index('IDX_idempotency_keys_createdAt')
  @CreateDateColumn()
  createdAt!: Date;
}
