import { ArrayMaxSize, IsArray, IsInt, IsOptional, Min } from 'class-validator';
import { IsTimeZone } from '../../../common/is-time-zone';
import { MAX_CHECKLIST_ITEMS } from '../../checklist-item/checklist-item.entity';

/** What the completion opened again (`CompletedCycle` in node.service.ts), to be marked as done. */
export class UndoCompletionDto {
  @IsArray()
  @ArrayMaxSize(10_000)
  @IsInt({ each: true })
  @Min(1, { each: true })
  subtasks!: number[];

  @IsArray()
  @ArrayMaxSize(MAX_CHECKLIST_ITEMS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  items!: number[];

  /** The zone the series was counted in before (null: none was stored). */
  @IsOptional()
  @IsTimeZone()
  repeatZone?: string | null;
}
