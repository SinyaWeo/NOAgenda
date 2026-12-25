import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateIf,
} from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
import { VisibleName } from '../../../common/visible-name';
import { IsSaneDate } from '../../../common/is-sane-date';
import { NodeStatus, NodeType, RepeatMode } from '../node.entity';
import { Permission } from '../../project-user/project-user.entity';

/** The longest description there can be: a checklist turned into text may be longer than one typed in. */
const MAX_STORED_TEXT = 65535;
/** The longest description a request may write; one made from a checklist may be longer. */
export const MAX_DESCRIPTION = 20000;

/** `{ id: 5 }` reference, the shape the UI uses for `project`. */
export class IdRefDto {
  @IsInt()
  @Min(1)
  id!: number;
}

/**
 * Fields shared by projects and tasks. Everything is optional here; the create DTOs
 * below add what each kind requires. Identity/ownership fields (id, ownerId,
 * createdBy, ...) are deliberately absent: strict validation rejects them.
 */
export class NodeCommonDto {
  @IsOptional()
  @IsString()
  @MaxLength(MAX_DESCRIPTION)
  description?: string;

  @IsOptional()
  @IsEnum(NodeStatus)
  status?: NodeStatus;

  @IsOptional()
  @IsSaneDate()
  dueDate?: string;

  @IsOptional()
  @IsSaneDate()
  startDate?: string;

  /** Whether `dueDate` has a time of day; left out = unchanged (a new task has none). */
  @IsOptional()
  @IsBoolean()
  dueHasTime?: boolean;

  /** Whether `startDate` has a time of day; left out = unchanged. */
  @IsOptional()
  @IsBoolean()
  startHasTime?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  priority?: number;

  @IsOptional()
  @IsNumber()
  position?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  percentDone?: number;

  @IsOptional()
  @IsEnum(RepeatMode)
  repeatMode?: RepeatMode;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000000)
  repeatAfter?: number;

  /** WEEKLY: ISO weekdays (1 = Monday ... 7 = Sunday), comma-separated: "1,3,5". */
  @IsOptional()
  @Matches(/^[1-7](,[1-7]){0,6}$/)
  repeatWeekdays?: string;

  /** The series ends with the last occurrence due on this day. */
  @IsOptional()
  @IsSaneDate()
  repeatUntil?: string;

  /** Occurrences left, the current one included. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  repeatCount?: number;

  /** Whether a new cycle unticks the done subtasks (default true). */
  @IsOptional()
  @IsBoolean()
  repeatResetSubtasks?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  bucketId?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  parentId?: number;

  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  // Legacy shapes used by the UI to say "inside this project / under this task".
  @IsOptional()
  @ValidateNested()
  @Type(() => IdRefDto)
  project?: IdRefDto;

  @IsOptional()
  @IsInt()
  @Min(1)
  projectId?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  parentTaskId?: number;
}

export class TaskCreateDto extends NodeCommonDto {
  @VisibleName(255)
  title!: string;

  /** Who the new task is assigned to; defaults to the creator. */
  @IsOptional()
  @IsInt()
  @Min(1)
  assigneeId?: number;

  /** Labels to put on it: the creator's own or built-in ones. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  @Min(1, { each: true })
  labelIds?: number[];

  /** Put it in the creator's Inbox (only for a task without a parent). */
  @IsOptional()
  @IsBoolean()
  inbox?: boolean;

  /** Checklist mode: the body is a list of items instead of the description (switching converts one into the other). */
  @MayBeLeftOut()
  @IsBoolean()
  isChecklist?: boolean;
}

export class TaskUpdateDto extends NodeCommonDto {
  /**
   * With `description`: the text the edit started from. If somebody changed it since, nothing is saved and the answer
   * is 409 with `code: "TEXT_CHANGED"` and the text it has now as `current`.
   */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_STORED_TEXT)
  descriptionWas?: string;

  /**
   * With `status: "done"` on a repeating task: the due date of the cycle being completed (null: it had none).
   * If that cycle is completed already the request changes nothing, so it is safe to send again.
   */
  @IsOptional()
  @IsDateString()
  cycleDue?: string | null;

  @MayBeLeftOut()
  @VisibleName(255)
  title?: string;

  /** `false` marks it as sorted (out of the Inbox); only its creator may change this. */
  @IsOptional()
  @IsBoolean()
  inbox?: boolean;

  /** Checklist mode: the body is a list of items instead of the description (switching converts one into the other). */
  @MayBeLeftOut()
  @IsBoolean()
  isChecklist?: boolean;
}

export class ProjectCreateDto extends NodeCommonDto {
  @VisibleName(255)
  name!: string;

  /** Share the new project with this team right away (the caller must belong to it). */
  @IsOptional()
  @IsInt()
  @Min(1)
  teamId?: number;

  /** The team's permission on the new project (default: write). */
  @IsOptional()
  @IsEnum(Permission)
  teamPermission?: Permission;
}

export class ProjectUpdateDto extends NodeCommonDto {
  /**
   * With `description`: the text the edit started from. If somebody changed it since, nothing is saved and the answer
   * is 409 with `code: "TEXT_CHANGED"` and the text it has now as `current`.
   */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_STORED_TEXT)
  descriptionWas?: string;

  @MayBeLeftOut()
  @VisibleName(255)
  name?: string;
}

export class NodeCreateDto extends NodeCommonDto {
  @IsEnum(NodeType)
  type!: NodeType;

  @MayBeLeftOut()
  @VisibleName(255)
  name?: string;

  @MayBeLeftOut()
  @VisibleName(255)
  title?: string;
}

export class NodeUpdateDto extends NodeCommonDto {
  @MayBeLeftOut()
  @VisibleName(255)
  name?: string;

  @MayBeLeftOut()
  @VisibleName(255)
  title?: string;
}

export class NodeMoveDto {
  /** Target parent id, or null to move to the top level. */
  @IsOptional()
  @IsInt()
  @Min(1)
  parentId!: number | null;
}

/** The cycle of a repeating task that a bulk completion is meant for, as `cycleDue` in `TaskUpdateDto`. */
export class BulkCycleDto {
  @IsInt()
  @Min(1)
  id!: number;

  @ValidateIf((o: BulkCycleDto) => o.cycleDue !== null)
  @IsDateString()
  cycleDue!: string | null;
}

export class BulkTaskUpdateDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids!: number[];

  @ValidateNested()
  @Type(() => TaskUpdateDto)
  data!: TaskUpdateDto;

  /** With `status: "done"`: which cycle of each repeating task is completed, so the request can be sent again safely. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => BulkCycleDto)
  cycles?: BulkCycleDto[];
}

/** New dates for one task (both always sent; null clears the date). */
export class ScheduleChangeDto {
  @IsInt()
  @Min(1)
  id!: number;

  @ValidateIf((o: ScheduleChangeDto) => o.startDate !== null)
  @IsSaneDate()
  startDate!: string | null;

  @ValidateIf((o: ScheduleChangeDto) => o.dueDate !== null)
  @IsSaneDate()
  dueDate!: string | null;
}

/** Several tasks rescheduled together (a Gantt move and the dependents it pushes), all or nothing. */
export class ScheduleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ScheduleChangeDto)
  changes!: ScheduleChangeDto[];
}

/** `relevance` (with `search`): the closest titles first, then those found in the description only. */
const SORT_FIELDS = [
  'title',
  'name',
  'priority',
  'status',
  'dueDate',
  'position',
  'createdAt',
  'updatedAt',
  'relevance',
] as const;
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value);

/** Shared paging/sorting. `limit` is capped so a client cannot request an unbounded page. */
/** Largest `limit` a list endpoint accepts. The frontend mirrors it as MAX_PAGE_SIZE in lib/api.ts. */
export const MAX_PAGE_SIZE = 500;

export class PagedQueryDto {
  @IsOptional()
  @IsEnum(NodeStatus)
  status?: NodeStatus;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(SORT_FIELDS as unknown as string[])
  sort?: string;

  @IsOptional()
  @Transform(upper)
  @IsIn(['ASC', 'DESC'])
  order?: 'ASC' | 'DESC';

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

/** Query parameters choosing which archived nodes a list shows (`NodeFilter.archived`). */
export class ArchiveQueryDto {
  /** Kept for older clients: `true` is the same as `archived=include`. */
  @IsOptional()
  @IsIn(['true', 'false'])
  includeArchived?: string;

  @IsOptional()
  @IsIn(['hide', 'include', 'only'])
  archived?: 'hide' | 'include' | 'only';
}

/** The archive scope a list query asks for (default: hide archived nodes and what is below them). */
export function archiveScope(q: ArchiveQueryDto): 'hide' | 'include' | 'only' {
  return q.archived ?? (q.includeArchived === 'true' ? 'include' : 'hide');
}

export class NodeMoveCheckQueryDto {
  /** Left out: the top level. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  parentId?: number;
}

export class NodeListQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsEnum(NodeType)
  type?: NodeType;

  /** A node id, or the literal "null" for top-level nodes. */
  @IsOptional()
  @Matches(/^(null|\d{1,12})$/)
  parentId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  includeArchived?: string;

  @IsOptional()
  @IsIn(['hide', 'include', 'only'])
  archived?: 'hide' | 'include' | 'only';
}

export class TaskListQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  includeArchived?: string;

  @IsOptional()
  @IsIn(['hide', 'include', 'only'])
  archived?: 'hide' | 'include' | 'only';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  projectId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5)
  priority?: number;

  /** With projectId: also the subtasks of its tasks, at any depth (not the tasks of its subprojects). */
  @IsOptional()
  @IsIn(['true', 'false'])
  includeSubtasks?: string;

  /** Due on or before this moment (ISO 8601). */
  @IsOptional()
  @IsDateString()
  dueBefore?: string;

  /** Due on or after this moment (ISO 8601). */
  @IsOptional()
  @IsDateString()
  dueAfter?: string;

  /** With dueBefore: also return tasks that have no due date at all. */
  @IsOptional()
  @IsIn(['true', 'false'])
  includeUndated?: string;

  /** Leave out tasks that are done. */
  @IsOptional()
  @IsIn(['true', 'false'])
  excludeDone?: string;

  /** Only tasks in the caller's Inbox. */
  @IsOptional()
  @IsIn(['true', 'false'])
  inbox?: string;

  /**
   * Only tasks past their due date: a timed one once its time has passed, a whole-day one once its day has
   * ended in the user's time zone.
   */
  @IsOptional()
  @IsIn(['true', 'false'])
  overdue?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  parentTaskId?: number;
}

/** Range of a calendar page: future cycles of repeating tasks between `from` and `to`. */
export class TaskOccurrencesQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  projectId?: number;

  /** With projectId: also those of the subtasks of its tasks. */
  @IsOptional()
  @IsIn(['true', 'false'])
  includeSubtasks?: string;
}

export class TaskPositionDto {
  @IsNumber()
  position!: number;
}
