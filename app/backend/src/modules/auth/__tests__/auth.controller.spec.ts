import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthRequest } from '../../../common/auth-user';
import { asMock } from '../../../common/__tests__/test-utils';
import { AuthController } from '../auth.controller';
import { AuthService } from '../auth.service';
import { AppSettingsService } from '../../app-settings/app-settings.service';
import { EmailVerificationService } from '../../email-verification/email-verification.service';
import { MailService } from '../../mail/mail.service';
import { OidcService } from '../../oidc/oidc.service';

describe('AuthController', () => {
  let controller: AuthController;
  let service: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: { login: jest.fn(), refresh: jest.fn() },
        },
        { provide: EmailVerificationService, useValue: { required: false } },
        { provide: AppSettingsService, useValue: { get: jest.fn() } },
        { provide: MailService, useValue: { enabled: false } },
        { provide: OidcService, useValue: { publicProviders: jest.fn(async () => []) } },
      ],
    }).compile();
    controller = module.get<AuthController>(AuthController);
    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('refresh', () => {
    const req = asMock<AuthRequest>({ headers: { cookie: 'noa_rt=abc' }, get: () => undefined, ip: '1.2.3.4' });
    const response = () => ({ clearCookie: jest.fn(), cookie: jest.fn(), setHeader: jest.fn(), append: jest.fn() });
    const touched = (res: ReturnType<typeof response>) =>
      Object.values(res).reduce((n, fn) => n + fn.mock.calls.length, 0);

    it('deletes the cookie when there is no session behind it', async () => {
      const res = response();
      jest.spyOn(service, 'refresh').mockRejectedValue(new UnauthorizedException('Invalid refresh token'));
      await expect(controller.refresh(req, asMock<Response>(res))).rejects.toBeInstanceOf(UnauthorizedException);
      expect(touched(res)).toBe(1);
    });

    it('keeps it after a server failure: the session is still good', async () => {
      const res = response();
      jest.spyOn(service, 'refresh').mockRejectedValue(new Error('database is gone'));
      await expect(controller.refresh(req, asMock<Response>(res))).rejects.toThrow('database is gone');
      expect(touched(res)).toBe(0);
    });
  });
});
