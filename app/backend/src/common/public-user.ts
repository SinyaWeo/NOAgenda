import type { User } from '../modules/user/user.entity';

/** What anyone may see of another user: never the email, role, lock state or other account details. */
export type UserSummary = Pick<User, 'id' | 'username' | 'name' | 'avatarUrl'>;

export const publicUser = (user: User): UserSummary => ({
  id: user.id,
  username: user.username,
  name: user.name,
  avatarUrl: user.avatarUrl,
});
