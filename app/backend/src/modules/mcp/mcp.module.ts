import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { NodeModule } from '../node/node.module';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';

@Module({
  imports: [NodeModule, AppSettingsModule],
  providers: [McpService],
  controllers: [McpController],
})
export class McpModule {}
