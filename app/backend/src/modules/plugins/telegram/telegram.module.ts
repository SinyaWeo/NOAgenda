import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PluginRegistry } from '../../plugin/plugin-registry.service';
import { UserModule } from '../../user/user.module';
import { TelegramApi } from './telegram-api';
import { TelegramController } from './telegram.controller';
import { TelegramLink } from './telegram-link.entity';
import { TelegramLinkCode } from './telegram-link-code.entity';
import { TelegramPoller } from './telegram-poller';
import { telegramPlugin } from './telegram.plugin';
import { TelegramService } from './telegram.service';

/** Built-in plugin: notifications to the user's Telegram chat (see telegram.plugin.ts). */
@Module({
  imports: [TypeOrmModule.forFeature([TelegramLink, TelegramLinkCode]), UserModule],
  providers: [TelegramApi, TelegramService, TelegramPoller],
  controllers: [TelegramController],
})
export class TelegramPluginModule {
  constructor(registry: PluginRegistry, service: TelegramService, api: TelegramApi) {
    registry.register(telegramPlugin(service, api));
  }
}
