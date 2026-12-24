import type { AuthRequest } from '../../common/auth-user';
import { Controller, Get, Patch, Body, UseGuards, BadRequestException, Request } from '@nestjs/common';
import { MfaService } from '../mfa/mfa.service';
import { REQUIRE_ADMIN_MFA_KEY } from '../mfa/mfa-policy';
import { AppSettingsService } from './app-settings.service';
import { AppSettingsUpdateDto } from './dto/app-settings.dto';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../user/user-role.enum';

@Controller('admin/settings')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class AppSettingsController {
  constructor(
    private readonly appSettingsService: AppSettingsService,
    private readonly mfa: MfaService,
  ) {}

  @Get()
  async getAll(): Promise<Record<string, string>> {
    return this.appSettingsService.getAll();
  }

  @Patch()
  async update(@Body() body: AppSettingsUpdateDto, @Request() req: AuthRequest): Promise<Record<string, string>> {
    // Requiring 2FA from admins while having none yourself would lock you out of the admin area at once.
    if (body[REQUIRE_ADMIN_MFA_KEY] === 'true' && !(await this.mfa.isEnabled(req.user.userId)))
      throw new BadRequestException('Turn on two-factor authentication for your own account first');
    // Field by field: only these keys can ever be written, and one that was left out is not touched.
    const { appName, allowRegistration, requireAdminMfa, publicShareLinks, mcpEnabled } = body;
    const given = Object.entries({ appName, allowRegistration, requireAdminMfa, publicShareLinks, mcpEnabled });
    await this.appSettingsService.setMany(
      Object.fromEntries(given.filter((entry): entry is [string, string] => entry[1] !== undefined)),
    );
    return this.appSettingsService.getAll();
  }
}
