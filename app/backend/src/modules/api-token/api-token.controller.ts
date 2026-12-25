import type { AuthRequest } from '../../common/auth-user';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { EXPIRY_PAST } from '../../common/expiry';
import { assertSteppedUp } from '../../common/step-up';
import { SessionService } from '../session/session.service';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { CreateApiTokenDto, TokenAccessDto } from './dto/api-token.dto';
import { ApiTokenService, type ApiTokenView, type TokenProjectOption } from './api-token.service';

/**
 * The user's own API tokens. A token outlives the session and a password change, so making one, giving one more
 * access and resuming one stopped by a password reset need a recent step-up (the password again).
 */
@Controller('tokens')
@UseGuards(NoApiTokenGuard)
export class ApiTokenController {
  constructor(
    private readonly service: ApiTokenService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  findAll(@Request() req: AuthRequest): Promise<ApiTokenView[]> {
    return this.service.findAll(req.user.userId);
  }

  /** The projects a token can be limited to, and which of them other people see too. */
  @Get('projects')
  projects(@Request() req: AuthRequest): Promise<TokenProjectOption[]> {
    return this.service.projectOptions(req.user.userId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() body: CreateApiTokenDto,
    @Request() req: AuthRequest,
  ): Promise<ApiTokenView & { rawToken: string }> {
    const { name, expiresAt, ...access } = body;
    const expiry = expiresAt ? new Date(expiresAt) : undefined;
    // Checked before the password is asked for.
    if (expiry && !(expiry.getTime() > Date.now())) throw new BadRequestException(EXPIRY_PAST);
    await assertSteppedUp(this.sessions, req.user);
    return this.service.create(req.user.userId, name, access, expiry);
  }

  /** Replace what the token may do; the token itself stays the same. */
  @Put(':id/access')
  async setAccess(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: TokenAccessDto,
    @Request() req: AuthRequest,
  ): Promise<ApiTokenView> {
    if (await this.service.widens(id, req.user.userId, body)) await assertSteppedUp(this.sessions, req.user);
    return this.service.setAccess(id, req.user.userId, body);
  }

  /** Let a token paused at its change limit, or stopped by a password reset, work again. */
  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  async resume(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<ApiTokenView> {
    if (await this.service.isSuspended(id, req.user.userId)) await assertSteppedUp(this.sessions, req.user);
    return this.service.resume(id, req.user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    return this.service.remove(id, req.user.userId);
  }
}
