import type { ValidationOptions } from 'class-validator';
import { Matches } from 'class-validator';

/** No control characters, line breaks or invisible formatting characters (zero-width, text direction). */
const SINGLE_LINE = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

/**
 * A name shown to other people and written into emails and notifications: one visible line, so it cannot add
 * paragraphs of its own to a message or look the same as another name.
 */
export const SingleLine = (options?: ValidationOptions) =>
  Matches(SINGLE_LINE, { message: '$property must not contain line breaks or invisible characters', ...options });
