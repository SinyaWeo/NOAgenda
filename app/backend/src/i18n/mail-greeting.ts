import type { Translator } from './translator.service';

/**
 * The first line of an email. The user's name is used only once the address is confirmed: until then the reader may
 * be a stranger whose address someone else typed in, and the name is text that person chose.
 */
export function mailGreeting(
  translator: Pick<Translator, 't'>,
  user: { username: string; language?: string | null; isEmailConfirmed?: boolean },
): string {
  return user.isEmailConfirmed
    ? translator.t(user.language, 'email.greeting', { username: user.username })
    : translator.t(user.language, 'email.greeting_plain');
}
