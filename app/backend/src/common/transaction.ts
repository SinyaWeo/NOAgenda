import { QueryFailedError, type EntityManager } from 'typeorm';

/** The database gave up on a statement because another transaction got in its way: running it all again is safe. */
const RETRY = new Set(['ER_LOCK_DEADLOCK', 'ER_CHECKREAD']);
const ATTEMPTS = 6;

const isRetryable = (err: unknown) =>
  err instanceof QueryFailedError && RETRY.has((err.driverError as { code?: string } | undefined)?.code ?? '');

/**
 * Run `work` in one transaction, again from the start when it lost against another one (a deadlock). It may therefore
 * run several times: it must not change anything outside the database, or reset it first. Whatever a check reads that
 * the write relies on must be read locked (`FOR UPDATE`) in here, not before. READ COMMITTED, so a locking read sees
 * what was committed while it waited instead of failing with "Record has changed since last read".
 */
export async function inTransaction<T>(
  source: Pick<EntityManager, 'transaction'>,
  work: (m: EntityManager) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await source.transaction('READ COMMITTED', work);
    } catch (err) {
      if (attempt >= ATTEMPTS || !isRetryable(err)) throw err;
      await new Promise((r) => setTimeout(r, Math.random() * 25 * 2 ** attempt));
    }
  }
}
