import { Transform } from 'class-transformer';
import { IsIn, IsString, MaxLength, ValidateIf } from 'class-validator';
import { MCP_ENABLED_KEY } from '../../mcp/mcp.constants';
import { REQUIRE_ADMIN_MFA_KEY } from '../../mfa/mfa-policy';
import { PUBLIC_SHARE_LINKS_KEY } from '../../share-link/share-link.constants';

/** May be left out, but not null (`@IsOptional()` would let null through to the database). */
const MayBeLeftOut = () => ValidateIf((_, value: unknown) => value !== undefined);

/** Settings are stored as text, so a switch is 'true' or 'false'. */
const FLAG = ['true', 'false'] as const;
type Flag = (typeof FLAG)[number];

/**
 * The settings an admin can change here. A new setting needs a field: anything else is refused, such as the
 * single-user mode, which only its own switch may change (`modules/single-user`).
 */
export class AppSettingsUpdateDto {
  /** Blank = the default name. */
  @MayBeLeftOut()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(60)
  appName?: string;

  @MayBeLeftOut()
  @IsIn(FLAG)
  allowRegistration?: Flag;

  @MayBeLeftOut()
  @IsIn(FLAG)
  [REQUIRE_ADMIN_MFA_KEY]?: Flag;

  @MayBeLeftOut()
  @IsIn(FLAG)
  [PUBLIC_SHARE_LINKS_KEY]?: Flag;

  @MayBeLeftOut()
  @IsIn(FLAG)
  [MCP_ENABLED_KEY]?: Flag;
}
