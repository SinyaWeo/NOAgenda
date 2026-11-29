import { Module } from '@nestjs/common';
import { PluginRegistry } from '../../plugin/plugin-registry.service';
import { ssoPlugin } from './sso.plugin';

/** Built-in plugin: the on/off switch of single sign-on (modules/oidc does the work). */
@Module({})
export class SsoPluginModule {
  constructor(registry: PluginRegistry) {
    registry.register(ssoPlugin);
  }
}
