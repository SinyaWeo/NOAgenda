import 'reflect-metadata';
import { ApiTokenController } from '../api-token.controller';
import { NoApiTokenGuard } from '../../auth/no-api-token.guard';
import type { SessionService } from '../../session/session.service';
import type { ApiTokenService } from '../api-token.service';
import type { CreateApiTokenDto } from '../dto/api-token.dto';
import { asMock, authReq } from '../../../common/__tests__/test-utils';

function build(elevated = true) {
  const service = {
    findAll: jest.fn(async () => []),
    create: jest.fn(async () => ({ id: 1, rawToken: 'noa_x' })),
    remove: jest.fn(async () => undefined),
    widens: jest.fn(async () => true),
    setAccess: jest.fn(async () => ({ id: 1 })),
    isSuspended: jest.fn(async () => true),
    resume: jest.fn(async () => ({ id: 1 })),
  };
  const sessions = { elevatedUntil: jest.fn(async () => (elevated ? new Date(Date.now() + 60_000) : null)) };
  const ctrl = new ApiTokenController(asMock<ApiTokenService>(service), asMock<SessionService>(sessions));
  return { ctrl, service };
}
const base = authReq(7);
const req = { ...base, user: { ...base.user, sessionId: 55 } } as typeof base;

describe('ApiTokenController', () => {
  it('cannot be used with an API token itself (NoApiTokenGuard)', () => {
    expect(Reflect.getMetadata('__guards__', ApiTokenController)).toContain(NoApiTokenGuard);
  });

  it('findAll is scoped to the caller', async () => {
    const { ctrl, service } = build();
    await ctrl.findAll(req);
    expect(service.findAll).toHaveBeenCalledWith(7);
  });

  it('create passes the access on and converts expiresAt to a Date', async () => {
    const { ctrl, service } = build();
    await ctrl.create({ name: 'a' } as CreateApiTokenDto, req);
    expect(service.create).toHaveBeenCalledWith(7, 'a', {}, undefined);
    await ctrl.create({ name: 'b', scope: 'write', expiresAt: '2030-01-01T00:00:00.000Z' } as CreateApiTokenDto, req);
    expect(service.create).toHaveBeenLastCalledWith(7, 'b', { scope: 'write' }, new Date('2030-01-01T00:00:00.000Z'));
  });

  it('an expiry in the past is refused before the password is asked for', async () => {
    const { ctrl, service } = build(false);
    const past = { name: 'a', expiresAt: '2020-01-01T00:00:00.000Z' } as CreateApiTokenDto;
    await expect(ctrl.create(past, req)).rejects.toThrow('The expiry must be in the future');
    expect(service.create).not.toHaveBeenCalled();
  });

  it('making, widening and resuming a stopped token need the password again', async () => {
    const { ctrl, service } = build(false);
    const denied = { response: { code: 'STEP_UP_REQUIRED' } };
    await expect(ctrl.create({ name: 'a' } as CreateApiTokenDto, req)).rejects.toMatchObject(denied);
    await expect(ctrl.setAccess(1, { scope: 'delete' }, req)).rejects.toMatchObject(denied);
    await expect(ctrl.resume(1, req)).rejects.toMatchObject(denied);
    for (const f of [service.create, service.setAccess, service.resume]) expect(f).not.toHaveBeenCalled();
  });

  it('taking access away and resuming at the change limit do not', async () => {
    const { ctrl, service } = build(false);
    service.widens.mockResolvedValue(false);
    service.isSuspended.mockResolvedValue(false);
    await ctrl.setAccess(1, { scope: 'read' }, req);
    await ctrl.resume(1, req);
    expect(service.setAccess).toHaveBeenCalledWith(1, 7, { scope: 'read' });
    expect(service.resume).toHaveBeenCalledWith(1, 7);
  });

  it('remove passes the caller id for ownership checks', async () => {
    const { ctrl, service } = build();
    await ctrl.remove(3, req);
    expect(service.remove).toHaveBeenCalledWith(3, 7);
  });
});
