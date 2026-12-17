import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from './auth-user';
import type { TokenLimit, TokenNeed } from './token-limit';

const current = new AsyncLocalStorage<{ user?: AuthUser }>();

/** Run `fn`, and everything it starts, as part of `req`. */
export function runInRequest<T>(req: { user?: AuthUser }, fn: () => T): T {
  return current.run(req, fn);
}

/** Who makes the request being handled; undefined outside a request (timers, startup) and before sign-in is checked. */
export function currentUser(): AuthUser | undefined {
  return current.getStore()?.user;
}

/**
 * The limit of the API token this request uses, if it is limited to chosen projects and `userId` is its owner:
 * the limit narrows what the caller may do, never what is asked about other people.
 */
export function tokenLimitOf(userId: number): { limit: TokenLimit; need: TokenNeed } | null {
  const user = currentUser();
  if (!user?.apiTokenLimit || user.userId !== userId) return null;
  // The guard always says what the route needs; without it nothing but the most is enough.
  return { limit: user.apiTokenLimit, need: user.apiTokenNeed ?? 'delete' };
}

/** Whether this request uses an API token limited to chosen projects. */
export const usesLimitedToken = (): boolean => currentUser()?.apiTokenLimit !== undefined;

/** Keeps the request at hand for code that is not given it, such as DomainEvents. The guards set `user` on it later. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    runInRequest(req as { user?: AuthUser }, () => next());
  }
}
