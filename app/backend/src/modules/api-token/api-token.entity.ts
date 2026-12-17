import { Entity, Column, ForeignKey } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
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

  @Column({ nullable: true, type: 'datetime' })
  expiresAt?: Date;

  @Column({ nullable: true, type: 'datetime' })
  lastUsedAt?: Date;
}
