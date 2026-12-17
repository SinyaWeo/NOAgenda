import { SetMetadata } from '@nestjs/common';
import type { TokenArea } from '../token-limit';

export const LIMITED_TOKENS_KEY = 'limitedTokens';

/**
 * Let API tokens limited to chosen projects use this route (or controller). Without it they get 403, so a new
 * route is closed to them until someone has checked it. `nodes` and `comments` are only for routes that check
 * every project or task they touch or return with NodeAccessService or NodeService.findAll({ userId }): those
 * apply the token's limit. A jest test lists all of them (token-scope-routes.spec.ts).
 */
export const LimitedTokens = (area: TokenArea) => SetMetadata(LIMITED_TOKENS_KEY, area);
