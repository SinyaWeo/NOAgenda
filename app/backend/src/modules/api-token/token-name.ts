/**
 * Token names are shown to other people in the activity log, so one must not be able to disguise an entry:
 * no line breaks, no invisible or text-direction characters, and short.
 */
export const MAX_TOKEN_NAME = 60;
const HIDDEN = '\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}';
/** Something visible, and nothing hidden. */
export const TOKEN_NAME = new RegExp(`^(?=.*\\S)[^${HIDDEN}]*$`, 'u');
export const BAD_TOKEN_NAME = 'The token name contains characters that are not allowed';

/** The same rule for names saved before it existed. */
export function displayTokenName(name: string | null | undefined): string | null {
  if (name == null) return null;
  const clean = name.replace(new RegExp(`[${HIDDEN}]+`, 'gu'), ' ').trim();
  return [...clean].slice(0, MAX_TOKEN_NAME).join('') || '?';
}
