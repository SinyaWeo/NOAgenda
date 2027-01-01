import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
import { VisibleName } from '../../../common/visible-name';

/** Longest text of a document, in characters. */
export const MAX_DOCUMENT = 100_000;
export const MAX_DOCUMENT_TITLE = 255;

export class DocumentCreateDto {
  @VisibleName(MAX_DOCUMENT_TITLE)
  title!: string;

  @MayBeLeftOut()
  @IsString()
  @MaxLength(MAX_DOCUMENT)
  content?: string;
}

export class DocumentUpdateDto {
  @MayBeLeftOut()
  @VisibleName(MAX_DOCUMENT_TITLE)
  title?: string;

  @MayBeLeftOut()
  @IsString()
  @MaxLength(MAX_DOCUMENT)
  content?: string;

  /**
   * The `version` the edit of the text started from (needed with `content`). If the text was changed since, the answer
   * is 409 with `code: "TEXT_CHANGED"`, the text it has now as `current` and its `version`.
   */
  @ValidateIf((d: DocumentUpdateDto) => d.content !== undefined || d.versionWas !== undefined)
  @IsInt()
  @Min(1)
  versionWas?: number;
}

export class DocumentOrderDto {
  /** The document of the same item it goes right after; null: first. */
  @ValidateIf((_, value: unknown) => value !== null)
  @IsInt()
  @Min(1)
  afterId!: number | null;
}

export class DocumentRevisionQueryDto {
  /** Return versions older than this id (the previous page's `next`). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}
