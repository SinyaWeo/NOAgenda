import 'reflect-metadata';
import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import { asMock } from '../../../common/__tests__/test-utils';
import type { AuthUser } from '../../../common/auth-user';
import { NotInDemoGuard } from '../../../common/guards/not-in-demo.guard';
import { McpController } from '../mcp.controller';
import { MCP_TOKEN_LIMIT, McpGuard } from '../mcp.guard';

const storage = new ThrottlerStorageService();
const guard = new McpGuard([{ ttl: 60000, limit: 300 }], storage, new Reflector());
afterAll(() => storage.onApplicationShutdown());

const ctx = (user: Partial<AuthUser>, headers: Record<string, string> = {}) =>
  asMock<ExecutionContext>({
    getHandler: () => McpController.prototype.handle,
    getClass: () => McpController,
    switchToHttp: () => ({
      getRequest: () => ({ user, headers, ip: '10.0.0.1' }),
      getResponse: () => ({ header: () => undefined }),
    }),
  });

describe('McpGuard', () => {
  it('is on the controller, which is off on the demo', () => {
    expect(Reflect.getMetadata('__guards__', McpController)).toEqual([NotInDemoGuard, McpGuard]);
  });
  it('takes API tokens only', async () => {
    await expect(guard.canActivate(ctx({ userId: 1, sessionId: 5 }))).rejects.toThrow(ForbiddenException);
    await expect(guard.canActivate(ctx({ viaApiToken: true, apiTokenId: 1 }))).resolves.toBe(true);
  });
  it('refuses pages of other sites', async () => {
    const user = { viaApiToken: true, apiTokenId: 2 };
    await expect(guard.canActivate(ctx(user, { origin: 'https://evil.example' }))).rejects.toThrow('Invalid origin');
  });
  it('limits each token on its own, whatever the address', async () => {
    const busy = ctx({ viaApiToken: true, apiTokenId: 3 });
    for (let i = 0; i < MCP_TOKEN_LIMIT; i++) await guard.canActivate(busy);
    await expect(guard.canActivate(busy)).rejects.toThrow(ThrottlerException);
    await expect(guard.canActivate(ctx({ viaApiToken: true, apiTokenId: 4 }))).resolves.toBe(true);
  });
});
