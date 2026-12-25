import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TeamMemberController } from '../team-member.controller';
import { TeamMemberService } from '../team-member.service';
import { TeamRole } from '../team-member.entity';
import type { TeamService } from '../../team/team.service';
import type { TeamAccessService } from '../../team/team-access.service';
import type { NotificationService } from '../../notification/notification.service';
import { UserRole } from '../../user/user-role.enum';
import { asMock, authReq } from '../../../common/__tests__/test-utils';
import type { Repository } from 'typeorm';
import type { TeamMember } from '../team-member.entity';

function build(target: { role: TeamRole }, managerCount = 2) {
  const member = { id: 9, team: { id: 3 }, user: { id: 7 }, ...target };
  const service = {
    findById: jest.fn(async () => member),
    remove: jest.fn(async () => undefined),
    add: jest.fn(async () => member),
  };
  const access = {
    assertManage: jest.fn(async () => undefined),
    assertView: jest.fn(async () => undefined),
    assertAdminAction: jest.fn(async () => undefined),
  };
  const notifications = { notify: jest.fn(async () => true) };
  const ctrl = new TeamMemberController(
    asMock<TeamMemberService>(service),
    asMock<TeamService>({ findAll: jest.fn(async () => []), findById: jest.fn(async () => ({ id: 3, name: 'Ops' })) }),
    asMock<TeamAccessService>(access),
    asMock<NotificationService>(notifications),
  );
  // The team as locked in the transaction: the target and as many other managers as asked for.
  const others = target.role === TeamRole.MANAGER ? managerCount - 1 : managerCount;
  const rows = [
    { id: 9, role: target.role },
    ...Array.from({ length: others }, (_, i) => ({ id: 20 + i, role: TeamRole.MANAGER })),
  ];
  const query = jest.fn(async (_sql: string, _params?: unknown[]) => rows);
  const repo = {
    update: jest.fn(),
    delete: jest.fn(),
    findOne: jest.fn(async () => member),
    manager: {
      transaction: async (_level: string, fn: (m: object) => unknown) => fn({ query, getRepository: () => repo }),
    },
  };
  const real = new TeamMemberService(asMock<Repository<TeamMember>>(repo));
  return { ctrl, service, access, notifications, real, repo, member, query };
}

describe('team member rules', () => {
  it('a manager removes a regular member after the manage check', async () => {
    const { ctrl, service, access } = build({ role: TeamRole.MEMBER });
    await ctrl.remove(9, authReq(2));
    expect(access.assertManage).toHaveBeenCalledWith(expect.objectContaining({ userId: 2 }), 3);
    expect(service.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
  });

  it('anybody may leave by themselves, a manager too, but not with an API token', async () => {
    for (const role of [TeamRole.MEMBER, TeamRole.MANAGER]) {
      const { ctrl, service, access } = build({ role });
      await ctrl.remove(9, authReq(7));
      expect(access.assertManage).not.toHaveBeenCalled();
      expect(service.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
    }
    const { ctrl, service, access } = build({ role: TeamRole.MEMBER });
    access.assertManage.mockRejectedValueOnce(new ForbiddenException());
    await expect(ctrl.remove(9, authReq(7, { viaApiToken: true }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('tells whoever was added, naming the team', async () => {
    const { ctrl, notifications } = build({ role: TeamRole.MEMBER });
    await ctrl.add({ userId: 7, teamId: 3 }, authReq(2));
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'team_added', recipients: [7], actorId: 2, teamId: 3, title: 'Ops' }),
    );
  });

  it('a manager cannot remove another manager', async () => {
    const { ctrl, service } = build({ role: TeamRole.MANAGER });
    await expect(ctrl.remove(9, authReq(2))).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('the app admin can remove a manager (session with step-up), but never the last one', async () => {
    const { ctrl, service, access } = build({ role: TeamRole.MANAGER });
    await ctrl.remove(9, authReq(1, { role: UserRole.ADMIN }));
    expect(access.assertAdminAction).toHaveBeenCalledWith(expect.objectContaining({ userId: 1 }));
    expect(service.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
  });

  it('removing a manager stops when the admin check fails', async () => {
    const { ctrl, service, access } = build({ role: TeamRole.MANAGER });
    access.assertAdminAction.mockRejectedValueOnce(new ForbiddenException());
    await expect(ctrl.remove(9, authReq(1, { role: UserRole.ADMIN }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('new members are always plain members', async () => {
    const { real } = build({ role: TeamRole.MEMBER });
    const repo = { create: jest.fn((x: object) => x), save: jest.fn(async (x: object) => x) };
    const svc = new TeamMemberService(asMock<Repository<TeamMember>>(repo));
    await svc.add(7, 3);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ role: TeamRole.MEMBER }));
    expect(real).toBeDefined();
  });

  it('the last manager cannot be demoted or removed; others can', async () => {
    const last = build({ role: TeamRole.MANAGER }, 1);
    await expect(last.real.setRole(3, 9, TeamRole.MEMBER)).rejects.toBeInstanceOf(BadRequestException);
    expect(last.repo.update).not.toHaveBeenCalled();
    await expect(last.real.remove(asMock<TeamMember>(last.member))).rejects.toBeInstanceOf(BadRequestException);
    expect(last.repo.delete).not.toHaveBeenCalled();
    const spare = build({ role: TeamRole.MANAGER }, 2);
    await spare.real.setRole(3, 9, TeamRole.MEMBER);
    expect(spare.repo.update).toHaveBeenCalledWith(9, { role: TeamRole.MEMBER });
  });

  it('leaving ends the sharing of ideas with that team, in the same transaction', async () => {
    const m = build({ role: TeamRole.MEMBER }, 1);
    await m.real.remove(asMock<TeamMember>(m.member));
    const unshared = m.query.mock.calls.find(([sql]) => sql.startsWith('DELETE it FROM idea_teams'));
    expect(unshared?.[1]).toEqual([3, 7]);
    expect(m.repo.delete).toHaveBeenCalledWith(9);
  });

  it('promoting never needs the last-manager check', async () => {
    const m = build({ role: TeamRole.MEMBER }, 1);
    await m.real.setRole(3, 9, TeamRole.MANAGER);
    expect(m.repo.update).toHaveBeenCalledWith(9, { role: TeamRole.MANAGER });
  });
});
