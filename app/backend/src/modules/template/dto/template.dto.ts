import { IsInt, IsOptional, IsString, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
import { VisibleName } from '../../../common/visible-name';

export class CreateTemplateDto {
  /** The project or task to save, with everything below it. */
  @IsInt()
  @Min(1)
  nodeId!: number;

  @VisibleName(255)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;
}

export class UpdateTemplateDto {
  @MayBeLeftOut()
  @VisibleName(255)
  name?: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(5000)
  description?: string | null;
}

export class UseTemplateDto {
  /** Name of the new project or title of the new task; the template's when left out. */
  @IsOptional()
  @VisibleName(255)
  name?: string;

  /** Where to put it: a project (for a project template) or a project or task (for a task template). */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  parentId?: number | null;

  /** The day the template's earliest date lands on, "YYYY-MM-DD" in the user's time zone. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate?: string;
}
