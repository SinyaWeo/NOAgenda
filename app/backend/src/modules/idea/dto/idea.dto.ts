import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
import { VisibleName } from '../../../common/visible-name';
import { Type } from 'class-transformer';
import { MAX_PAGE_SIZE } from '../../node/dto/node.dto';

export class IdeaCreateDto {
  @VisibleName(20000)
  text!: string;

  /** Optional project the idea belongs to (the creator needs read access to it). */
  @IsOptional()
  @IsInt()
  @Min(1)
  projectId?: number;

  /** Put it in the creator's Inbox (ignored when a project is given). */
  @IsOptional()
  @IsBoolean()
  inbox?: boolean;
}

export class IdeaUpdateDto {
  @MayBeLeftOut()
  @VisibleName(20000)
  text?: string;

  /** A project id to attach, or null to detach. */
  @IsOptional()
  @IsInt()
  @Min(1)
  projectId?: number | null;

  /** Ticked off (done) or open again. */
  @MayBeLeftOut()
  @IsBoolean()
  done?: boolean;

  /** `false` marks it as sorted (out of the Inbox). */
  @MayBeLeftOut()
  @IsBoolean()
  inbox?: boolean;
}

export const IDEA_TARGETS = ['task', 'project'] as const;
export type IdeaTarget = (typeof IDEA_TARGETS)[number];

/** Turn an idea into a task (in the idea's project, if any) or a new top-level project. */
export class IdeaConvertDto {
  @IsIn(IDEA_TARGETS)
  to!: IdeaTarget;
}

export class IdeaShareDto {
  @IsArray()
  @ArrayMaxSize(100)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  teamIds!: number[];
}

export class IdeaListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  projectId?: number;

  /** Only the caller's own open ideas that are in their Inbox. */
  @IsOptional()
  @IsIn(['true', 'false'])
  inbox?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit?: number;
}

export class IdeaHistoryQueryDto {
  /** Return revisions older than this id (the previous page's `next`). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
