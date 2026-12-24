import { Type } from 'class-transformer';
import { IsIn, IsInt, IsString, Matches, MaxLength, Min } from 'class-validator';

/** Reactions are only supported on tasks and projects. */
export const REACTION_TARGETS = ['task', 'project'] as const;
export type ReactionTarget = (typeof REACTION_TARGETS)[number];

export class ReactionDto {
  @IsIn(REACTION_TARGETS)
  entityType!: ReactionTarget;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  entityId!: number;

  @IsString()
  @Matches(/\S/, { message: '$property should not be empty' })
  @MaxLength(100)
  reaction!: string;
}
