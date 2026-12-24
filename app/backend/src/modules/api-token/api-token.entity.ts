import { Entity, Column, ForeignKey } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import type { ApprovalKind } from '../../common/agent-approval';
import type { TokenScope } from '../../common/token-scope';
import { User } from '../user/user.entity';

@Entity('api_tokens')
export class ApiToken extends BaseEntity {
  @ForeignKey(() => User, { name: 'FK_api_tokens_userId', onDelete: 'CASCADE' })
  @Column()
  userId!: number;

  @Column()
  name!: string;

  /** SHA-256 of the raw token (the raw value is shown once, at creation). */
  @Column({ unique: true })
  token!: string;

  /** First characters of the raw token, so users can tell tokens apart. */
  @Column({ nullable: true, length: 16 })
  tokenPrefix?: string;

  /** What the token may do, at most what its owner may; admin routes are never reachable with a token. */
  @Column({ type: 'varchar', length: 10, default: 'read' })
  scope!: TokenScope;

  /** Only what is listed (`api_token_projects`, and the two areas below), and `scope` does not count. */
  @Column({ default: false })
  limited!: boolean;

  /** Limited token: tasks outside any project (the Inbox included); null = out of reach. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  personalScope!: TokenScope | null;

  @Column({ default: false })
  personalComment!: boolean;

  /** Limited token: the owner's ideas; null = out of reach. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  ideasScope!: TokenScope | null;

  /** Changes allowed per hour; null: the default (`TOKEN_CHANGE_LIMIT`), 0: no limit. */
  @Column({ type: 'int', nullable: true })
  changeLimit!: number | null;

  /** Set when the token reached its change limit: it may only read until its owner resumes it in the app. */
  @Column({ type: 'datetime', nullable: true })
  pausedAt!: Date | null;

  /** When its owner last resumed it: changes before this no longer count against the limit. */
  @Column({ type: 'datetime', nullable: true })
  resumedAt!: Date | null;

  /** Set by a password reset: it does nothing at all, not even read, until its owner resumes it in the app. */
  @Column({ type: 'datetime', nullable: true })
  suspendedAt!: Date | null;

  /** What its owner must approve before it is done (`common/agent-approval.ts`); null: all of it. */
  @Column({ type: 'json', nullable: true })
  approvalKinds!: ApprovalKind[] | null;

  @Column({ nullable: true, type: 'datetime' })
  expiresAt?: Date;

  @Column({ nullable: true, type: 'datetime' })
  lastUsedAt?: Date;
}
