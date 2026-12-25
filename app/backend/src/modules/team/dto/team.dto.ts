import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { VisibleName } from '../../../common/visible-name';

export class CreateTeamDto {
  @VisibleName(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

export class UpdateTeamDto {
  /** Members must use two-factor authentication. Switching it on needs 2FA on your own account first. */
  @IsOptional()
  @IsBoolean()
  requireMfa?: boolean;

  @IsOptional()
  @VisibleName(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

export class AssignableUsersQueryDto {
  /** Only people who can read this task or project (where being assigned would not give them access). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  nodeId?: number;
}
