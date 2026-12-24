import { ForbiddenException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth-user';
import { backgroundDone } from '../../common/request-context';
import { TOKEN_BUSY, TOKEN_PAUSED } from '../../common/token-change-limit';
import { NotificationService } from '../notification/notification.service';
import { ApiToken } from './api-token.entity';

/** How long a request waits for the token's earlier ones. */
const MAX_WAIT_MS = 30_000;

/**
 * The limit on what one API token may change in an hour, so a misled agent cannot do damage at scale. It counts the
 * token's rows in the activity log (one per changed task, project, idea, comment, label, ...; an import or a used
 * template is one row that says how many it created): nothing is counted twice, and reading is never counted. At the limit the token is paused, and its owner is told, until they resume it.
 */
@Injectable()
export class TokenChangeLimitService {
  private readonly logger = new Logger(TokenChangeLimitService.name);

  /** The last changing request of each token in line; gone once nothing is waiting. */
  private readonly queue = new Map<number, Promise<void>>();

  constructor(
    @InjectRepository(ApiToken) private readonly repo: Repository<ApiToken>,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * Changes the token made in the last hour, or since it was last resumed if that is later. Worked out by the
   * database clock alone, which also wrote `createdAt` (so the API's own time zone cannot shift the window).
   */
  async used(tokenId: number): Promise<number> {
    const rows: { n: number | string }[] = await this.repo.manager.query(
      `SELECT SUM(COALESCE(JSON_VALUE(a.undoData, '$.count'), 1)) AS n FROM activities a JOIN api_tokens t ON t.id = a.apiTokenId
        WHERE a.apiTokenId = ?
          AND a.createdAt > GREATEST(NOW(6) - INTERVAL 1 HOUR, COALESCE(t.resumedAt, '1970-01-01'))`,
      [tokenId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Before a request of the token that may change something: refuses it while the token is paused, pauses it once
   * the limit is used up, and otherwise returns how many changes it has left (null: no limit).
   */
  async admit(user: AuthUser): Promise<number | null> {
    const state = user.apiTokenChanges;
    if (!user.apiTokenId || !state) return null;
    if (state.pausedAt) throw new ForbiddenException(TOKEN_PAUSED);
    if (state.limit === 0) return null;
    const left = state.limit - (await this.used(user.apiTokenId));
    if (left > 0) return left;
    await this.pause(user.apiTokenId, user.userId, user.apiTokenName ?? '');
    throw new ForbiddenException(TOKEN_PAUSED);
  }

  /**
   * Handle one changing request of a token with a limit: after the token's earlier ones, counted again now that they
   * are in the log, so requests sent at the same time cannot all pass on the same count. `handle` gets what is left.
   * The answer does not wait for the log; the next request does. The line is kept in this process, like the token's
   * requests themselves (the API runs as one).
   */
  async inTurn<T>(user: AuthUser, handle: () => Promise<T>): Promise<T> {
    const id = user.apiTokenId;
    if (!id || !user.apiTokenChanges?.limit) return handle();
    const ahead = this.queue.get(id) ?? Promise.resolve();
    let leave!: () => void;
    const mine = new Promise<void>((resolve) => (leave = resolve));
    const line = ahead.then(() => mine);
    this.queue.set(id, line);
    void line.then(() => {
      if (this.queue.get(id) === line) this.queue.delete(id);
    });
    try {
      await this.waitFor(ahead);
      const left = await this.admit(user);
      if (left !== null) user.apiTokenChangesLeft = left;
      return await handle();
    } finally {
      void backgroundDone().then(leave);
    }
  }

  /** Never waits for good: a request stuck ahead (a stalled upload) must not hold this one's connection open. */
  private async waitFor(ahead: Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new HttpException(TOKEN_BUSY, HttpStatus.TOO_MANY_REQUESTS)), MAX_WAIT_MS);
    });
    try {
      await Promise.race([ahead, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Pause the token and tell its owner, once (a second request racing in finds it paused already). */
  private async pause(tokenId: number, userId: number, name: string): Promise<void> {
    const res = await this.repo
      .createQueryBuilder()
      .update()
      .set({ pausedAt: () => 'NOW()' })
      .where({ id: tokenId, pausedAt: IsNull() })
      .execute();
    if (!res.affected) return;
    this.logger.log(`API token ${tokenId} reached its change limit and was paused`);
    // No actor: the owner must hear about it although the change came in under their name.
    await this.notifications.notify({
      type: 'token_paused',
      recipients: [userId],
      actorId: null,
      nodeId: null,
      kind: 'token',
      title: name,
    });
  }
}
