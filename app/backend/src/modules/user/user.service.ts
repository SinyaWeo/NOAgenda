import { Injectable, ConflictException, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, QueryFailedError } from 'typeorm';
import { User } from './user.entity';
import { UserRole } from './user-role.enum';
import { chunks, marks, sqlRunner } from '../../common/sql';
import { mfaMissingSql } from '../mfa/mfa-policy';
import { workingAdminSql } from '../../common/working-admin';
import { inTransaction } from '../../common/transaction';
import { hashPassword } from '../../common/password';

/** Said to somebody else, unlike `LAST_ADMIN` (account.service.ts), which is about the reader's own account. */
export const ONLY_ADMIN_LEFT = 'This is the only administrator left. Make someone else an administrator first.';

@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  /** Query builder that also selects the (select:false) password hash. */
  private withPassword() {
    return this.userRepository.createQueryBuilder('u').addSelect('u.password');
  }

  async findByUsername(username: string): Promise<User | null> {
    return this.withPassword().where('u.username = :username', { username }).getOne();
  }

  /**
   * The account somebody means at sign-in: by username, or else by email address. The username wins, because older ones
   * may look like somebody's address. Spaces around it are ignored, except by a name that was saved with them.
   */
  async findByLogin(login: string): Promise<User | null> {
    const typed = login.trim();
    return this.withPassword()
      .addSelect('CASE WHEN u.username = :login THEN 0 WHEN u.username = :typed THEN 1 ELSE 2 END', 'preferred')
      .where('u.username = :login OR u.username = :typed OR u.email = :typed', { login, typed })
      .orderBy('preferred', 'ASC')
      .limit(1)
      .getOne();
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.withPassword().where('u.email = :email', { email }).getOne();
  }

  /** Saved interface language per user id (null when unset), for text sent while they are away. */
  async languagesOf(ids: number[]): Promise<Map<number, string | null>> {
    if (!ids.length) return new Map();
    const rows = await this.userRepository.find({ where: { id: In(ids) }, select: { id: true, language: true } });
    return new Map(rows.map((u) => [u.id, u.language ?? null]));
  }

  /** Public fields (id, username, display name, avatar) of the given users, by id; unknown ids are left out. */
  async summaries(ids: number[]): Promise<Map<number, Pick<User, 'id' | 'username' | 'name' | 'avatarUrl'>>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await this.userRepository.find({
      where: { id: In(unique) },
      select: { id: true, username: true, name: true, avatarUrl: true },
    });
    return new Map(rows.map((u) => [u.id, { id: u.id, username: u.username, name: u.name, avatarUrl: u.avatarUrl }]));
  }

  /** Public fields of those of the users whose accounts are not locked, by username. */
  async activeSummaries(ids: number[]): Promise<Pick<User, 'id' | 'username' | 'name' | 'avatarUrl'>[]> {
    const out: User[] = [];
    for (const part of chunks([...new Set(ids)])) {
      out.push(
        ...(await this.userRepository.find({
          where: { id: In(part), isLocked: false },
          select: { id: true, username: true, name: true, avatarUrl: true },
        })),
      );
    }
    return out.sort((a, b) => a.username.localeCompare(b.username));
  }

  /** Public fields of users whose username or display name contains `q` (the caller is left out). */
  async search(q: string, exceptUserId: number): Promise<Pick<User, 'id' | 'username' | 'name' | 'avatarUrl'>[]> {
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    return this.userRepository
      .createQueryBuilder('u')
      .select(['u.id', 'u.username', 'u.name', 'u.avatarUrl'])
      .where('u.id != :me', { me: exceptUserId })
      .andWhere('u.isLocked = 0')
      .andWhere('(u.username LIKE :like OR u.name LIKE :like)', { like })
      .orderBy('u.username', 'ASC')
      .limit(10)
      .getMany();
  }

  async findAllAdmin(): Promise<Omit<User, 'password'>[]> {
    const users = await this.userRepository.find();
    return users.map(({ password: _p, ...safe }) => safe as Omit<User, 'password'>);
  }

  /** `leaves`: afterwards they are no working administrator, so another one must remain (two demoting each other). */
  private async changeAdmin(id: number, change: Partial<User>, leaves: boolean): Promise<void> {
    await inTransaction(this.userRepository.manager, async (m) => {
      if (leaves) {
        const admins = await sqlRunner(m)<{ id: number; works: number }>(
          `SELECT u.id, ${workingAdminSql('u')} AS works FROM users u WHERE u.role = 'admin' ORDER BY u.id FOR UPDATE`,
        );
        const isAdmin = admins.some((a) => a.id === id);
        if (isAdmin && !admins.some((a) => a.id !== id && Number(a.works) === 1))
          throw new ConflictException(ONLY_ADMIN_LEFT);
      }
      await m.getRepository(User).update(id, change);
    });
  }

  async setRole(id: number, role: UserRole): Promise<User | null> {
    await this.changeAdmin(id, { role }, role !== UserRole.ADMIN);
    return this.findById(id);
  }

  async setLocked(id: number, isLocked: boolean): Promise<User | null> {
    await this.changeAdmin(id, { isLocked }, isLocked);
    return this.findById(id);
  }

  /** Set or clear the avatar. Returns the one it replaced: with the row locked, each is returned to one caller only. */
  async replaceAvatar(id: number, avatarUrl: string | null): Promise<string | null> {
    return inTransaction(this.userRepository.manager, async (m) => {
      const q = sqlRunner(m);
      const [row] = await q<{ avatarUrl: string | null }>('SELECT avatarUrl FROM users WHERE id = ? FOR UPDATE', [id]);
      await q('UPDATE users SET avatarUrl = ? WHERE id = ?', [avatarUrl, id]);
      return row?.avatarUrl ?? null;
    });
  }

  /** Record that an activation invite was (re)sent to an admin-created account. */
  async markInvited(id: number): Promise<void> {
    await this.userRepository.update(id, { invitedAt: new Date() });
  }

  async countAdmins(): Promise<number> {
    return this.userRepository.count({ where: { role: UserRole.ADMIN } });
  }

  async findById(id: number): Promise<User | null> {
    return this.withPassword().where('u.id = :id', { id }).getOne();
  }

  /**
   * Throw 404 unless `id` is an existing, unlocked account. Used before assigning or sharing with a user,
   * so a client cannot send notifications to arbitrary ids. Locked and missing look the same on purpose.
   */
  async assertActive(id: number): Promise<void> {
    const user = await this.userRepository.findOne({ where: { id }, select: { id: true, isLocked: true } });
    if (!user || user.isLocked) throw new NotFoundException('User not found');
  }

  /**
   * The account that is to own projects: existing, not locked, and not an invitation nobody has accepted yet
   * nor waiting for its address to be confirmed (such an account can be deleted again, and its projects with it).
   */
  async activeOwner(id: number): Promise<User> {
    const user = await this.findById(id);
    if (!user || user.isLocked || (!user.isEmailConfirmed && (user.invitedAt || user.confirmBy)))
      throw new BadRequestException('The new project owner must be an active user');
    return user;
  }

  /**
   * Those of the users whose data may leave the app on its own (webhooks, notification channels): not a locked
   * account, nor one that must set up 2FA first. The same rule as for calendar feeds and public links.
   */
  async reachable(ids: Iterable<number>): Promise<Set<number>> {
    const unique = [...new Set(ids)];
    const out = new Set<number>();
    for (const part of chunks(unique)) {
      const rows = await sqlRunner(this.userRepository.manager)<{ id: number }>(
        `SELECT u.id FROM users u WHERE u.id IN (${marks(part.length)}) AND u.isLocked = 0 AND NOT ${mfaMissingSql('u')}`,
        part,
      );
      for (const r of rows) out.add(r.id);
    }
    return out;
  }

  async findByIdSafe(id: number): Promise<Omit<User, 'password'> | null> {
    const user = await this.userRepository.findOne({
      where: { id },
      select: { id: true, username: true, name: true, avatarUrl: true, createdAt: true },
    });
    return user;
  }

  async create(user: Partial<User>): Promise<User> {
    if (user.email) {
      const existingByEmail = await this.findByEmail(user.email);
      if (existingByEmail) {
        throw new ConflictException('Username or email is already in use');
      }
    }
    if (user.username) {
      const existingByUsername = await this.findByUsername(user.username);
      if (existingByUsername) {
        throw new ConflictException('Username or email is already in use');
      }
    }

    if (user.password) {
      user.password = await hashPassword(user.password);
    }
    const newUser = this.userRepository.create(user);
    try {
      return await this.userRepository.save(newUser);
    } catch (err: unknown) {
      // Handle race conditions where another request inserts the same unique field first.
      if (err instanceof QueryFailedError && err.driverError?.code === 'ER_DUP_ENTRY') {
        throw new ConflictException('Username or email is already in use');
      }
      throw err;
    }
  }

  async update(id: number, data: Partial<User>): Promise<User | null> {
    if (data.password) {
      data.password = await hashPassword(data.password);
    }
    await this.userRepository.update(id, data);
    return this.findById(id);
  }

  /**
   * Atomically count a failed login; after `maxAttempts` consecutive failures the
   * account is locked until `lockedUntil` and the counter restarts.
   */
  async recordFailedLogin(id: number, maxAttempts: number, lockedUntil: Date): Promise<void> {
    await this.userRepository.query(
      `UPDATE users SET
         lockedUntil = IF(failedLoginAttempts + 1 >= ?, ?, lockedUntil),
         failedLoginAttempts = IF(failedLoginAttempts + 1 >= ?, 0, failedLoginAttempts + 1)
       WHERE id = ?`,
      [maxAttempts, lockedUntil, maxAttempts, id],
    );
  }

  async resetLoginState(id: number): Promise<void> {
    await this.userRepository.update(id, { failedLoginAttempts: 0, lockedUntil: null });
  }

  /** Store a new hash of the same password (a cost upgrade); false when the password was changed meanwhile. */
  async replacePasswordHash(id: number, was: string, hash: string): Promise<boolean> {
    // Compared exactly: the column's collation would ignore case.
    const done = await this.userRepository
      .createQueryBuilder()
      .update()
      .set({ password: hash })
      .where('id = :id AND BINARY password = BINARY :was', { id, was })
      .execute();
    return !!done.affected;
  }

  async remove(id: number): Promise<void> {
    await this.userRepository.delete(id);
  }
}
