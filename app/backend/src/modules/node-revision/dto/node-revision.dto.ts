import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class UndoTextDto {
  /** The activity entry of the API token's change whose text is put back. */
  @IsInt()
  @Min(1)
  entryId!: number;
}

export class RevisionQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  nodeId!: number;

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
