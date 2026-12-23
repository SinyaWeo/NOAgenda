import { SessionModule } from '../session/session.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModule } from '../user/user.module';
import { OidcProvider } from './oidc-provider.entity';
import { UserIdentity } from './user-identity.entity';
import { OidcClient } from './oidc-client';
import { OidcService } from './oidc.service';
import { OidcAdminController, UserIdentityController } from './oidc.controller';

/**
 * Single sign-on via OpenID Connect (switched on by the `sso` plugin). Signing in is routed through
 * AuthController (`/auth/oidc/...`), which imports this module.
 */
@Module({
  imports: [TypeOrmModule.forFeature([OidcProvider, UserIdentity]), UserModule, SessionModule],
  providers: [OidcClient, OidcService],
  controllers: [UserIdentityController, OidcAdminController],
  exports: [OidcService],
})
export class OidcModule {}
