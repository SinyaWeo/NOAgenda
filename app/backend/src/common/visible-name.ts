import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength } from 'class-validator';

/** At least one character that can be seen: not only spaces or invisible formatting characters. */
const VISIBLE = /[^\s\p{Cc}\p{Cf}\p{Z}]/u;

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

/**
 * The name or title of something shown in lists: saved without the spaces around it, and never blank, because a
 * blank one gives a link nobody can see or click.
 */
export const VisibleName = (maxLength: number) =>
  applyDecorators(
    Transform(trim),
    IsString(),
    Matches(VISIBLE, { message: '$property should not be empty' }),
    MaxLength(maxLength),
  );
