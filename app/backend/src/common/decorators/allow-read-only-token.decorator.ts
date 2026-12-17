import { SetMetadata } from '@nestjs/common';

export const ALLOW_READ_ONLY_TOKEN_KEY = 'allowReadOnlyToken';

/**
 * Let a read-only API token use this route although its method is not GET. Only for a route that changes
 * nothing by itself and enforces the token's scope further down (the MCP endpoint: every JSON-RPC message is
 * a POST, and each tool calls the REST API with the same token, where the scope is checked again).
 */
export const AllowReadOnlyToken = () => SetMetadata(ALLOW_READ_ONLY_TOKEN_KEY, true);
