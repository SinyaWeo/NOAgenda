/**
 * Send a test message with the mail settings of this server, and say what the mail server answered.
 *
 *   node dist/scripts/test-mail.js <address>
 *   docker compose exec backend node dist/scripts/test-mail.js you@example.com
 */
import 'dotenv/config';
import { mailFrom, smtpTransport } from '../modules/mail/smtp';

async function main() {
  const to = process.argv[2];
  if (!to) {
    console.error('Usage: test-mail <address>');
    process.exit(2);
  }
  const transport = smtpTransport();
  if (!transport) throw new Error('SMTP_HOST is not set: this server sends no email.');
  try {
    await transport.sendMail({
      from: mailFrom(),
      to,
      subject: 'NOAgenda test message',
      text: 'The mail settings of your NOAgenda server work.',
    });
  } finally {
    transport.close();
  }
  console.log(`The mail server accepted the message for ${to}. Check that it arrives, and not as spam.`);
}

main().catch((e: Error) => {
  console.error(`Not sent: ${e.message ?? e}`);
  process.exit(1);
});
