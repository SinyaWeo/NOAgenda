import { ForbiddenException } from '@nestjs/common';
import { currentUser } from './request-context';

/** Changes an API token may make in an hour unless its owner chose otherwise. */
export const DEFAULT_CHANGE_LIMIT = 100;

export const TOKEN_PAUSED =
  'This API token reached its limit of changes and is paused: it can still read, but its owner must resume it ' +
  'in the app (Settings > API tokens) before it can change anything';
export const TOKEN_BUSY = 'This API token is still busy with its earlier changes: try again in a moment';
export const TOKEN_CHANGES_LEFT = 'This API token may make only {left} more changes this hour: ask for fewer at once';

/** What limits a token's changes, as the token lookup reads it. */
export interface TokenChangeState {
  /** Per hour; 0: no limit. */
  limit: number;
  pausedAt: Date | null;
}

/** `TOKEN_CHANGE_LIMIT` from the environment, or the default; 0 switches the default limit off. */
export function defaultChangeLimit(env: string | undefined = process.env.TOKEN_CHANGE_LIMIT): number {
  const n = Number(env);
  return env !== undefined && env.trim() !== '' && Number.isInteger(n) && n >= 0 ? n : DEFAULT_CHANGE_LIMIT;
}

/** The limit that applies to a token: its own (0 = none), else the default. */
export const effectiveChangeLimit = (own: number | null | undefined): number => own ?? defaultChangeLimit();

/**
 * For routes that change many items in one request: refuse before changing any of them when that is more than the
 * token has left this hour, so one request cannot run far past the limit. Nothing for a session or an unlimited token.
 */
export function assertTokenChangeRoom(count: number): void {
  const left = currentUser()?.apiTokenChangesLeft;
  if (left !== undefined && count > left) {
    throw new ForbiddenException(TOKEN_CHANGES_LEFT.replace('{left}', String(left)));
  }
}
