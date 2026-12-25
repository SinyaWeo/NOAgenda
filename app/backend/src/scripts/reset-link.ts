/**
 * Print a password reset link, for passing on by hand when the server cannot send email.
 *
 *   node dist/scripts/reset-link.js <username>
 *   docker compose exec backend node dist/scripts/reset-link.js alice
 */
import dataSource from '../data-source';
import { passwordLink } from './password-link';

async function main() {
  const username = process.argv[2];
  if (!username) {
    console.error('Usage: reset-link <username>');
    process.exit(2);
  }
  await dataSource.initialize();
  try {
    const [user]: { id: number; username: string }[] = await dataSource.query(
      'SELECT id, username FROM users WHERE username = ?',
      [username],
    );
    if (!user) throw new Error(`No user named "${username}".`);
    const link = await passwordLink(dataSource, user.id);
    console.log(`"${user.username}" can choose a new password here within 1 hour:\n\n${link}\n`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((e: Error) => {
  console.error(e.message ?? e);
  process.exit(1);
});
