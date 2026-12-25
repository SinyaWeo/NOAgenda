import { demoUserList, isDemoMode } from '../../common/demo-users';
import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Body,
  Request,
  Res,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AuthService, AuthResult, MfaChallenge } from './auth.service';
import { LoginCodeDto, LoginDto } from './dto/login.dto';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';
import { ResetPasswordDto, ResetTokenDto } from './dto/reset-password.dto';
import { CorrectEmailDto, VerifyEmailDto, ResendVerificationDto } from './dto/email-verification.dto';
import { CONFIRM_DAYS, EmailVerificationService } from '../email-verification/email-verification.service';
import { MailService } from '../mail/mail.service';
import { SessionMeta } from '../session/session.service';
import { registrationPolicy, adminAllowsRegistration } from '../user/registration';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { MCP_ENABLED_KEY, mcpEnabled } from '../mcp/mcp.constants';
import { PUBLIC_SHARE_LINKS_KEY, shareLinksEnabled } from '../share-link/share-link.constants';
import { Public } from '../../common/decorators/public.decorator';
import { GRACE_DAYS } from '../account/account.service';
import { OidcService } from '../oidc/oidc.service';
import { OidcCallbackDto } from '../oidc/dto/oidc.dto';

const COOKIE_NAME = 'noa_rt';
const isProd = () => process.env.NODE_ENV === 'production';
// The cookie is only sent to the auth endpoints. Behind the /api proxy prefix set REFRESH_COOKIE_PATH=/api/auth.
const cookiePath = () => process.env.REFRESH_COOKIE_PATH || '/auth';
/**
 * Sign-ins per minute from one address, which a whole office or class may share; activated invitations and confirmed
 * addresses too. Guessing a password is stopped by the lockout, and the tokens in mailed links cannot be guessed.
 */
const loginLimit = Number(process.env.LOGIN_RATE_LIMIT || 30);
/** Every open window renews its session a few times an hour. */
const refreshLimit = 10 * loginLimit;
/** Corrections of a mistyped address per hour per IP: as many as registrations, which send a letter too. */
const correctionLimit = Number(process.env.REGISTRATION_RATE_LIMIT || 10);
const refreshDays = () => Number(process.env.REFRESH_TOKEN_TTL_DAYS || 30);

function readCookie(req: AuthRequest, name: string): string | undefined {
  const header: string | undefined = req.headers?.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Every route here is reachable without a session: sign-in, cookie refresh, reset and verification flows. */
@Public()
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly emailVerification: EmailVerificationService,
    private readonly appSettings: AppSettingsService,
    private readonly oidc: OidcService,
    private readonly mail: MailService,
  ) {}

  private meta(req: AuthRequest): SessionMeta {
    return { userAgent: req.headers?.['user-agent'], ip: req.ip };
  }

  private setRefreshCookie(res: Response, token: string) {
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true, // not readable by page scripts (XSS cannot steal it)
      secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProd(),
      sameSite: 'strict', // never sent on cross-site requests (CSRF)
      path: cookiePath(),
      maxAge: refreshDays() * 24 * 60 * 60 * 1000,
    });
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie(COOKIE_NAME, { path: cookiePath() });
  }

  /** Defence in depth next to SameSite: a browser-sent Origin must be our frontend. */
  private assertSameOrigin(req: AuthRequest) {
    const allowed = process.env.CORS_ORIGIN;
    const origin = req.headers?.origin;
    if (allowed && origin && origin !== allowed) throw new ForbiddenException('Cross-origin request refused');
  }

  private respond(res: Response, result: AuthResult | MfaChallenge) {
    if ('mfaRequired' in result) return { mfaRequired: true, mfaToken: result.mfaToken };
    if (result.refreshToken) this.setRefreshCookie(res, result.refreshToken);
    return { access_token: result.access_token, expires_in: result.expires_in };
  }

  /** Public, non-sensitive settings the UI needs before login. */
  @Get('config')
  async config() {
    const singleUserMode = await this.appSettings.singleUserMode();
    const policy = registrationPolicy(
      process.env,
      adminAllowsRegistration(await this.appSettings.get('allowRegistration')) && !singleUserMode,
    );
    return {
      singleUserMode,
      publicShareLinks: shareLinksEnabled(await this.appSettings.get(PUBLIC_SHARE_LINKS_KEY)),
      mcpEnabled: !isDemoMode() && mcpEnabled(await this.appSettings.get(MCP_ENABLED_KEY)),
      emailVerificationRequired: this.emailVerification.required,
      confirmDays: CONFIRM_DAYS,
      // Without it nobody gets a reset link: the page says so instead of promising one.
      mailEnabled: this.mail.enabled,
      termsAcceptanceRequired: process.env.REQUIRE_TERMS_ACCEPTANCE === 'true',
      registrationEnabled: policy.enabled,
      inviteRequired: policy.inviteRequired,
      demoMode: isDemoMode(),
      ...(isDemoMode() ? { demoUsers: demoUserList() } : {}),
      deletionGraceDays: GRACE_DAYS,
      ssoProviders: await this.oidc.publicProviders(),
    };
  }

  @Post('login')
  @Throttle({ default: { ttl: 60000, limit: loginLimit } })
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: LoginDto, @Request() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    try {
      return this.respond(res, await this.authService.login(body.username, body.password, this.meta(req)));
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        // Audit trail for brute-force detection. Never log the password; strip control chars.
        const user = String(body.username)
          .replace(/[^\x20-\x7e]/g, '?')
          .slice(0, 64);
        this.logger.warn(`Failed login for "${user}" from ${req.ip}`);
      }
      throw err;
    }
  }

  /** Second step of signing in when the account has 2FA on: the token from `login` plus a code. */
  @Post('login/code')
  @Throttle({ default: { ttl: 60000, limit: loginLimit } })
  @HttpCode(HttpStatus.OK)
  async loginWithCode(
    @Body() body: LoginCodeDto,
    @Request() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      return this.respond(res, await this.authService.loginWithCode(body.mfaToken, body.code, this.meta(req)));
    } catch (err) {
      if (err instanceof UnauthorizedException) this.logger.warn(`Failed 2FA code from ${req.ip}`);
      throw err;
    }
  }

  /**
   * Single sign-on, step 1: the identity provider's URL to send the browser to, and the sealed flow the page
   * keeps (sessionStorage) and sends back with the answer.
   */
  @Post('oidc/:slug/start')
  @Throttle({ default: { ttl: 60000, limit: loginLimit } })
  @HttpCode(HttpStatus.OK)
  startSso(@Param('slug') slug: string): Promise<{ url: string; flow: string }> {
    return this.oidc.start(slug, 'login');
  }

  /**
   * Single sign-on, step 2: the page the IdP redirected to hands over its answer. Answers like `login`
   * (a session, or the 2FA challenge for an account with 2FA on).
   */
  @Post('oidc/callback')
  @Throttle({ default: { ttl: 60000, limit: loginLimit } })
  @HttpCode(HttpStatus.OK)
  async finishSso(
    @Body() body: OidcCallbackDto,
    @Request() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.oidc.signIn(body.flow, body.query);
    return this.respond(res, await this.authService.completeSignIn(user, this.meta(req)));
  }

  /** Cookie-authenticated: no bearer token needed (the access token may have just expired). */
  @Post('refresh')
  @Throttle({ default: { ttl: 60000, limit: refreshLimit } })
  @HttpCode(HttpStatus.OK)
  async refresh(@Request() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    this.assertSameOrigin(req);
    const token = readCookie(req, COOKIE_NAME);
    if (!token) throw new UnauthorizedException('No session');
    try {
      return this.respond(res, await this.authService.refresh(token, this.meta(req)));
    } catch (err) {
      // Only when there is no session behind it: after a database or server failure it is still good.
      if (err instanceof UnauthorizedException) this.clearRefreshCookie(res);
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Request() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    this.assertSameOrigin(req);
    await this.authService.logout(undefined, readCookie(req, COOKIE_NAME));
    this.clearRefreshCookie(res);
  }

  @Post('password/token')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async requestPasswordReset(@Body() body: RequestPasswordResetDto) {
    // Always 204 to avoid email enumeration; the link is delivered by email.
    await this.authService.requestPasswordReset(body.email);
  }

  /** Is this link still good, and for whom? Asked when the page opens; the link stays usable. */
  @Post('password/check')
  @Throttle({ default: { ttl: 60000, limit: loginLimit } })
  @HttpCode(HttpStatus.OK)
  checkPasswordReset(@Body() body: ResetTokenDto): Promise<{ username: string; invite: boolean }> {
    return this.authService.checkResetToken(body.token);
  }

  @Post('password/reset')
  @Throttle({ default: { ttl: 60000, limit: loginLimit } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(@Body() body: ResetPasswordDto) {
    const { token, password, ...profile } = body;
    return this.authService.resetPassword(token, password, profile);
  }

  @Post('email/verify')
  @Throttle({ default: { ttl: 60000, limit: loginLimit } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async verifyEmail(@Body() body: VerifyEmailDto) {
    await this.emailVerification.verify(body.token);
  }

  /** For somebody who cannot sign in because their address is not confirmed: correct it, with the password. */
  @Post('email/correct')
  @Throttle({ default: { ttl: 3600000, limit: correctionLimit } })
  @HttpCode(HttpStatus.OK)
  async correctEmail(@Body() body: CorrectEmailDto, @Request() req: AuthRequest): Promise<{ sent: boolean }> {
    return { sent: await this.authService.correctEmail(body.username, body.password, body.email, this.meta(req)) };
  }

  @Post('email/resend')
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async resendVerification(@Body() body: ResendVerificationDto) {
    // Not awaited and always 204: no way to tell whether the address exists.
    void this.emailVerification.resend(body.email).catch((e) => this.logger.error(e.message));
  }
}
