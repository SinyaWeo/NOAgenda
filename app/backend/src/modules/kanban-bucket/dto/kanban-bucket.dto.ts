import { IsEnum, IsInt, IsOptional, Min } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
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
  @MayBeLeftOut()
  @VisibleName(255)
  title?: string;

  @MayBeLeftOut()
  @IsEnum(NodeStatus)
  status?: NodeStatus;

  @MayBeLeftOut()
  @IsInt()
  @Min(0)
  position?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  limit?: number | null;
}
