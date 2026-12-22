import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth-user';
import { TOKEN_PAUSED } from '../../common/token-change-limit';
import { NotificationService } from '../notification/notification.service';
import { ApiToken } from './api-token.entity';

/**
 * The limit on what one API token may change in an hour, so a misled agent cannot do damage at scale. It counts the
 * token's rows in the activity log (one per changed task, project, idea, comment, label, ...): nothing is counted
 * twice, and reading is never counted. At the limit the token is paused, and its owner is told, until they resume it.
 */
@Injectable()
export class TokenChangeLimitService {
  private readonly logger = new Logger(TokenChangeLimitService.name);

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
      `SELECT COUNT(*) AS n FROM activities a JOIN api_tokens t ON t.id = a.apiTokenId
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
