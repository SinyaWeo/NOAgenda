import type { AuthRequest } from '../../common/auth-user';
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Request, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { NotInDemoGuard } from '../../common/guards/not-in-demo.guard';
import { AllowWithoutMfa } from '../../common/decorators/allow-without-mfa.decorator';
import { MfaService, MfaStatus } from './mfa.service';
import { MfaCodeDto, MfaPasswordCodeDto, MfaReplaceConfirmDto, MfaSetupDto } from './dto/mfa.dto';

/**
 * The signed-in user's own two-factor authentication. Interactive sessions only (no API tokens), off on the
 * demo (its accounts are shared: one visitor must not lock the others out), and reachable while the
 * account still has to set 2FA up (that is what these routes are for).
 */
@Controller('user/mfa')
@UseGuards(NoApiTokenGuard)
@AllowWithoutMfa()
@Throttle({ default: { ttl: 60000, limit: 10 } })
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Get()
  status(@Request() req: AuthRequest): Promise<MfaStatus> {
    return this.mfa.status(req.user.userId);
  }

  /** Step 1: a new secret for the authenticator app (password needed). */
  @Post('setup')
  @UseGuards(NotInDemoGuard)
  @HttpCode(HttpStatus.OK)
  setup(@Body() body: MfaSetupDto, @Request() req: AuthRequest): Promise<{ secret: string; uri: string }> {
    return this.mfa.setup(req.user.userId, body.password, req.user.sessionId);
  }

  /** Step 2: confirm with a code from the app; returns the recovery codes (shown once). */
  @Post('enable')
  @UseGuards(NotInDemoGuard)
  @HttpCode(HttpStatus.OK)
  enable(@Body() body: MfaCodeDto, @Request() req: AuthRequest): Promise<{ recoveryCodes: string[] }> {
    return this.mfa.enable(req.user.userId, body.code, req.user.sessionId);
  }

  @Post('disable')
  @UseGuards(NotInDemoGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  disable(@Body() body: MfaPasswordCodeDto, @Request() req: AuthRequest): Promise<void> {
    return this.mfa.disable(req.user.userId, body.password, body.code, req.user.sessionId);
  }

  /** A new phone, step 1: password and a code from the old app, or a recovery code. The old app works until step 2. */
  @Post('replace')
  @UseGuards(NotInDemoGuard)
  @HttpCode(HttpStatus.OK)
  replace(
    @Body() body: MfaPasswordCodeDto,
    @Request() req: AuthRequest,
  ): Promise<{ secret: string; uri: string; change: string }> {
    return this.mfa.startReplace(req.user.userId, body.password, body.code, req.user.sessionId);
  }

  /** Step 2: a code from the new app; returns new recovery codes (shown once). */
  @Post('replace/confirm')
  @UseGuards(NotInDemoGuard)
  @HttpCode(HttpStatus.OK)
  confirmReplace(
    @Body() body: MfaReplaceConfirmDto,
    @Request() req: AuthRequest,
  ): Promise<{ recoveryCodes: string[] }> {
    return this.mfa.confirmReplace(req.user.userId, body.change, body.code, req.user.sessionId);
  }

  @Post('recovery-codes')
  @UseGuards(NotInDemoGuard)
  @HttpCode(HttpStatus.OK)
  regenerate(@Body() body: MfaCodeDto, @Request() req: AuthRequest): Promise<{ recoveryCodes: string[] }> {
    return this.mfa.regenerateRecoveryCodes(req.user.userId, body.code, req.user.sessionId);
  }
}
