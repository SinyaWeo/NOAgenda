import type { AuthRequest } from '../../common/auth-user';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { NotInDemoGuard } from '../../common/guards/not-in-demo.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../user/user-role.enum';
import { OidcService, type IdentityView, type OidcProviderView } from './oidc.service';
import { SessionService } from '../session/session.service';
import { assertSteppedUp } from '../../common/step-up';
import { CreateOidcProviderDto, OidcCallbackDto, UpdateOidcProviderDto } from './dto/oidc.dto';

/**
 * The signed-in user's linked accounts at identity providers. (Signing in with one is under /auth/oidc,
 * in AuthController.) Interactive sessions only: an API token cannot link a sign-in method.
 */
@Controller('user/identities')
@UseGuards(NoApiTokenGuard)
export class UserIdentityController {
  constructor(
    private readonly oidc: OidcService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  list(@Request() req: AuthRequest): Promise<IdentityView[]> {
    return this.oidc.identitiesOf(req.user.userId);
  }

  /**
   * Begin linking: returns the IdP URL to open and the sealed flow to send back with the answer. Needs a recent
   * step-up: a linked identity outlives a password change, so a briefly stolen session must not add one.
   */
  @Post(':slug/link')
  @UseGuards(NotInDemoGuard)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @HttpCode(HttpStatus.OK)
  async start(@Param('slug') slug: string, @Request() req: AuthRequest): Promise<{ url: string; flow: string }> {
    await assertSteppedUp(this.sessions, req.user);
    return this.oidc.start(slug, 'link', { userId: req.user.userId, sessionId: req.user.sessionId });
  }

  @Post('link/callback')
  @UseGuards(NotInDemoGuard)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @HttpCode(HttpStatus.OK)
  finish(@Body() body: OidcCallbackDto, @Request() req: AuthRequest): Promise<IdentityView> {
    return this.oidc.link(body.flow, body.query, { userId: req.user.userId, sessionId: req.user.sessionId });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  unlink(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<void> {
    return this.oidc.unlink(req.user.userId, id);
  }
}

/** Identity providers and users' linked accounts, for the app admin. Writes need step-up (global guard). */
@Controller('admin/sso')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class OidcAdminController {
  constructor(private readonly oidc: OidcService) {}

  /** The providers, and the redirect URI to register at each IdP. */
  @Get('providers')
  async list(): Promise<{ redirectUri: string; providers: OidcProviderView[] }> {
    return { redirectUri: this.oidc.redirectUri(), providers: await this.oidc.listProviders() };
  }

  @Post('providers')
  @UseGuards(NotInDemoGuard)
  create(@Body() body: CreateOidcProviderDto): Promise<OidcProviderView> {
    return this.oidc.createProvider(body);
  }

  @Patch('providers/:id')
  @UseGuards(NotInDemoGuard)
  update(@Param('id', ParseIntPipe) id: number, @Body() body: UpdateOidcProviderDto): Promise<OidcProviderView> {
    return this.oidc.updateProvider(id, body);
  }

  @Delete('providers/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.oidc.removeProvider(id);
  }

  @Get('users/:userId/identities')
  identities(@Param('userId', ParseIntPipe) userId: number): Promise<IdentityView[]> {
    return this.oidc.identitiesOf(userId);
  }

  @Delete('identities/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  unlink(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.oidc.adminUnlink(id);
  }
}
