import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/** The form fields sent with the uploaded file (multipart, so numbers arrive as text). */
export class ImportDto {
  /** Name of the new project (default: the board's or file's name). */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  /** Put the new project under this project (default: top level). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  parentId?: number;
}
