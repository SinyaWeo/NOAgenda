import { Type } from 'class-transformer';
import { IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
import { VisibleName } from '../../../common/visible-name';
import { FilterCriteriaDto } from './filter-criteria.dto';

export class CreateFilterDto {
  @VisibleName(255)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => FilterCriteriaDto)
  filters?: FilterCriteriaDto;
}

export class UpdateFilterDto {
  @MayBeLeftOut()
  @VisibleName(255)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @MayBeLeftOut()
  @ValidateNested()
  @Type(() => FilterCriteriaDto)
  filters?: FilterCriteriaDto;
}
