import { IsIn, IsInt, Min } from 'class-validator';
import { PROJECT_RELATION_KINDS, RelationKind } from '../task-relation.entity';

export class AddProjectRelationDto {
  @IsInt()
  @Min(1)
  relatedProjectId!: number;

  @IsIn(PROJECT_RELATION_KINDS)
  kind!: RelationKind;
}
