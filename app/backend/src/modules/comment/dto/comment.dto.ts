import { Type } from 'class-transformer';
import { IsInt, IsString, Matches, MaxLength, Min } from 'class-validator';

export class CommentUpdateDto {
  @IsString()
  @Matches(/\S/, { message: '$property should not be empty' })
  @MaxLength(10000)
  content!: string;
}

export class CommentCreateDto extends CommentUpdateDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  taskId!: number;
}
