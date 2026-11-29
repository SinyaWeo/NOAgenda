import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { encryptedColumn } from '@common/secret-box';

/**
 * An OpenID Connect identity provider (Google, Keycloak, Entra ID, ...) people can sign in with. Managed by
 * the app admin (`/admin/sso/providers`); only used while the `sso` plugin is on. Sign-in never creates
 * accounts: an identity is linked to an existing user (see UserIdentity).
 */
@Entity('oidc_providers')
@Index('IDX_oidc_providers_slug', ['slug'], { unique: true })
export class OidcProvider extends BaseEntity {
  /** Stable, URL-safe id used in the API (`/auth/oidc/<slug>/start`). */
  @Column({ length: 40 })
  slug!: string;

  /** Shown on the button ("Sign in with <name>"). */
  @Column({ length: 60 })
  name!: string;

  /** Issuer URL; its `/.well-known/openid-configuration` describes everything else. */
  @Column({ length: 512 })
  issuer!: string;

  @Column({ length: 255 })
  clientId!: string;

  /** Encrypted at rest, never returned by the API. Null for a public client (PKCE only). */
  @Column({ type: 'text', nullable: true, transformer: encryptedColumn('oidc_providers.clientSecret') })
  clientSecret!: string | null;

  /** Space-separated; always includes `openid`. */
  @Column({ length: 255, default: 'openid email profile' })
  scopes!: string;

  /**
   * Link a first-time sign-in to the account with the same email address, when the provider says the
   * address is verified. Off: people link from their settings while signed in.
   */
  @Column({ default: false })
  linkByEmail!: boolean;

  /** Comma-separated email domains whose accounts may be used; null = any. */
  @Column({ type: 'varchar', length: 1024, nullable: true })
  allowedDomains!: string | null;

  @Column({ default: true })
  enabled!: boolean;

  /** Order of the buttons on the sign-in page. */
  @Column({ default: 0 })
  sortOrder!: number;
}
