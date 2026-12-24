import { applyDecorators, UseInterceptors } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import { finalize, type Observable } from 'rxjs';
import type { AuthRequest } from '../auth-user';
import { Turns } from '../turns';

/** How long a client that takes the answer slowly may hold up the user's next such request. */
const SLOW_CLIENT_MS = 10_000;
const turns = new Turns<number>();

/**
 * Routes whose answer or work can take tens of megabytes run one after another for each user, until the answer is
 * sent: many at once would use up the server's memory, which every user shares.
 */
export class OneAtATimeInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const userId = http.getRequest<AuthRequest>().user?.userId;
    if (!userId) return next.handle();
    const res = http.getResponse<Response>();
    const leave = await turns.enter(userId);
    return next.handle().pipe(
      finalize(() => {
        if (res.closed) return leave();
        res.once('close', leave);
        setTimeout(leave, SLOW_CLIENT_MS).unref();
      }),
    );
  }
}

/** Put it before a file interceptor, so that waiting requests do not hold their files in memory. */
export const OneAtATime = () => applyDecorators(UseInterceptors(OneAtATimeInterceptor));
