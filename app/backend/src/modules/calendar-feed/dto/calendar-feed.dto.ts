import { IsInt, IsOptional, Min } from 'class-validator';
import { VisibleName } from '../../../common/visible-name';

export class CreateCalendarFeedDto {
  @VisibleName(255)
  name!: string;

  /** Only this project (and the projects below it); omitted = all tasks the user can see. */
  @IsOptional()
  @IsInt()
  @Min(1)
  projectId?: number;
}
