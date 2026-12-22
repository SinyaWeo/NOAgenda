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
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { CreateApiTokenDto, TokenAccessDto } from './dto/api-token.dto';
import { ApiTokenService, type ApiTokenView, type TokenProjectOption } from './api-token.service';

@Controller('tokens')
@UseGuards(NoApiTokenGuard)
export class ApiTokenController {
  constructor(private readonly service: ApiTokenService) {}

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
  create(@Body() body: CreateApiTokenDto, @Request() req: AuthRequest): Promise<ApiTokenView & { rawToken: string }> {
    const { name, expiresAt, ...access } = body;
    return this.service.create(req.user.userId, name, access, expiresAt ? new Date(expiresAt) : undefined);
  }

  /** Replace what the token may do; the token itself stays the same. */
  @Put(':id/access')
  setAccess(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: TokenAccessDto,
    @Request() req: AuthRequest,
  ): Promise<ApiTokenView> {
    return this.service.setAccess(id, req.user.userId, body);
  }

  /** Let a token paused at its change limit change things again. */
  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  resume(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<ApiTokenView> {
    return this.service.resume(id, req.user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    return this.service.remove(id, req.user.userId);
  }
}
