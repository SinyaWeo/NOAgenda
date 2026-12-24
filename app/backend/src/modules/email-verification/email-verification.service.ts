import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../user/user.entity';
import { EmailVerificationToken } from '../auth/email-verification-token.entity';
import { PasswordResetToken } from '../auth/password-reset-token.entity';
import { MailService } from '../mail/mail.service';
import { randomToken, sha256 } from '../../common/tokens';
import { Translator } from '../../i18n/translator.service';
import { mailGreeting } from '../../i18n/mail-greeting';

export const EMAIL_CHANGE_NEEDS_MAIL = 'The address cannot be changed while this server cannot send email';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    @InjectRepository(EmailVerificationToken)
    private readonly tokens: Repository<EmailVerificationToken>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(PasswordResetToken)
    private readonly resetTokens: Repository<PasswordResetToken>,
    private readonly mail: MailService,
    private readonly translator: Translator,
  ) {}

  /**
   * Whether login requires a verified address. Defaults to on when email can be
   * delivered and off otherwise (so a server without SMTP is not locked out).
   * Override with REQUIRE_EMAIL_VERIFICATION=true|false.
   */
  get required(): boolean {
    const v = process.env.REQUIRE_EMAIL_VERIFICATION;
    return v ? v === 'true' : this.mail.enabled; // empty/unset => follow whether mail can be delivered
  }

  /**
   * Issue a fresh token for `user.email` and email it. Safe to call repeatedly; delivery is not waited for (the
   * mail server may need several tries). `kind: 'change'` words it as confirming a new address (see requestChange).
   */
  async send(
    user: Pick<User, 'id' | 'email' | 'username'> & { language?: string | null },
    kind: 'verify' | 'change' = 'verify',
  ): Promise<void> {
    await this.tokens.delete({ user: { id: user.id } });
    const token = randomToken(32);
    await this.tokens.save(
      this.tokens.create({
        tokenHash: sha256(token),
        user: { id: user.id } as User,
        email: user.email,
        expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
      }),
    );
    const app = await this.mail.appName();
    // In the recipient's own language: this goes out while they are not looking at the app.
    const args = {
      app,
      // Never the name: nobody has confirmed yet that this address is theirs.
      greeting: mailGreeting(this.translator, { ...user, isEmailConfirmed: false }),
      link: this.mail.link('/user/verify-email', { token }),
    };
    void this.mail.send({
      to: user.email,
      subject: this.translator.t(user.language, `email.${kind}.subject`, args),
      text: this.translator.t(user.language, `email.${kind}.body`, args),
    });
  }

  /**
   * Start changing a user's address. The account keeps its current email until the link sent to the
   * new one is opened (verify() then switches it). Without working mail there is no way to confirm,
   * so the address is changed at once but counts as unconfirmed: single sign-on links accounts by confirmed
   * address, and must not hand the real owner of this one someone else's account. Where sign-in needs a
   * confirmed address that would lock the user out, so there the change is refused. The current address is told at once,
   * while its owner can still stop the change. Returns whether the change is now pending.
   */
  async requestChange(
    user: Pick<User, 'id' | 'email' | 'username'> & { language?: string | null; isEmailConfirmed?: boolean },
    newEmail: string,
  ): Promise<boolean> {
    if (!this.mail.enabled) {
      if (this.required) throw new BadRequestException(EMAIL_CHANGE_NEEDS_MAIL);
      await this.tokens.delete({ user: { id: user.id } });
      await this.users.update(user.id, { email: newEmail, isEmailConfirmed: false, invitedAt: null });
      await this.resetTokens.delete({ user: { id: user.id } });
      return false;
    }
    this.tell(user, 'changeRequested', { newEmail });
    await this.send({ ...user, email: newEmail }, 'change');
    return true;
  }

  /** The address a change is waiting to be confirmed for, if any (a live token for another address). */
  async pendingEmail(user: Pick<User, 'id' | 'email'>): Promise<string | null> {
    const live = await this.tokens.find({ where: { user: { id: user.id } } });
    const now = Date.now();
    return live.find((t) => t.email !== user.email && t.expiresAt.getTime() > now)?.email ?? null;
  }

  /** Drop a pending address change (links already sent stop working). */
  async cancelChange(user: Pick<User, 'id' | 'email'>): Promise<void> {
    const live = await this.tokens.find({ where: { user: { id: user.id } } });
    const stale = live.filter((t) => t.email !== user.email).map((t) => t.id);
    if (stale.length) await this.tokens.delete(stale);
  }

  /**
   * The password was changed or reset: links mailed before must not undo that. Drops a pending address change (whoever
   * knew the old password may have asked for it) and every reset link.
   */
  async dropMailedLinks(user: Pick<User, 'id' | 'email'>): Promise<void> {
    await this.cancelChange(user);
    await this.resetTokens.delete({ user: { id: user.id } });
  }

  /** The user changed their password in the settings: drop older links and tell the owner. */
  async passwordChanged(user: User): Promise<void> {
    await this.dropMailedLinks(user);
    this.tell(user, 'passwordChanged');
  }

  async verify(token: string): Promise<void> {
    const record = await this.tokens.findOne({ where: { tokenHash: sha256(token) }, relations: { user: true } });
    if (!record || record.expiresAt.getTime() < Date.now()) {
      if (record) await this.tokens.delete(record.id);
      throw new BadRequestException('Invalid or expired verification link');
    }
    // Issuing a token deletes the user's older ones, so a live token is always for the latest request.
    const user = record.user;
    const oldEmail = user.email;
    if (record.email !== oldEmail) {
      // A confirmed address change: someone may have taken the address since it was requested.
      const taken = await this.users.findOne({ where: { email: record.email } });
      if (taken && taken.id !== user.id) {
        await this.tokens.delete(record.id);
        throw new ConflictException('Email is already in use');
      }
    }
    // Claim the token first: a password reset may be cancelling this very change right now.
    const claimed = await this.tokens.delete(record.id);
    if (!claimed.affected) throw new BadRequestException('Invalid or expired verification link');
    await this.users.update(user.id, { email: record.email, isEmailConfirmed: true });
    await this.tokens.delete({ user: { id: user.id } });
    if (record.email === oldEmail) return;
    // Reset links went to the previous address, which has no say over the account any more.
    await this.resetTokens.delete({ user: { id: user.id } });
    this.tell(user, 'changed', { newEmail: record.email });
  }

  /** Security notice to the address the account has (had) now, in case it was not its owner's doing. Not awaited. */
  private tell(
    user: Pick<User, 'id' | 'email' | 'username'> & { language?: string | null; isEmailConfirmed?: boolean },
    what: 'changeRequested' | 'changed' | 'passwordChanged',
    extra: Record<string, string> = {},
  ): void {
    void (async () => {
      const args = { app: await this.mail.appName(), greeting: mailGreeting(this.translator, user), ...extra };
      await this.mail.send({
        to: user.email,
        subject: this.translator.t(user.language, `email.${what}.subject`, args),
        text: this.translator.t(user.language, `email.${what}.body`, args),
      });
    })().catch((e: Error) => this.logger.warn(`Notice to user ${user.id} failed: ${e.message}`));
  }

  /** Resend for an unverified account. Callers always answer 204, whatever happens here. */
  async resend(email: string): Promise<void> {
    const user = await this.users.findOne({ where: { email } });
    if (!user || user.isEmailConfirmed) return;
    await this.send(user);
  }
}
