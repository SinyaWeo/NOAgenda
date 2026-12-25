import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class MfaSetupDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  password!: string;
}

export class MfaCodeDto {
  /** A code from the authenticator app, or (where accepted) a recovery code. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code!: string;
}

export class MfaReplaceConfirmDto extends MfaCodeDto {
  /** What `POST /user/mfa/replace` handed out: the sealed new secret. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  change!: string;
}

/** Switching 2FA off, or moving it to another app. */
export class MfaPasswordCodeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  password!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code!: string;
}
