import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Mocks } from '../../../common/__tests__/test-utils';
import { asMock, authReq } from '../../../common/__tests__/test-utils';
import type { NodeAccessService } from '../../node/node-access.service';
import { Access } from '../../node/node-access.service';
import { ActivityController } from '../activity.controller';
import type { ActivityService } from '../activity.service';

describe('ActivityController', () => {
  let activity: Mocks;
  let access: Mocks;
  let ctrl: ActivityController;
  const page = { items: [], next: null };

  beforeEach(() => {
    activity = {
      forNode: jest.fn(async () => page),
      forProject: jest.fn(async () => page),
      mine: jest.fn(async () => page),
      withParents: jest.fn(async (p: unknown) => p),
    };
    access = { assertRead: jest.fn(), assertProject: jest.fn(), level: jest.fn(async () => Access.READ) };
    ctrl = new ActivityController(asMock<ActivityService>(activity), asMock<NodeAccessService>(access));
  });

  it('a node feed needs read access to the node', async () => {
    await ctrl.list({ nodeId: 5 }, authReq(2));
    expect(access.assertRead).toHaveBeenCalledWith(2, 5);
    expect(activity.forNode).toHaveBeenCalledWith(5, false, undefined, undefined);
  });

  it('a denied node feed returns nothing', async () => {
    access.assertRead.mockRejectedValue(new ForbiddenException());
    await expect(ctrl.list({ nodeId: 5 }, authReq(2))).rejects.toBeInstanceOf(ForbiddenException);
    expect(activity.forNode).not.toHaveBeenCalled();
  });

  it('a project feed needs read access to the project', async () => {
    await ctrl.list({ projectId: 10, before: 50, limit: 10 }, authReq(2));
    expect(access.assertProject).toHaveBeenCalledWith(2, 10, Access.READ);
    expect(activity.forProject).toHaveBeenCalledWith(10, false, 50, 10);
  });

  it('only a Manager gets the entries about who has access', async () => {
    access.level.mockResolvedValue(Access.ADMIN);
    await ctrl.list({ projectId: 10 }, authReq(2));
    await ctrl.list({ nodeId: 5 }, authReq(2));
    expect(activity.forProject).toHaveBeenCalledWith(10, true, undefined, undefined);
    expect(activity.forNode).toHaveBeenCalledWith(5, true, undefined, undefined);
  });

  it('names the other end of a link only to someone who can read it', async () => {
    const link = (to: object) => ({ action: 'task.relation_changed', changes: { relation: { from: null, to } } });
    const open = { kind: 'blocks', taskId: 7, title: 'Open' };
    const secret = { kind: 'related', taskId: 8, title: 'Secret' };
    activity.forProject.mockResolvedValue({ items: [link(open), link(secret)], next: null });
    access.level.mockImplementation(async (_user: number, id: number) => (id === 8 ? Access.NONE : Access.READ));
    const { items } = await ctrl.list({ projectId: 10 }, authReq(2));
    expect(items.map((e) => e.changes?.relation)).toEqual([
      { from: null, to: open },
      { from: null, to: { kind: 'related', title: null, hidden: true } },
    ]);
  });

  it('names the places of a move only as far as the reader can open them', async () => {
    access.level.mockImplementation(async (_user: number, id: number) => (id === 8 ? Access.NONE : Access.READ));
    await ctrl.list({ projectId: 10 }, authReq(2));
    const mayName = activity.withParents.mock.calls[0][1] as (id: number) => Promise<boolean>;
    expect([await mayName(7), await mayName(8)]).toEqual([true, false]);
  });

  it("scope=mine is the caller's own feed and checks nothing else", async () => {
    await ctrl.list({ scope: 'mine' }, authReq(4));
    expect(activity.mine).toHaveBeenCalledWith(4, undefined, undefined);
  });

  it('requires exactly one of nodeId, projectId, scope', async () => {
    await expect(ctrl.list({}, authReq(2))).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctrl.list({ nodeId: 1, projectId: 2 }, authReq(2))).rejects.toBeInstanceOf(BadRequestException);
  });
});
