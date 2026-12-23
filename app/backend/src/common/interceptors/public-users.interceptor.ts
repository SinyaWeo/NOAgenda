import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { UserRole } from '../../modules/user/user-role.enum';
import { User } from '../../modules/user/user.entity';
import { publicUser } from '../public-user';

const MAX_DEPTH = 12;

/** Whether `value` is something to look inside: arrays and objects, but not dates, buffers, files or streams. */
function walkable(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  if (value instanceof Date || value instanceof StreamableFile || ArrayBuffer.isView(value)) return false;
  return typeof (value as { pipe?: unknown }).pipe !== 'function';
}

/**
 * Replace every `User` entity in `value` with its public summary (`publicUser`), in place. Plain objects built on
 * purpose (a user's own row from `/users/me`, which strips the password itself) are not `User` instances and stay.
 */
export function trimUsers(value: unknown, seen = new Set<object>(), depth = 0): unknown {
  if (value instanceof User) return publicUser(value);
  if (!walkable(value) || seen.has(value) || depth > MAX_DEPTH) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = trimUsers(value[i], seen, depth + 1);
  } else {
    for (const key of Object.keys(value)) value[key] = trimUsers(value[key], seen, depth + 1);
  }
  return value;
}

/**
 * Users related to what a route returns (authors, assignees, team members, uploaders, share entries) come back as
 * `{ id, username, name, avatarUrl }`, never as whole `users` rows with email, role, lock state or 2FA date.
 * Admin-only routes (`@Roles(ADMIN)`) keep whole rows. Global, so a new relation is covered without remembering it.
 */
@Injectable()
export class PublicUsersInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles?.includes(UserRole.ADMIN) || context.getType() !== 'http') return next.handle();
    return next.handle().pipe(map((body: unknown) => trimUsers(body)));
  }
}
