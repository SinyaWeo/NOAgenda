import { MaxBytes } from '../../../common/max-bytes';
import { IsTimeZone } from '../../../common/is-time-zone';
import { IsBoolean, IsOptional, IsString, IsNotEmpty, MinLength, MaxLength } from 'class-validator';

export class ResetTokenDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token!: string;
}

export class ResetPasswordDto extends ResetTokenDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  @MaxLength(255)
  @MaxBytes(72)
  password!: string;

  /** The browser's IANA time zone; saved only when this activates an invited account, which has none of its own yet. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @IsTimeZone()
  timezone?: string;

  /** Asked when an invitation is activated. Required then when REQUIRE_TERMS_ACCEPTANCE=true. */
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;
}
