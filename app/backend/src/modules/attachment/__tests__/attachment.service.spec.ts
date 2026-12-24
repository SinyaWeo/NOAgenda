import type { Repository } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';
import { runInRequest } from '../../../common/request-context';
import { Access, type NodeAccessService } from '../../node/node-access.service';
import type { Attachment } from '../attachment.entity';
import { AttachmentService } from '../attachment.service';

/** `files`: bytes per task. The user (1) can open the tasks in `open`. */
function build(files: Record<number, number>, open: number[]) {
  const total = Object.values(files).reduce((a, b) => a + b, 0);
  const qb: Record<string, jest.Mock> = {};
  for (const k of ['select', 'addSelect', 'where', 'groupBy']) qb[k] = jest.fn(() => qb);
  qb.getRawOne = jest.fn(async () => ({ total: String(total) }));
  qb.getRawMany = jest.fn(async () => Object.entries(files).map(([nodeId, b]) => ({ nodeId, bytes: String(b) })));
  const access = { level: jest.fn(async (_user: number, id: number) => (open.includes(id) ? Access.READ : 0)) };
  const svc = new AttachmentService(
    asMock<Repository<Attachment>>({ createQueryBuilder: () => qb }),
    asMock<NodeAccessService>(access),
  );
  return { svc, access, qb };
}

describe('AttachmentService.fits', () => {
  it('within the quota nothing more is looked up', async () => {
    const { svc, qb } = build({ 5: 60 }, []);
    expect(await svc.fits(1, 40, 100)).toBe(true);
    expect(qb.getRawMany).not.toHaveBeenCalled();
  });

  it('files in tasks the user can still open count', async () => {
    const { svc } = build({ 5: 60, 6: 30 }, [5, 6]);
    expect(await svc.fits(1, 11, 100)).toBe(false);
  });

  it('files in tasks they lost do not: they could not delete them', async () => {
    const { svc } = build({ 5: 60, 6: 30 }, [5]);
    expect(await svc.fits(1, 40, 100)).toBe(true);
    expect(await svc.fits(1, 41, 100)).toBe(false);
  });

  it('a limited token sees less than its owner, so there everything counts', async () => {
    const { svc, access } = build({ 5: 60, 6: 30 }, [5]);
    const user = asMock<NonNullable<Parameters<typeof runInRequest>[0]['user']>>({ userId: 1, apiTokenLimit: {} });
    expect(await runInRequest({ user }, () => svc.fits(1, 40, 100))).toBe(false);
    expect(access.level).not.toHaveBeenCalled();
  });
});
