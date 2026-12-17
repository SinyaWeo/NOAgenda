import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IDEA_SCOPES, TOKEN_SCOPES, type TokenScope } from '../../../common/token-scope';
import { BAD_TOKEN_NAME, MAX_TOKEN_NAME, TOKEN_NAME } from '../token-name';

/** How many projects one token can be limited to. */
export const MAX_TOKEN_PROJECTS = 100;

export class TokenGrantDto {
  @IsIn(TOKEN_SCOPES)
  scope!: TokenScope;

  /** May it comment there? Separate from the scope; left out: no. */
  @IsOptional()
  @IsBoolean()
  comment?: boolean;
}

export class TokenProjectDto extends TokenGrantDto {
  @IsInt()
  @Min(1)
  projectId!: number;
}

/**
 * What a token may do: one `scope` everywhere, or (`limited`) only what is listed. Giving a list without
 * `limited` is refused, so a mistake never makes a token that reaches everything.
 */
export class TokenAccessDto {
  /** 'read' (default), 'add' = also create, 'write' = also change, 'archive' = also archive, 'delete' = also delete. */
  @IsOptional()
  @IsIn(TOKEN_SCOPES)
  scope?: TokenScope;

  @IsOptional()
  @IsBoolean()
  limited?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TOKEN_PROJECTS)
  @ArrayUnique((p: TokenProjectDto) => p?.projectId)
  @ValidateNested({ each: true })
  @Type(() => TokenProjectDto)
  projects?: TokenProjectDto[];

  /** Tasks outside any project, the Inbox included. */
  @IsOptional()
  @ValidateNested()
  @Type(() => TokenGrantDto)
  personal?: TokenGrantDto | null;

  @IsOptional()
  @IsIn(IDEA_SCOPES)
  ideas?: TokenScope | null;
}

export class CreateApiTokenDto extends TokenAccessDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_TOKEN_NAME)
  @Matches(TOKEN_NAME, { message: BAD_TOKEN_NAME })
  name!: string;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
