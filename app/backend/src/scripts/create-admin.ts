/**
 * Create an administrator from the command line and print the link where they choose their password. For the first
 * account of an installation whose sign-ups are closed or that cannot send email; the link needs neither.
 *
 *   node dist/scripts/create-admin.js <username> <email>
 *   docker compose exec backend node dist/scripts/create-admin.js alice alice@example.com
 */
import { isEmail } from 'class-validator';
import dataSource from '../data-source';
import { hashPassword } from '../common/password';
import { randomToken } from '../common/tokens';
import { USERNAME } from '../common/username';
import { INVITE_HOURS, passwordLink } from './password-link';

async function main() {
  const [username, email] = process.argv.slice(2).map((a) => a.trim());
  if (!username || !email) {
    console.error('Usage: create-admin <username> <email>');
    process.exit(2);
  }
  if (!USERNAME.test(username) || !isEmail(email)) {
    console.error('The username must not contain @, and the second value must be an email address.');
    process.exit(2);
  }
  await dataSource.initialize();
  try {
    const [single]: unknown[] = await dataSource.query(
      "SELECT 1 FROM app_settings WHERE `key` = 'singleUserMode' AND value = 'true'",
    );
    if (single) throw new Error('This installation is in single-user mode: it has one account only.');
    const [taken]: unknown[] = await dataSource.query('SELECT 1 FROM users WHERE username = ? OR email = ?', [
      username,
      email,
    ]);
    if (taken) throw new Error('That username or email address is already in use. To promote it: promote-admin.');
    const made: { insertId: number } = await dataSource.query(
      "INSERT INTO users (username, email, password, role, invitedAt) VALUES (?, ?, ?, 'admin', ?)",
      [username, email, await hashPassword(randomToken(32)), new Date()],
    );
    const link = await passwordLink(dataSource, Number(made.insertId), { invite: true });
    console.log(
      `"${username}" is an administrator. Choose the password here within ${INVITE_HOURS} hours:\n\n${link}\n`,
    );
  } finally {
    await dataSource.destroy();
  }
}

main().catch((e: Error) => {
  console.error(e.message ?? e);
  process.exit(1);
});
