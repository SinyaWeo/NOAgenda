import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateCalendarFeedDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  /** Only this project (and the projects below it); omitted = all tasks the user can see. */
  @IsOptional()
  @IsInt()
  @Min(1)
  projectId?: number;
}
