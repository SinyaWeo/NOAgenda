import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, Max, Min } from 'class-validator';

/** The most entries one preview lists, and one run undoes. */
export const MAX_UNDO_ENTRIES = 500;

/** A year: further back the activity log keeps nothing by default anyway. */
const MAX_WITHIN_SECONDS = 366 * 24 * 60 * 60;

export class UndoQueryDto {
  /**
   * What the token did within this many seconds before now; left out: everything in the log. A span, not a moment,
   * because it is measured by the database clock that dated the entries.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_WITHIN_SECONDS)
  within?: number;
}

export class UndoRunDto {
  /** The entries of the preview to undo (the user may leave some out). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_UNDO_ENTRIES)
  @IsInt({ each: true })
  @Min(1, { each: true })
  entryIds!: number[];
}
