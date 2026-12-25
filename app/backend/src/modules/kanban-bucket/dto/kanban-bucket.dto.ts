import { IsEnum, IsInt, IsOptional, Min } from 'class-validator';
import { VisibleName } from '../../../common/visible-name';
import { NodeStatus } from '../../node/node.entity';

export class CreateBucketDto {
  @VisibleName(255)
  title!: string;

  @IsEnum(NodeStatus)
  status!: NodeStatus;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  limit?: number;
}

export class UpdateBucketDto {
  @IsOptional()
  @VisibleName(255)
  title?: string;

  @IsOptional()
  @IsEnum(NodeStatus)
  status?: NodeStatus;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  limit?: number | null;
}
