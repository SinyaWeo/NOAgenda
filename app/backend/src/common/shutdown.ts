import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { finishBackground } from './background';

/** How long a stop may take. Docker kills the container after `stop_grace_period` (docker-compose.prod.yml). */
const STOP_LIMIT_MS = 8000;
/** ...and closing the app (database connections, timers) after that. */
const CLOSE_LIMIT_MS = 2000;
export const RESTARTING = 'The server is restarting. Try again in a moment.';

/** Marks the app's requests to itself (McpApi): part of a request that is being finished, so they still get in. */
export const INTERNAL_HEADER = 'x-noagenda-internal';
export const INTERNAL_KEY = randomUUID();

/** Counts requests being handled, and once closed turns new ones away. */
export class RequestGate {
  private active = 0;
  private closed = false;

  readonly middleware = (req: Request, res: Response, next: NextFunction): void => {
    if (this.closed) {
      res.setHeader('Connection', 'close');
      if (req.headers[INTERNAL_HEADER] !== INTERNAL_KEY) {
        res.setHeader('Retry-After', '10');
        res.status(503).json({ statusCode: 503, message: RESTARTING, error: 'Service Unavailable' });
        return;
      }
    }
    this.active++;
    res.once('close', () => this.active--);
    next();
  };

  /** Turn new requests away and wait for the running ones until `deadline`. Returns how many were left. */
  async close(deadline: number): Promise<number> {
    this.closed = true;
    while (this.active && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    return this.active;
  }
}

/** On SIGTERM/SIGINT finish what is running, within limits, before the process ends. */
export function stopGracefully(app: INestApplication, gate: RequestGate): void {
  const logger = new Logger('Shutdown');
  let begun = false;
  const stop = async () => {
    if (begun) return;
    begun = true;
    const deadline = Date.now() + STOP_LIMIT_MS;
    const requests = await gate.close(deadline);
    const work = await finishBackground(deadline);
    if (requests || work) logger.warn(`Stopped with ${requests} request(s) and ${work} background job(s) unfinished`);
    (app.getHttpServer() as { closeAllConnections?: () => void }).closeAllConnections?.();
    const limit = new Promise((resolve) => setTimeout(resolve, CLOSE_LIMIT_MS));
    await Promise.race([app.close().catch((e: Error) => logger.warn(`Closing failed: ${e.message}`)), limit]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop());
  process.on('SIGINT', () => void stop());
}
