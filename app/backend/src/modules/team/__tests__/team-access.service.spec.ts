import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TeamAccessService, TeamLevel } from '../team-access.service';
import { TeamRole } from '../../team-member/team-member.entity';
import { UserRole } from '../../user/user-role.enum';
import { asMock } from '../../../common/__tests__/test-utils';
import type { Repository } from 'typeorm';
import type { Team } from '../team.entity';
import type { TeamMember } from '../../team-member/team-member.entity';
import type { SessionService } from '../../session/session.service';

function build(opts: { teamExists?: boolean; role?: TeamRole | null; elevated?: boolean } = {}) {
  const teams = { exists: jest.fn(async () => opts.teamExists ?? true) };
  const members = { findOne: jest.fn(async () => (opts.role ? { role: opts.role } : null)) };
  const sessions = {
    elevatedUntil: jest.fn(async () => (opts.elevated ? new Date(Date.now() + 60_000) : null)),
  };
  const svc = new TeamAccessService(
    asMock<Repository<Team>>(teams),
    asMock<Repository<TeamMember>>(members),
    asMock<SessionService>(sessions),
  );
  return { svc, members, sessions };
}
const user = { userId: 5, role: UserRole.USER };
const admin = { userId: 1, role: UserRole.ADMIN, sessionId: 7 };
const adminToken = { userId: 1, role: UserRole.ADMIN, apiTokenId: 4 };
const stepUpRequired = expect.objectContaining({ response: expect.objectContaining({ code: 'STEP_UP_REQUIRED' }) });

describe('TeamAccessService', () => {
  it('levels: outsider NONE, member MEMBER, manager MANAGER', async () => {
    await expect(build({ role: null }).svc.level(user, 3)).resolves.toBe(TeamLevel.NONE);
    await expect(build({ role: TeamRole.MEMBER }).svc.level(user, 3)).resolves.toBe(TeamLevel.MEMBER);
    await expect(build({ role: TeamRole.MANAGER }).svc.level(user, 3)).resolves.toBe(TeamLevel.MANAGER);
  });

  it('the app admin manages every team without a membership lookup', async () => {
    const { svc, members } = build({ role: null });
    await expect(svc.level(admin, 3)).resolves.toBe(TeamLevel.MANAGER);
    expect(members.findOne).not.toHaveBeenCalled();
  });

  it('view: an outsider gets 404 (team ids cannot be probed), a member is allowed', async () => {
    await expect(build({ role: null }).svc.assertView(user, 3)).rejects.toBeInstanceOf(NotFoundException);
    await expect(build({ role: null }).svc.assertManage(user, 3)).rejects.toBeInstanceOf(NotFoundException);
    await expect(build({ role: TeamRole.MEMBER }).svc.assertView(user, 3)).resolves.toBeUndefined();
  });

  it('manage: member forbidden, manager allowed, admin allowed after step-up', async () => {
    await expect(build({ role: TeamRole.MEMBER }).svc.assertManage(user, 3)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(build({ role: TeamRole.MANAGER }).svc.assertManage(user, 3)).resolves.toBeUndefined();
    await expect(build({ role: null, elevated: true }).svc.assertManage(admin, 3)).resolves.toBeUndefined();
  });

  it('the admin override changes nothing without a recent step-up; reading stays free', async () => {
    await expect(build({ role: null }).svc.assertManage(admin, 3)).rejects.toEqual(stepUpRequired);
    await expect(build({ role: TeamRole.MEMBER }).svc.assertManage(admin, 3)).rejects.toEqual(stepUpRequired);
    await expect(build({ role: null }).svc.assertView(admin, 3)).resolves.toBeUndefined();
  });

  it('an admin who really manages the team needs no step-up', async () => {
    const { svc, sessions } = build({ role: TeamRole.MANAGER });
    await expect(svc.assertManage(admin, 3)).resolves.toBeUndefined();
    expect(sessions.elevatedUntil).not.toHaveBeenCalled();
  });

  it('an API token of the admin gets no override: only the admin’s own memberships count', async () => {
    await expect(build({ role: null }).svc.level(adminToken, 3)).resolves.toBe(TeamLevel.NONE);
    await expect(build({ role: null }).svc.assertView(adminToken, 3)).rejects.toBeInstanceOf(NotFoundException);
    await expect(build({ role: TeamRole.MEMBER }).svc.assertManage(adminToken, 3)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(build({ role: TeamRole.MANAGER }).svc.assertManage(adminToken, 3)).resolves.toBeUndefined();
  });

  it('admin-only team actions need a session with a recent step-up', async () => {
    await expect(build({ elevated: true }).svc.assertAdminAction(adminToken)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(build().svc.assertAdminAction(admin)).rejects.toEqual(stepUpRequired);
    await expect(build({ elevated: true }).svc.assertAdminAction(admin)).resolves.toBeUndefined();
  });

  it('unknown team is 404, also for the admin', async () => {
    await expect(build({ teamExists: false }).svc.assertManage(admin, 3)).rejects.toBeInstanceOf(NotFoundException);
  });
});
