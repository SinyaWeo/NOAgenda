import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
import { VisibleName } from '../../../common/visible-name';
import { MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_TITLE } from '../checklist-item.entity';

export class AddChecklistItemDto {
  @VisibleName(MAX_CHECKLIST_TITLE)
  title!: string;

  /** Where to put it; omitted = at the end. */
  @IsOptional()
  @IsNumber()
  position?: number;
}

export class UpdateChecklistItemDto {
  @MayBeLeftOut()
  @VisibleName(MAX_CHECKLIST_TITLE)
  title?: string;

  /** The title this change started from: when it is another one by now, nothing is changed (409). */
  @MayBeLeftOut()
  @IsString()
  titleWas?: string;

  @MayBeLeftOut()
  @IsBoolean()
  done?: boolean;

  @MayBeLeftOut()
  @IsNumber()
  position?: number;
}

/** Every item id of the task, in the new order. */
export class ChecklistOrderDto {
  @IsArray()
  @ArrayMaxSize(MAX_CHECKLIST_ITEMS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids!: number[];
}

export class RestoreChecklistDto {
  /** The activity entry of the change that turned the checklist into text. */
  @IsInt()
  @Min(1)
  entryId!: number;
}
