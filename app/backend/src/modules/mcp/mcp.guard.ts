import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerRequest } from '@nestjs/throttler';
import type { AuthRequest } from '../../common/auth-user';

/** MCP requests per minute for one API token (on top of the global limit per address). */
export const MCP_TOKEN_LIMIT = 120;

/**
 * The MCP endpoint takes API tokens only (a browser session has the app itself), refuses a browser page of
 * another site (the MCP specification asks servers to check `Origin`; non-browser clients send none), and
 * limits requests per token, so one busy agent does not depend on, or use up, its address's allowance alone.
 */
@Injectable()
export class McpGuard extends ThrottlerGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== (process.env.CORS_ORIGIN ?? 'http://localhost:5173')) {
      throw new ForbiddenException('Invalid origin');
    }
    if (!req.user?.viaApiToken) throw new ForbiddenException('The MCP server needs an API token');
    return super.canActivate(context);
  }

  protected handleRequest(props: ThrottlerRequest): Promise<boolean> {
    return super.handleRequest({ ...props, limit: MCP_TOKEN_LIMIT, getTracker: this.getTracker.bind(this) });
  }

  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    return `api-token:${(req as unknown as AuthRequest).user.apiTokenId}`;
  }
}
