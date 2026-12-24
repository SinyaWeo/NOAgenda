import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { AppSettingsController } from '../app-settings.controller';
import { AppSettingsUpdateDto } from '../dto/app-settings.dto';
import { UserRole } from '../../user/user-role.enum';
import type { AppSettingsService } from '../app-settings.service';
import type { MfaService } from '../../mfa/mfa.service';
import type { AuthRequest } from '../../../common/auth-user';
import { asMock, invalid, validBody } from '../../../common/__tests__/test-utils';

const REQ = asMock<AuthRequest>({ user: { userId: 1, username: 'root', role: UserRole.ADMIN } });

function build(opts: { mfaOn?: boolean } = {}) {
  const service = {
    getAll: jest.fn(async () => ({ appName: 'X' })),
    setMany: jest.fn(async () => undefined),
  };
  const mfa = { isEnabled: jest.fn(async () => opts.mfaOn ?? false) };
  const ctrl = new AppSettingsController(asMock<AppSettingsService>(service), asMock<MfaService>(mfa));
  return { ctrl, service };
}

describe('AppSettingsController', () => {
  it('is restricted to admins', () => {
    expect(Reflect.getMetadata('roles', AppSettingsController)).toEqual([UserRole.ADMIN]);
  });

  it('getAll returns the settings', async () => {
    expect(await build().ctrl.getAll()).toEqual({ appName: 'X' });
  });

  it('update stores only the settings that were sent and returns the fresh map', async () => {
    const { ctrl, service } = build();
    const body = await validBody(AppSettingsUpdateDto, { appName: ' Acme ', mcpEnabled: 'false' });
    expect(await ctrl.update(body, REQ)).toEqual({ appName: 'X' });
    expect(service.setMany).toHaveBeenCalledWith({ appName: 'Acme', mcpEnabled: 'false' });
  });

  it('never writes a key it does not know', async () => {
    const { ctrl, service } = build();
    await ctrl.update(invalid<AppSettingsUpdateDto>({ singleUserMode: 'true', appName: 'A' }), REQ);
    expect(service.setMany).toHaveBeenCalledWith({ appName: 'A' });
  });

  it('only an admin with 2FA on may require it from all admins', async () => {
    const without = build();
    await expect(without.ctrl.update({ requireAdminMfa: 'true' }, REQ)).rejects.toThrow(BadRequestException);
    expect(without.service.setMany).not.toHaveBeenCalled();
    const withMfa = build({ mfaOn: true });
    await withMfa.ctrl.update({ requireAdminMfa: 'true' }, REQ);
    expect(withMfa.service.setMany).toHaveBeenCalledWith({ requireAdminMfa: 'true' });
  });

  it('switching the requirement off is always allowed', async () => {
    const { ctrl, service } = build();
    await ctrl.update({ requireAdminMfa: 'false' }, REQ);
    expect(service.setMany).toHaveBeenCalled();
  });
});

describe('AppSettingsUpdateDto', () => {
  it('accepts every setting the admin page sends', async () => {
    const all = {
      appName: 'x'.repeat(60),
      allowRegistration: 'true',
      requireAdminMfa: 'false',
      publicShareLinks: 'true',
      mcpEnabled: 'false',
    };
    expect(await validBody(AppSettingsUpdateDto, all)).toEqual(all);
    expect(await validBody(AppSettingsUpdateDto, { appName: '' })).toMatchObject({ appName: '' });
  });

  it('measures the app name after trimming', async () => {
    const body = await validBody(AppSettingsUpdateDto, { appName: '  ' + 'x'.repeat(60) + '  ' });
    expect(body.appName).toHaveLength(60);
  });

  it.each<[string, unknown]>([
    ['an array', ['a']],
    ['an unknown setting', { other: 'v' }],
    ['the single-user flag', { singleUserMode: 'true' }],
    ['the sole user', { singleUserId: '1' }],
    ['an app name that is too long', { appName: 'x'.repeat(61) }],
    ['an app name that is not text', { appName: 5 }],
    ['null', { appName: null }],
    ['a switch that is null', { mcpEnabled: null }],
    ['a switch that is neither true nor false', { requireAdminMfa: 'yes' }],
    ['a switch that is not text', { publicShareLinks: true }],
  ])('rejects %s', async (_name, body) => {
    await expect(validBody(AppSettingsUpdateDto, body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
