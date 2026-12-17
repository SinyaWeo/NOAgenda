import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from './auth-user';

const current = new AsyncLocalStorage<{ user?: AuthUser }>();

/** Run `fn`, and everything it starts, as part of `req`. */
export function runInRequest<T>(req: { user?: AuthUser }, fn: () => T): T {
  return current.run(req, fn);
}

/** Who makes the request being handled; undefined outside a request (timers, startup) and before sign-in is checked. */
export function currentUser(): AuthUser | undefined {
  return current.getStore()?.user;
}

/** Keeps the request at hand for code that is not given it, such as DomainEvents. The guards set `user` on it later. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    runInRequest(req as { user?: AuthUser }, () => next());
  }
}
