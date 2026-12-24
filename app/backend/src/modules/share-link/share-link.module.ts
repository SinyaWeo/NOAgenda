import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ShareLink } from './share-link.entity';
import { Node } from '../node/node.entity';
import { NodeModule } from '../node/node.module';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { ShareLinkService } from './share-link.service';
import { ShareLinkController, SharedViewController } from './share-link.controller';

@Module({
  imports: [TypeOrmModule.forFeature([ShareLink, Node]), NodeModule, AppSettingsModule],
  providers: [ShareLinkService],
  controllers: [SharedViewController, ShareLinkController],
  exports: [ShareLinkService],
})
export class ShareLinkModule {}
