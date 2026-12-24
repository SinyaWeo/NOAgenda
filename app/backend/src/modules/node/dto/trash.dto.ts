import { Type } from 'class-transformer';
import { IsDateString, IsInt, Min, ValidateIf } from 'class-validator';
import type { TrashCursor } from '../node-sql';

/** The next page of the trash: `deletedAt` and `id` of the last entry of the previous one, both or neither. */
export class TrashQueryDto {
  @ValidateIf((q: TrashQueryDto) => q.before !== undefined || q.beforeId !== undefined)
  @IsDateString()
  before?: string;

  @ValidateIf((q: TrashQueryDto) => q.before !== undefined || q.beforeId !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  beforeId?: number;
}

export function trashCursor(q: TrashQueryDto): TrashCursor | undefined {
  return q.before && q.beforeId ? { deletedAt: new Date(q.before), id: q.beforeId } : undefined;
}
