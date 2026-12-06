import type { AuthRequest } from '../../../common/auth-user';
import { Controller, HttpCode, Post, Request, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { NotInDemoGuard } from '../../../common/guards/not-in-demo.guard';
import { TelegramService } from './telegram.service';

/** The signed-in user connects their Telegram chat. */
@Controller('user/plugins/telegram')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  /** A one-time `t.me/<bot>?start=<code>` link, valid for 15 minutes; pressing Start in Telegram links the chat. */
  @Post('link')
  @HttpCode(200)
  @UseGuards(NotInDemoGuard)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async link(@Request() req: AuthRequest): Promise<{ url: string; expiresAt: Date }> {
    return this.telegram.createLinkCode(req.user.userId);
  }
}
