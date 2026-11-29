import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** The answer from the identity provider, handed over by the page it redirected the browser to. */
export class OidcCallbackDto {
  /** The sealed flow `start` returned. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  flow!: string;

  /** The query string the IdP sent the browser back with (`code`, `state`, maybe `iss` or `error`). */
  @IsString()
  @MaxLength(8192)
  query!: string;
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const URL_OPTIONS = { protocols: ['https'], require_protocol: true, require_tld: false };

export class CreateOidcProviderDto {
  @IsString()
  @Matches(SLUG, { message: 'slug may contain lowercase letters, digits and dashes only' })
  slug!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @IsUrl(URL_OPTIONS)
  @MaxLength(512)
  issuer!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  clientId!: string;

  /** Omit (or leave empty) for a public client. */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  clientSecret?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  scopes?: string;

  @IsOptional()
  @IsBoolean()
  linkByEmail?: boolean;

  /** Email domains, separated by commas or spaces; empty = any. */
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  allowedDomains?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

/** Every field optional. `clientSecret`: omitted = keep, empty string = remove. */
export class UpdateOidcProviderDto {
  @IsOptional()
  @IsString()
  @Matches(SLUG, { message: 'slug may contain lowercase letters, digits and dashes only' })
  slug?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsUrl(URL_OPTIONS)
  @MaxLength(512)
  issuer?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  clientId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  clientSecret?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  scopes?: string;

  @IsOptional()
  @IsBoolean()
  linkByEmail?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  allowedDomains?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}
