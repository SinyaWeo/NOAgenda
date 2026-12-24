import { ValidationPipe } from '@nestjs/common';
import type { AuthRequest, AuthUser } from '../auth-user';
import { UserRole } from '../../modules/user/user-role.enum';

/** A hand-rolled collaborator: every method is a jest mock. Pass it on through `asMock<T>()`. */
export type Mocks = Record<string, jest.Mock>;

/** Hand a partial mock to code that expects the real type `T` (the one deliberate, typed cast tests need). */
export function asMock<T>(partial: object): T {
  return partial as unknown as T;
}

/** An authenticated request as the controllers see it. */
export function authReq(userId = 2, over: Partial<AuthUser> = {}): AuthRequest {
  const user: AuthUser = { userId, username: `user${userId}`, role: UserRole.USER, ...over };
  return asMock<AuthRequest>({ user });
}

/** A value of the wrong type, for tests that feed invalid input to a typed API on purpose. */
export function invalid<T>(value: unknown): T {
  return value as T;
}

/** Runs a request body through validation as `main.ts` sets it up; rejects with BadRequestException. */
export async function validBody<T>(dto: new () => T, body: unknown): Promise<T> {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  return (await pipe.transform(body, { type: 'body', metatype: dto })) as T;
}

/**
 * A mocked `query` for code that locks rows first (`node-sql.ts`, `inTransaction`): every node asked for is there and at
 * the top level, everything else goes to `query`. What the locks are for is tested against a real database
 * (`scripts/integrity-smoke.py`).
 */
export function locksGranted(query: (sql: string, params?: unknown[]) => Promise<unknown> = async () => []) {
  return async (sql: string, params: unknown[] = []): Promise<unknown> => {
    if (/^SELECT parentId FROM nodes .* LOCK IN SHARE MODE$/.test(sql)) return [{ parentId: null }];
    if (/^SELECT id FROM nodes WHERE deletedAt IS NULL AND id IN .* FOR UPDATE$/.test(sql)) {
      return params.map((id) => ({ id }));
    }
    return query(sql, params);
  };
}

/** What NodeService's list queries (a node's children) need of a mocked `Repository<Node>`; they find nothing. */
export const listsNothing = () => ({
  metadata: { columns: [] as { propertyName: string }[] },
  createQueryBuilder: jest.fn(() => {
    const qb: Record<string, jest.Mock> = {};
    for (const k of ['select', 'addSelect', 'where', 'andWhere', 'orderBy', 'addOrderBy']) qb[k] = jest.fn(() => qb);
    qb.getRawAndEntities = jest.fn(async () => ({ entities: [], raw: [] }));
    return qb;
  }),
});

/** Run `work` as on the public demo (`DEMO_MODE=true`), and put the setting back. */
export async function onDemo<T>(work: () => Promise<T>): Promise<T> {
  const before = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'true';
  try {
    return await work();
  } finally {
    if (before === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = before;
  }
}
