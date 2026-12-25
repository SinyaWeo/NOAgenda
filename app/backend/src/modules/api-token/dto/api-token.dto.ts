import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsSaneDate } from '../../../common/is-sane-date';
import { VisibleName } from '../../../common/visible-name';
import { APPROVAL_KINDS, type ApprovalKind } from '../../../common/agent-approval';
import { IDEA_SCOPES, TOKEN_SCOPES, type TokenScope } from '../../../common/token-scope';
import { BAD_TOKEN_NAME, MAX_TOKEN_NAME, TOKEN_NAME } from '../token-name';

/** How many projects one token can be limited to. */
export const MAX_TOKEN_PROJECTS = 100;

/** The highest change limit an owner can set (per hour); 0 switches it off. */
export const MAX_CHANGE_LIMIT = 10000;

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

  /** Changes per hour before the token is paused; null: the default, 0: no limit. Left out: as it was. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_CHANGE_LIMIT)
  changeLimit?: number | null;

  /** What waits for the owner's approval; left out: as it was (a new token: all of it); null: all of it. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(APPROVAL_KINDS, { each: true })
  approvalKinds?: ApprovalKind[] | null;
}

export class CreateApiTokenDto extends TokenAccessDto {
  @VisibleName(MAX_TOKEN_NAME)
  @Matches(TOKEN_NAME, { message: BAD_TOKEN_NAME })
  name!: string;

  /** In the future; left out or null: it never expires. */
  @IsOptional()
  @IsSaneDate()
  expiresAt?: string;
}
