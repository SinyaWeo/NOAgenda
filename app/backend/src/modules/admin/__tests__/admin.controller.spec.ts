import type { ActivityService } from '../../activity/activity.service';
import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdminController } from '../admin.controller';
import { UserRole } from '../../user/user-role.enum';
import type { UserService } from '../../user/user.service';
import type { AccountService } from '../../account/account.service';
import type { SessionService } from '../../session/session.service';
import type { TeamService } from '../../team/team.service';
import type { TeamMemberService } from '../../team-member/team-member.service';
import { TeamRole } from '../../team-member/team-member.entity';
import { asMock, authReq, invalid } from '../../../common/__tests__/test-utils';
import type { TransferredProject } from '../../account/account.service';
import type { ProjectTransferService } from '../project-transfer.service';
import type { MfaService } from '../../mfa/mfa.service';
import type { AuthService } from '../../auth/auth.service';

function build(setRoleResult: unknown = { id: 2, username: 'bob', role: 'admin', password: 'HASH' }) {
  const users = {
    findAllAdmin: jest.fn(async () => [{ id: 1 }]),
    setRole: jest.fn(async () => setRoleResult),
    setLocked: jest.fn(async (id: number, isLocked: boolean) =>
      id === 99 ? null : { id, isLocked, password: 'HASH' },
    ),
    findById: jest.fn(async (id: number) =>
      id === 99
        ? null
        : {
            id,
            username: `user${id}`,
            email: `user${id}@example.com`,
            isLocked: id === 7,
            password: 'HASH',
            // 11: an invite still pending; 12: an invited user who has activated; others signed up themselves.
            invitedAt: id === 11 || id === 12 ? new Date() : null,
            isEmailConfirmed: id !== 11,
          },
    ),
    create: jest.fn(async (data: Record<string, unknown>) => ({ id: 11, ...data })),
    // The rule itself is tested with UserService.
    activeOwner: jest.fn(async (id: number) => {
      if ([7, 11, 99].includes(id)) throw new BadRequestException();
      return { id, username: `user${id}` };
    }),
  };
  const auth = {
    sendInvite: jest.fn(async () => ({ delivered: true, link: 'https://app/user/password-reset?token=t&invite=1' })),
  };
  const accounts = {
    purgeUser: jest.fn(async (): Promise<TransferredProject[]> => []),
    ownedProjects: jest.fn(async () => [{ id: 5, name: 'Home', trashed: false, shares: 2 }]),
  };
  const transfers = {
    announce: jest.fn(async () => undefined),
    transfer: jest.fn(async () => ({ id: 5, name: 'Home', ownerId: 3 })),
  };
  const sessions = { revokeAllForUser: jest.fn(async () => undefined) };
  const teams = { findAllWithMembers: jest.fn(async () => [{ id: 7, members: [] }]) };
  const teamMembers = { setRole: jest.fn(async (_t: number, id: number, role: TeamRole) => ({ id, role })) };
  const activity = {
    admin: jest.fn(async () => ({ items: [], next: null })),
    withParents: jest.fn(async (page: unknown) => page),
  };
  const mfa = { adminReset: jest.fn(async () => undefined) };
  return {
    activity,
    ctrl: new AdminController(
      asMock<UserService>(users),
      asMock<AccountService>(accounts),
      asMock<SessionService>(sessions),
      asMock<TeamService>(teams),
      asMock<TeamMemberService>(teamMembers),
      asMock<ActivityService>(activity),
      asMock<ProjectTransferService>(transfers),
      asMock<AuthService>(auth),
      asMock<MfaService>(mfa),
    ),
    mfa,
    auth,
    transfers,
    users,
    accounts,
    sessions,
    teams,
    teamMembers,
  };
}
const req = authReq(1);

describe('AdminController', () => {
  it('is restricted to admins', () => {
    expect(Reflect.getMetadata('roles', AdminController)).toEqual([UserRole.ADMIN]);
  });

  it('activityLog passes the filters, the cursor and the page size to the audit trail', async () => {
    const { ctrl, activity } = build();
    await ctrl.activityLog({ actorId: 3, action: 'task.deleted', before: 40, limit: 20 });
    expect(activity.admin).toHaveBeenCalledWith({ actorId: 3, action: 'task.deleted' }, 40, 20);
  });

  describe('adding a user', () => {
    it('creates an unconfirmed account with an unknown random password and emails the invite', async () => {
      const { ctrl, users, auth } = build();
      const res = await ctrl.createUser({ username: ' neo ', email: 'neo@example.com', name: ' Neo ', language: 'cs' });
      const data = users.create.mock.calls[0][0];
      expect(data).toMatchObject({ username: 'neo', email: 'neo@example.com', name: 'Neo', language: 'cs' });
      expect(data.isEmailConfirmed).toBe(false);
      expect(data.password).toMatch(/^[0-9a-f]{64}$/);
      expect(auth.sendInvite).toHaveBeenCalledWith(expect.objectContaining({ id: 11, email: 'neo@example.com' }));
      expect(res.inviteDelivered).toBe(true);
      expect(res.inviteLink).toBeUndefined();
      expect((res.user as { password?: string }).password).toBeUndefined();
    });

    it('returns the activation link to the admin only when the mail could not be delivered', async () => {
      const { ctrl, auth } = build();
      auth.sendInvite.mockResolvedValueOnce({ delivered: false, link: 'L' });
      expect(await ctrl.createUser({ username: 'neo', email: 'neo@example.com' })).toMatchObject({
        inviteDelivered: false,
        inviteLink: 'L',
      });
    });

    it('resends a pending invite', async () => {
      const { ctrl, auth } = build();
      expect(await ctrl.resendInvite(invalid<number>('11'))).toEqual({ inviteDelivered: true });
      expect(auth.sendInvite).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }));
    });

    it('refuses to resend to an activated or self-registered account, 404 for an unknown one', async () => {
      const { ctrl, auth } = build();
      await expect(ctrl.resendInvite(12)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.resendInvite(3)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.resendInvite(99)).rejects.toBeInstanceOf(NotFoundException);
      expect(auth.sendInvite).not.toHaveBeenCalled();
    });
  });

  it('findAllUsers delegates to findAllAdmin', async () => {
    const { ctrl } = build();
    expect(await ctrl.findAllUsers()).toEqual([{ id: 1 }]);
  });

  it('updateRole sets the role (id coerced to number) and strips the password hash', async () => {
    const { ctrl, users } = build();
    const res = await ctrl.updateRole(invalid<number>('2'), UserRole.ADMIN, req);
    expect(users.setRole).toHaveBeenCalledWith(2, UserRole.ADMIN);
    expect(res).toEqual({ id: 2, username: 'bob', role: 'admin' });
    expect((res as { password?: string }).password).toBeUndefined();
  });

  it('rejects an invalid role without touching the DB', async () => {
    const { ctrl, users } = build();
    await expect(ctrl.updateRole(2, invalid<UserRole>('superuser'), req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.setRole).not.toHaveBeenCalled();
  });

  it('forbids changing your own role (also with a string id)', async () => {
    const { ctrl, users } = build();
    await expect(ctrl.updateRole(invalid<number>('1'), UserRole.USER, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.setRole).not.toHaveBeenCalled();
  });

  it('404 when the user does not exist', async () => {
    const { ctrl } = build(null);
    await expect(ctrl.updateRole(99, UserRole.USER, req)).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('2FA reset', () => {
    it("switches off another user's 2FA", async () => {
      const { ctrl, mfa } = build();
      await ctrl.resetMfa(invalid<number>('2'), req);
      expect(mfa.adminReset).toHaveBeenCalledWith(2);
    });

    it('not your own (that goes through your settings), and 404 for an unknown user', async () => {
      const { ctrl, mfa } = build();
      await expect(ctrl.resetMfa(1, req)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.resetMfa(99, req)).rejects.toBeInstanceOf(NotFoundException);
      expect(mfa.adminReset).not.toHaveBeenCalled();
    });
  });

  describe('lock / delete', () => {
    it('locks a user, revokes their sessions and strips the password', async () => {
      const { ctrl, sessions } = build();
      const res = await ctrl.setLocked(invalid<number>('2'), true, req);
      expect(res).toEqual({ id: 2, isLocked: true });
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(2);
    });

    it('unlocking does not revoke sessions', async () => {
      const { ctrl, sessions } = build();
      await ctrl.setLocked(2, false, req);
      expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('rejects a non-boolean, self-lock and unknown user', async () => {
      const { ctrl } = build();
      await expect(ctrl.setLocked(2, invalid<boolean>('yes'), req)).rejects.toThrow('locked must be a boolean');
      await expect(ctrl.setLocked(invalid<number>('1'), true, req)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.setLocked(99, true, req)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('deletes a user through the account purge', async () => {
      const { ctrl, accounts, transfers } = build();
      await ctrl.removeUser(invalid<number>('2'), {}, req);
      expect(accounts.purgeUser).toHaveBeenCalledWith(2, {});
      expect(transfers.announce).not.toHaveBeenCalled();
    });

    it('rejects deleting yourself or an unknown user', async () => {
      const { ctrl, accounts } = build();
      await expect(ctrl.removeUser(1, {}, req)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.removeUser(99, {}, req)).rejects.toBeInstanceOf(NotFoundException);
      expect(accounts.purgeUser).not.toHaveBeenCalled();
    });

    it('hands the projects to another user and announces each transfer', async () => {
      const { ctrl, accounts, transfers } = build();
      accounts.purgeUser.mockResolvedValueOnce([{ id: 5, name: 'Home' }]);
      await ctrl.removeUser(2, { transferProjectsTo: 3 }, req);
      expect(accounts.purgeUser).toHaveBeenCalledWith(2, { transferProjectsTo: 3 });
      expect(transfers.announce).toHaveBeenCalledWith([{ id: 5, name: 'Home' }], {
        fromName: { deletedUser: true },
        to: { id: 3, username: 'user3' },
        actorId: 1,
        actorName: req.user.username,
      });
    });

    it('does not announce when there was nothing to transfer', async () => {
      const { ctrl, transfers } = build();
      await ctrl.removeUser(2, { transferProjectsTo: 3 }, req);
      expect(transfers.announce).not.toHaveBeenCalled();
    });

    it('refuses a transfer to the deleted user, an unknown, a locked or a never activated user, deleting nothing', async () => {
      const { ctrl, accounts } = build();
      await expect(ctrl.removeUser(2, { transferProjectsTo: 2 }, req)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.removeUser(2, { transferProjectsTo: 99 }, req)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.removeUser(2, { transferProjectsTo: 7 }, req)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.removeUser(2, { transferProjectsTo: 11 }, req)).rejects.toBeInstanceOf(BadRequestException);
      expect(accounts.purgeUser).not.toHaveBeenCalled();
    });

    it('transfers one project with the acting admin and the reason', async () => {
      const { ctrl, transfers } = build();
      expect(await ctrl.transferProject(5, { toUserId: 3, reason: 'Bob left' }, req)).toEqual({
        id: 5,
        name: 'Home',
        ownerId: 3,
      });
      expect(transfers.transfer).toHaveBeenCalledWith(5, 3, { id: 1, username: req.user.username }, 'Bob left');
    });

    it("lists a user's owned projects, 404 for an unknown user", async () => {
      const { ctrl, accounts } = build();
      expect(await ctrl.ownedProjects(2)).toEqual([{ id: 5, name: 'Home', trashed: false, shares: 2 }]);
      expect(accounts.ownedProjects).toHaveBeenCalledWith(2);
      await expect(ctrl.ownedProjects(99)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('lists every team with its members', async () => {
    const { ctrl } = build();
    expect(await ctrl.findAllTeams()).toEqual([{ id: 7, members: [] }]);
  });

  it('setTeamMemberRole coerces ids and returns the new role', async () => {
    const { ctrl, teamMembers } = build();
    const res = await ctrl.setTeamMemberRole(invalid<number>('7'), invalid<number>('3'), { role: TeamRole.MANAGER });
    expect(teamMembers.setRole).toHaveBeenCalledWith(7, 3, TeamRole.MANAGER);
    expect(res).toEqual({ id: 3, role: TeamRole.MANAGER });
  });
});
