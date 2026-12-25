import 'dotenv/config'; // must run first: several modules read process.env when they are imported
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { NumericParamPipe } from './common/numeric-param.pipe';
import { validateJwtSecret, validateSecretsKey } from './common/env-check';
import { RequestGate, stopGracefully } from './common/shutdown';
import { join } from 'path';

/** Node ends a request that is still arriving after 5 minutes: too short for a file on a slow line (see docker/Caddyfile). */
const UPLOAD_LIMIT_MS = 11 * 60_000;

async function bootstrap() {
  const isProd = process.env.NODE_ENV === 'production';

  validateJwtSecret(process.env.JWT_SECRET, isProd);
  validateSecretsKey(process.env.SECRETS_KEY, isProd);
  if (isProd && !process.env.CORS_ORIGIN) {
    throw new Error('CORS_ORIGIN must be set in production.');
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Behind a reverse proxy, trust it so rate limiting sees the real client IP.
  // TRUST_PROXY: number of proxy hops (default 1 in production, off otherwise).
  const hops = process.env.TRUST_PROXY ?? (isProd ? '1' : '0');
  if (Number(hops) > 0) app.set('trust proxy', Number(hops));

  app.use(
    helmet({
      // Avatars are loaded by the frontend from a different origin.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });

  // Only avatars are public (they are rendered via <img>). Task attachments are
  // NOT served statically: they are only reachable through the authenticated
  // GET /attachments/:id/download endpoint.
  app.useStaticAssets(join(__dirname, '..', 'uploads', 'avatars'), {
    prefix: '/uploads/avatars',
    index: false,
    dotfiles: 'deny',
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  });

  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  });
  // After CORS, so that a browser can read the refusal.
  const gate = new RequestGate();
  app.use(gate.middleware);
  stopGracefully(app, gate);
  app.useGlobalPipes(
    new NumericParamPipe(),
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.getHttpServer().requestTimeout = UPLOAD_LIMIT_MS;
  await app.listen(Number(process.env.PORT ?? 3000));
}
void bootstrap();
