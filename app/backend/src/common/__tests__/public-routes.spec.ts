import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { controllerRoutes } from './controller-routes';

/** The app is default-deny, so we only list the exceptions. */
function publicRoutes(): string[] {
  return controllerRoutes()
    .filter((r) => r.meta(IS_PUBLIC_KEY))
    .map((r) => `${r.method} ${r.path}`)
    .sort();
}

describe('public routes (everything else needs a session or API token)', () => {
  it('is exactly this allow-list: adding an open endpoint must be a conscious decision', () => {
    expect(publicRoutes()).toEqual([
      'GET /',
      'GET /auth/config',
      'GET /calendar/:file',
      'GET /health',
      'GET /info',
      'GET /quotes/random',
      'POST /auth/email/correct',
      'POST /auth/email/resend',
      'POST /auth/email/verify',
      'POST /auth/login',
      'POST /auth/login/code',
      'POST /auth/logout',
      'POST /auth/oidc/:slug/start',
      'POST /auth/oidc/callback',
      'POST /auth/password/check',
      'POST /auth/password/reset',
      'POST /auth/password/token',
      'POST /auth/refresh',
      'POST /shared',
      'POST /shared/document',
      'POST /users',
    ]);
  });
});
