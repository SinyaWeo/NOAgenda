import { Module } from '@nestjs/common';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccountModule } from '../account/account.module';
import { UserModule } from '../user/user.module';
import { SessionModule } from '../session/session.module';
import { ApiTokenModule } from '../api-token/api-token.module';
import { EmailVerificationModule } from '../email-verification/email-verification.module';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { MfaModule } from '../mfa/mfa.module';
import { OidcModule } from '../oidc/oidc.module';
import { CalendarFeedModule } from '../calendar-feed/calendar-feed.module';
import { ShareLinkModule } from '../share-link/share-link.module';
import { WebhookModule } from '../webhook/webhook.module';
import { AccessStopService } from './access-stop.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { StepUpController } from './step-up.controller';
import { JwtStrategy } from './jwt.strategy';
import { PasswordResetToken } from './password-reset-token.entity';

@Module({
  imports: [
    AccountModule,
    UserModule,
    SessionModule,
    ApiTokenModule,
    EmailVerificationModule,
    AppSettingsModule,
    MfaModule,
    OidcModule,
    CalendarFeedModule,
    WebhookModule,
    ShareLinkModule,
    PassportModule,
    TypeOrmModule.forFeature([PasswordResetToken]),
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: process.env.JWT_SECRET,
        // Short-lived: the long-lived credential is the rotating refresh cookie.
        signOptions: {
          expiresIn: (process.env.ACCESS_TOKEN_TTL || '15m') as JwtSignOptions['expiresIn'],
          algorithm: 'HS256',
        },
      }),
    }),
  ],
  providers: [AuthService, AccessStopService, JwtStrategy],
  controllers: [AuthController, StepUpController],
  exports: [AuthService],
})
export class AuthModule {}
