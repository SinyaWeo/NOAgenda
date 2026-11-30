import { Equals, IsBoolean, IsDateString, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateShareLinkDto {
  @IsInt()
  @Min(1)
  nodeId!: number;

  /** When the link stops working (ISO date-time, in the future); omitted = until revoked. */
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  /** The creator confirmed the warning about publishing outside the app. */
  @IsBoolean()
  @Equals(true)
  acknowledged!: boolean;
}

/** The public view: the raw token from the link (checked for its exact shape by the service). */
export class ViewShareLinkDto {
  @IsString()
  @MaxLength(64)
  token!: string;
}
