import { SetMetadata } from '@nestjs/common';
import type { TokenScope } from '../token-scope';

export const TOKEN_NEEDS_KEY = 'tokenNeeds';

/**
 * The scope an API token needs for this route, where the HTTP method does not say it (JwtAuthGuard: GET needs
 * `read`, DELETE `delete`, anything else `write`):
 *  - `add` on a route that only creates something new and leaves what exists as it is;
 *  - `archive` on one that archives or unarchives;
 *  - `delete` on one that restores from the trash;
 *  - `write` on a DELETE that only edits a task, such as taking a label off;
 *  - `read` only on a route that changes nothing by itself (the MCP endpoint: every message is a POST, and each
 *    tool calls the REST API with the same token, where the scope is checked again).
 * A jest test lists every such route (token-scope-routes.spec.ts).
 */
export const TokenNeeds = (scope: TokenScope) => SetMetadata(TOKEN_NEEDS_KEY, scope);
