import { IsOptional, Matches } from 'class-validator';
import { VisibleName } from '../../../common/visible-name';

export class CreateLabelDto {
  @VisibleName(100)
  title!: string;

  /** CSS hex colour, e.g. #6366f1 */
  @IsOptional()
  @Matches(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, { message: 'color must be a hex colour like #6366f1' })
  color?: string;
}

export class UpdateLabelDto {
  @IsOptional()
  @VisibleName(100)
  title?: string;

  @IsOptional()
  @Matches(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, { message: 'color must be a hex colour like #6366f1' })
  color?: string;
}
