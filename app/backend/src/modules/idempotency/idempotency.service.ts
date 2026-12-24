import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, QueryFailedError, Repository } from 'typeorm';
import { IdempotencyKey } from './idempotency-key.entity';

/** Request header that carries the client's key. */
export const IDEMPOTENCY_HEADER = 'idempotency-key';
/** How long a key is remembered. A queued offline change older than this is not expected to arrive. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
/** How long a repeat waits for the first request to finish. */
const WAIT_MS = 5000;
const POLL_MS = 200;
/**
 * A key without a result this old belongs to a request that was cut off (the server stopped while creating): no request
 * runs that long. The next repeat then creates the item; at worst it exists twice, instead of never.
 */
const CUT_OFF_MINUTES = 2;
const KEY_FORMAT = /^[A-Za-z0-9_-]{8,64}$/;

const isDuplicate = (err: unknown) =>
  err instanceof QueryFailedError && (err.driverError as { code?: string } | undefined)?.code === 'ER_DUP_ENTRY';

/**
 * Makes a creation safe to send twice. The client sends a key it chose (`Idempotency-Key`); the first request
 * with that key creates the item, and any repeat answers with that same item instead of creating another.
 * The key is reserved before creating, so two copies sent at the same time cannot both create.
 */
@Injectable()
export class IdempotencyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IdempotencyService.name);
  private timer?: NodeJS.Timeout;

  constructor(@InjectRepository(IdempotencyKey) private readonly keys: Repository<IdempotencyKey>) {}

  onModuleInit() {
    const cleanup = () =>
      this.keys
        .delete({ createdAt: LessThan(new Date(Date.now() - KEEP_MS)) })
        .catch((e) => this.logger.warn(`Idempotency key cleanup failed: ${(e as Error).message}`));
    void cleanup();
    this.timer = setInterval(cleanup, CLEANUP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Run `create` once per (user, scope, key). Without a key it simply runs. A repeat returns `load(id)` of what
   * the first request created. A failed creation frees the key, so the client may try again.
   */
  async once<T>(
    userId: number,
    scope: string,
    key: string | undefined,
    create: () => Promise<T>,
    idOf: (created: T) => number,
    load: (id: number) => Promise<T>,
  ): Promise<T> {
    if (key === undefined || key === '') return create();
    if (!KEY_FORMAT.test(key)) throw new BadRequestException('Invalid Idempotency-Key');

    try {
      await this.keys.insert({ userId, scope, key, resourceId: null });
    } catch (err) {
      if (!isDuplicate(err)) throw err;
      if (!(await this.takeOver(userId, scope, key))) return load(await this.awaitFirst(userId, scope, key));
    }

    let created: T;
    try {
      created = await create();
    } catch (err) {
      await this.keys.delete({ userId, scope, key });
      throw err;
    }
    await this.keys.update({ userId, scope, key }, { resourceId: idOf(created) });
    return created;
  }

  /**
   * Take the key of a request that was cut off; true when this request now holds it. One statement, so only one of
   * several repeats gets it. Compared on the database clock, which also wrote `createdAt`.
   */
  private async takeOver(userId: number, scope: string, key: string): Promise<boolean> {
    const { affected } = await this.keys
      .createQueryBuilder()
      .update()
      .set({ createdAt: () => 'CURRENT_TIMESTAMP(6)' })
      .where('userId = :userId AND scope = :scope AND `key` = :key AND resourceId IS NULL', { userId, scope, key })
      .andWhere(`createdAt < CURRENT_TIMESTAMP(6) - INTERVAL ${CUT_OFF_MINUTES} MINUTE`)
      .execute();
    return affected === 1;
  }

  /** The id the first request with this key created, once it has finished. */
  private async awaitFirst(userId: number, scope: string, key: string): Promise<number> {
    const end = Date.now() + WAIT_MS;
    for (;;) {
      const row = await this.keys.findOneBy({ userId, scope, key });
      if (row?.resourceId != null) return row.resourceId;
      // Gone: the first request failed. Still running: wait a little. Either way the client tries again later.
      if (!row || Date.now() >= end) throw new ServiceUnavailableException('The same change is still being saved');
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }
}
