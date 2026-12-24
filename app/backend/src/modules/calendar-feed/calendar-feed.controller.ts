import type { AuthRequest } from '../../common/auth-user';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { CreateCalendarFeedDto } from './dto/calendar-feed.dto';
import { CalendarFeedService, type CalendarFeedInfo } from './calendar-feed.service';

/** The subscription itself: no session, the secret token in the URL is the credential. */
@Controller('calendar')
export class CalendarSubscriptionController {
  constructor(private readonly service: CalendarFeedService) {}

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get(':file')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Cache-Control', 'private, max-age=300')
  @Header('X-Robots-Tag', 'noindex')
  async feed(@Param('file') file: string): Promise<string> {
    const token = file.endsWith('.ics') ? file.slice(0, -4) : file;
    const body = await this.service.render(token);
    if (body === null) throw new NotFoundException();
    return body;
  }
}

/** Managing one's feeds needs an interactive login, like API tokens. */
@Controller('calendar-feeds')
@UseGuards(NoApiTokenGuard)
export class CalendarFeedController {
  constructor(private readonly service: CalendarFeedService) {}

  @Get()
  findAll(@Request() req: AuthRequest): Promise<CalendarFeedInfo[]> {
    return this.service.findAll(req.user.userId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body() body: CreateCalendarFeedDto,
    @Request() req: AuthRequest,
  ): Promise<CalendarFeedInfo & { rawToken: string }> {
    return this.service.create(req.user.userId, body.name, body.projectId);
  }

  /** Let a feed stopped by a password reset work again. */
  @Post(':id/resume')
  @HttpCode(HttpStatus.NO_CONTENT)
  resume(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    return this.service.resume(id, req.user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    return this.service.remove(id, req.user.userId);
  }
}
