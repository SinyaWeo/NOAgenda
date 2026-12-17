import 'reflect-metadata';
import { ApiTokenController } from '../api-token.controller';
import { NoApiTokenGuard } from '../../auth/no-api-token.guard';
import type { ApiTokenService } from '../api-token.service';
import type { CreateApiTokenDto } from '../dto/api-token.dto';
import { asMock, authReq } from '../../../common/__tests__/test-utils';

function build() {
  const service = {
    findAll: jest.fn(async () => []),
    create: jest.fn(async () => ({ id: 1, rawToken: 'noa_x' })),
    remove: jest.fn(async () => undefined),
  };
  return { ctrl: new ApiTokenController(asMock<ApiTokenService>(service)), service };
}
const req = authReq(7);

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

  it('remove passes the caller id for ownership checks', async () => {
    const { ctrl, service } = build();
    await ctrl.remove(3, req);
    expect(service.remove).toHaveBeenCalledWith(3, 7);
  });
});
