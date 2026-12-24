import { Entity, Column, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { User } from '../user/user.entity';
import { OidcProvider } from './oidc-provider.entity';

/**
 * An account at an identity provider linked to a user. Sign-in matches on provider + `sub` only, never on the
 * email address (which can change, or differ from the user's own: it is kept for display).
 */
@Entity('user_identities')
@Index('UQ_user_identities_provider_subject', ['providerId', 'subject'], { unique: true })
@Index('UQ_user_identities_user_provider', ['userId', 'providerId'], { unique: true })
export class UserIdentity extends BaseEntity {
  @ForeignKey(() => User, { name: 'FK_user_identities_userId', onDelete: 'CASCADE' })
  @Column()
  userId!: number;

  @ForeignKey(() => OidcProvider, { name: 'FK_user_identities_providerId', onDelete: 'CASCADE' })
  @Column()
  providerId!: number;

  /**
   * The provider's stable user id (`sub` claim): case-sensitive, compared exactly. The default collation would take
   * `User-A`, `user-a` and `Üser-A` for one person; `nopad` also tells a trailing space apart.
   */
  @Column({ length: 255, charset: 'utf8mb4', collation: 'utf8mb4_nopad_bin' })
  subject!: string;

  /** The email address at the provider when last seen; display only. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ type: 'datetime', nullable: true })
  lastLoginAt!: Date | null;
}
