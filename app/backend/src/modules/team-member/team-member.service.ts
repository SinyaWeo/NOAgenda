import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, In, Repository } from 'typeorm';
import { sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { unshareIdeas } from '../node/node-sql';
import { TeamMember, TeamRole } from './team-member.entity';

@Injectable()
export class TeamMemberService {
  constructor(
    @InjectRepository(TeamMember)
    private readonly teamMemberRepository: Repository<TeamMember>,
  ) {}

  async findAll(teamId?: number): Promise<TeamMember[]> {
    const where = teamId ? { team: { id: teamId } } : {};
    return this.teamMemberRepository.find({ where, relations: { user: true, team: true } });
  }

  async findByTeamIds(teamIds: number[]): Promise<TeamMember[]> {
    if (!teamIds.length) return [];
    return this.teamMemberRepository.find({
      where: { team: { id: In(teamIds) } },
      relations: { user: true, team: true },
    });
  }

  async findById(id: number): Promise<TeamMember | null> {
    return this.teamMemberRepository.findOne({ where: { id }, relations: { team: true, user: true } });
  }

  /** New members always start as regular members; only the app admin promotes. */
  async add(userId: number, teamId: number): Promise<TeamMember> {
    const newMember = this.teamMemberRepository.create({
      user: { id: userId },
      team: { id: teamId },
      role: TeamRole.MEMBER,
    });
    return this.teamMemberRepository.save(newMember);
  }

  /** A team must always keep at least one manager (never demote or remove the last one). */
  private async assertNotLastManager(m: EntityManager, member: TeamMember): Promise<void> {
    // All members locked, as they are now: two changes at once must not each count on the other manager.
    const all = await sqlRunner(m)<{ id: number; role: TeamRole }>(
      'SELECT id, role FROM team_members WHERE teamId = ? ORDER BY id FOR UPDATE',
      [member.team.id],
    );
    if (all.some((x) => x.id === member.id && x.role !== TeamRole.MANAGER)) return;
    if (!all.some((x) => x.id !== member.id && x.role === TeamRole.MANAGER))
      throw new BadRequestException('A team must keep at least one manager');
  }

  async setRole(teamId: number, memberId: number, role: TeamRole): Promise<TeamMember> {
    const member = await this.findById(memberId);
    if (!member || member.team.id !== teamId) throw new NotFoundException();
    await inTransaction(this.teamMemberRepository.manager, async (m) => {
      if (role === TeamRole.MEMBER) await this.assertNotLastManager(m, member);
      await m.getRepository(TeamMember).update(memberId, { role });
    });
    member.role = role;
    return member;
  }

  /** The ideas they shared with the team go with them: sharing is only for teams one is in. */
  async remove(member: TeamMember): Promise<void> {
    await inTransaction(this.teamMemberRepository.manager, async (m) => {
      await this.assertNotLastManager(m, member);
      await unshareIdeas(sqlRunner(m), member.user.id, member.team.id);
      await m.getRepository(TeamMember).delete(member.id);
    });
  }
}
