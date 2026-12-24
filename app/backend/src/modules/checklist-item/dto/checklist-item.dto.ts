import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_TITLE } from '../checklist-item.entity';

export class AddChecklistItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CHECKLIST_TITLE)
  title!: string;

  /** Where to put it; omitted = at the end. */
  @IsOptional()
  @IsNumber()
  position?: number;
}

export class UpdateChecklistItemDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CHECKLIST_TITLE)
  title?: string;

  @IsOptional()
  @IsBoolean()
  done?: boolean;

  @IsOptional()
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
