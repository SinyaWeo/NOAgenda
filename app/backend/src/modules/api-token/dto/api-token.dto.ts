import { IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { BAD_TOKEN_NAME, MAX_TOKEN_NAME, TOKEN_NAME } from '../token-name';

export class CreateApiTokenDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_TOKEN_NAME)
  @Matches(TOKEN_NAME, { message: BAD_TOKEN_NAME })
  name!: string;

  /** 'read' (default) = GET only; 'write' = may also change data. Neither can use admin endpoints. */
  @IsOptional()
  @IsIn(['read', 'write'])
  scope?: 'read' | 'write';

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
