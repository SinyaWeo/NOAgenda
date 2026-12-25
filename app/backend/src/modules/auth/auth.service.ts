import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, LessThan, Repository } from 'typeorm';
import { AccountService } from '../account/account.service';
import { UserService } from '../user/user.service';
import type { User } from '../user/user.entity';
import { PasswordResetToken } from './password-reset-token.entity';
import { SessionService, SessionMeta } from '../session/session.service';
import { ReauthLimitService } from '../session/reauth-limit.service';
import { EmailVerificationService } from '../email-verification/email-verification.service';
import { MailService } from '../mail/mail.service';
import { Translator } from '../../i18n/translator.service';
import { mailGreeting } from '../../i18n/mail-greeting';
import { hashPassword, needsRehash, verifyPassword } from '../../common/password';
import { secretBox } from '../../common/secret-box';
import { STEP_UP_PROOF } from '../../common/step-up';
import { randomToken, sha256 } from '../../common/tokens';
import { LOCKOUT_MINUTES, LoginThrottle, MAX_FAILED_LOGINS } from '../../common/login-throttle';
import { OidcService } from '../oidc/oidc.service';
import { AccessStopService } from './access-stop.service';
import { MfaService } from '../mfa/mfa.service';

/** Wrong passwords for one account from ALL addresses together before the account is locked (distributed guessing). */
export const ACCOUNT_LOCK_THRESHOLD = Number(process.env.ACCOUNT_LOCK_THRESHOLD || 20);
const RESET_TTL_MS = 60 * 60 * 1000;
/** At most one reset email per account in this time, whoever asks. */
export const RESET_COOLDOWN_MS = 5 * 60 * 1000;
/** How long the activation link of an admin-created account stays valid. */
export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
/** How long a step-up (password re-entered) allows admin changes from that session. */
export const STEP_UP_MINUTES = Number(process.env.ADMIN_STEP_UP_MINUTES || 15);

/** How the failed-attempt counter names an existing account. */
const accountKey = (userId: number) => `id:${userId}`;

/** How long the password step of a sign-in stays good while the user looks up their 2FA code. */
const MFA_CHALLENGE_TTL = '5m';
/** The `purpose` claim of the short-lived token that links the password step to the code step. */
const MFA_PURPOSE = 'mfa-login';
/** Keep a used challenge's id at least as long as the challenge itself could still verify. */
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** An account an admin created that nobody has activated yet. */
const invitePending = (user: User): boolean => !!user.invitedAt && !user.isEmailConfirmed;

/** Tells one password of an account from the next in the 2FA challenge, without giving its hash away. */
const passwordMark = (user: User): string => secretBox().mac(user.password, `mfa-login:${user.id}`);

/** Same text for unknown user, wrong password and locked account, so none can be told apart. */
const INVALID_CREDENTIALS = 'Invalid credentials, or the account is temporarily locked';

export interface AuthResult {
  access_token: string;
  expires_in: number;
  /** Set (and to be placed in the httpOnly cookie) unless the request lost a benign refresh race. */
  refreshToken: string | null;
}

/** The password was right, and the account has 2FA on: the code is asked for next (`loginWithCode`). */
export interface MfaChallenge {
  mfaRequired: true;
  /** Short-lived proof of the password step; sent back with the code. */
  mfaToken: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly throttle = new LoginThrottle(MAX_FAILED_LOGINS, LOCKOUT_MINUTES * 60 * 1000);
  /** Ids (`jti`) of 2FA challenges that already opened a session, with when they may be forgotten. */
  private readonly usedChallenges = new Map<string, number>();

  constructor(
    private readonly userService: UserService,
    private readonly jwtService: JwtService,
    @InjectRepository(PasswordResetToken)
    private readonly resetTokenRepository: Repository<PasswordResetToken>,
    private readonly sessions: SessionService,
    private readonly emailVerification: EmailVerificationService,
    private readonly mail: MailService,
    private readonly translator: Translator,
    private readonly mfa: MfaService,
    private readonly reauth: ReauthLimitService,
    private readonly oidc: OidcService,
    private readonly accessStop: AccessStopService,
    private readonly accounts: AccountService,
  ) {}

  private signAccessToken(user: { id: number; username: string; role: string }, sessionId: number) {
    const payload = { sub: user.id, username: user.username, role: user.role, sid: sessionId };
    const access_token = this.jwtService.sign(payload);
    const { exp, iat } = this.jwtService.decode(access_token) as { exp: number; iat: number };
    return { access_token, expires_in: exp - iat };
  }

  /** `login` is a username or an email address. */
  async login(login: string, password: string, meta: SessionMeta = {}): Promise<AuthResult | MfaChallenge> {
    const user = await this.checkPassword(login, password, meta);

    // Only reachable with the correct password, so this does not disclose accounts.
    this.assertMaySignIn(user);

    if (needsRehash(user.password)) {
      const hash = await hashPassword(password);
      if (await this.userService.replacePasswordHash(user.id, user.password, hash)) user.password = hash;
    }
    // With 2FA on, the failures are forgotten only after the right code (`loginWithCode`): otherwise whoever has the
    // password could enter it again before each lockout and try codes for ever.
    if (!user.totpEnabledAt) await this.forgetFailures(user, meta.ip);

    return this.openSessionOrChallenge(user, meta);
  }

  /**
   * Somebody whose address is not confirmed yet corrects it (or asks for the link again): with the password, checked
   * and counted like a sign-in. Returns whether a link was sent (`EmailVerificationService.correct`).
   */
  async correctEmail(login: string, password: string, email: string, meta: SessionMeta = {}): Promise<boolean> {
    const user = await this.checkPassword(login, password, meta);
    if (user.isLocked) throw new ForbiddenException('Account is locked');
    return this.emailVerification.correct(user, email);
  }

  /** The account with this password, or 401. Wrong ones count towards the lockouts. */
  private async checkPassword(login: string, password: string, meta: SessionMeta): Promise<User> {
    const user = await this.userService.findByLogin(login);

    // Always do one bcrypt comparison, user or no user, so timing does not reveal which usernames exist.
    const passwordOk = await verifyPassword(password, user?.password);

    // Counted per account, not per spelling: the database finds "ann" under "Ann" and "ánn" too.
    const who = user ? accountKey(user.id) : login;
    // 1) This address has already failed too often for this account: refuse, even a correct password.
    const addressLocked = this.throttle.isLocked(who, meta.ip);
    // 2) Many addresses together have been guessing at this account: it is locked, EXCEPT for an
    //    address the owner is already signed in from. So a botnet cannot lock the real owner out.
    const accountLocked = !!user && this.isAccountLocked(user);
    const blocked = addressLocked || (accountLocked && !(await this.sessions.hasActiveSessionFromIp(user.id, meta.ip)));

    if (!user || blocked || !passwordOk) {
      if (!blocked) {
        this.throttle.recordFailure(who, meta.ip);
        if (user && !accountLocked) {
          await this.userService.recordFailedLogin(
            user.id,
            ACCOUNT_LOCK_THRESHOLD,
            new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000),
          );
        }
      }
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    return user;
  }

  private isAccountLocked(user: User): boolean {
    return !!user.lockedUntil && user.lockedUntil.getTime() > Date.now();
  }

  /** Signed in: the failed attempts from this address and on this account no longer count. */
  private async forgetFailures(user: User, ip?: string): Promise<void> {
    this.throttle.clear(accountKey(user.id), ip);
    if (user.failedLoginAttempts || user.lockedUntil) await this.userService.resetLoginState(user.id);
  }

  /**
   * Sign in a user who has proven who they are some other way (single sign-on): the same account checks
   * as after a correct password, and with 2FA on the code is still asked for (`loginWithCode`).
   */
  async completeSignIn(user: User, meta: SessionMeta = {}): Promise<AuthResult | MfaChallenge> {
    this.assertMaySignIn(user);
    return this.openSessionOrChallenge(user, meta);
  }

  private assertMaySignIn(user: User): void {
    if (user.isLocked) throw new ForbiddenException('Account is locked');
    if (this.emailVerification.required && !user.isEmailConfirmed) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Please verify your email address first',
        email: user.email, // theirs: a mistake in it is why no link arrived
        correctable: !!user.confirmBy, // see EmailVerificationService.correct
      });
    }
  }

  private async openSessionOrChallenge(user: User, meta: SessionMeta): Promise<AuthResult | MfaChallenge> {
    // In use from now on (confirming was switched off): never delete it for not having been confirmed.
    if (user.confirmBy) await this.userService.update(user.id, { confirmBy: null });
    if (user.totpEnabledAt) {
      // No session yet: only a short-lived token that says "the first step (password or SSO) was right".
      const mfaToken = this.jwtService.sign(
        { sub: user.id, purpose: MFA_PURPOSE, jti: randomToken(16), pw: passwordMark(user) },
        { expiresIn: MFA_CHALLENGE_TTL },
      );
      return { mfaRequired: true, mfaToken };
    }

    const checked = { password: user.password, totpSecret: null };
    const { session, refreshToken } = await this.sessions.create(user.id, checked, meta);
    return { ...this.signAccessToken(user, session.id), refreshToken };
  }

  /**
   * Second step of signing in to an account with 2FA: the token from the password step plus a code from
   * the authenticator app or a recovery code. Wrong codes count toward the same per-address and per-account
   * lockouts as wrong passwords. A challenge opens one session only: once used, the password is needed again.
   */
  async loginWithCode(mfaToken: string, code: string, meta: SessionMeta = {}): Promise<AuthResult> {
    const expired = () => new UnauthorizedException('The sign-in has expired, please enter your password again');
    let userId: number;
    let jti: string;
    let pw: unknown;
    try {
      const payload = this.jwtService.verify<{ sub?: unknown; purpose?: unknown; jti?: unknown; pw?: unknown }>(
        mfaToken,
      );
      if (payload.purpose !== MFA_PURPOSE || typeof payload.sub !== 'number' || typeof payload.jti !== 'string')
        throw new Error('wrong token');
      userId = payload.sub;
      jti = payload.jti;
      pw = payload.pw;
    } catch {
      throw expired();
    }
    this.forgetOldChallenges();
    if (this.usedChallenges.has(jti)) throw expired();
    const user = await this.userService.findById(userId);
    if (!user || user.isLocked) throw new UnauthorizedException(INVALID_CREDENTIALS);
    // The first step does not count any more once the password was changed or reset.
    if (pw !== passwordMark(user)) throw expired();
    if (this.throttle.isLocked(accountKey(user.id), meta.ip)) throw new UnauthorizedException(INVALID_CREDENTIALS);
    // As at the password step: an address the owner is signed in from is not shut out by others' guessing.
    const accountLocked = this.isAccountLocked(user);
    if (accountLocked && !(await this.sessions.hasActiveSessionFromIp(user.id, meta.ip))) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    // Read before the code is checked: a code of the app used until now opens nothing once 2FA has moved to another.
    const totpSecret = await this.mfa.activeSecret(user.id);
    if (!(await this.mfa.verify(user.id, code))) {
      this.throttle.recordFailure(accountKey(user.id), meta.ip);
      if (!accountLocked) {
        await this.userService.recordFailedLogin(
          user.id,
          ACCOUNT_LOCK_THRESHOLD,
          new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000),
        );
      }
      throw new UnauthorizedException('Invalid code');
    }
    // Checked again after the awaits above: two requests with the same challenge must not both pass.
    if (this.usedChallenges.has(jti)) throw expired();
    this.usedChallenges.set(jti, Date.now() + MFA_CHALLENGE_TTL_MS);
    await this.forgetFailures(user, meta.ip);
    const checked = { password: user.password, totpSecret };
    const { session, refreshToken } = await this.sessions.create(user.id, checked, meta);
    return { ...this.signAccessToken(user, session.id), refreshToken };
  }

  private forgetOldChallenges(): void {
    const now = Date.now();
    for (const [jti, until] of this.usedChallenges) if (until <= now) this.usedChallenges.delete(jti);
  }

  /**
   * Step-up login: the signed-in user re-enters their password, or, with 2FA on, gives a code from the
   * authenticator app instead, and their current session may then make admin changes for STEP_UP_MINUTES.
   * Wrong answers count toward the same per-address lockout as sign-in, and per session whatever the address
   * (`ReauthLimitService`), so this cannot be used to guess faster.
   */
  async stepUp(
    who: { userId: number; username: string; sessionId?: number },
    proof: { password?: string; code?: string },
    ip?: string,
  ): Promise<{ elevatedUntil: Date }> {
    if (!who.sessionId) throw new ForbiddenException('Step-up needs a signed-in session');
    if (this.throttle.isLocked(accountKey(who.userId), ip)) {
      throw new HttpException('Too many failed attempts, try again later', HttpStatus.TOO_MANY_REQUESTS);
    }
    const user = await this.userService.findById(who.userId);
    if (!user) throw new BadRequestException('Incorrect password');
    const { password, code } = proof;
    // The page may not know that 2FA was switched on or off elsewhere: say what is wanted, it is no wrong answer.
    const wanted = user.totpEnabledAt ? 'code' : 'password';
    if (!proof[wanted]) throw new BadRequestException({ ...STEP_UP_PROOF[wanted], proof: wanted });
    // A wrong answer also counts for this address, like one at sign-in.
    const counted = (ok: boolean) => {
      if (!ok) this.throttle.recordFailure(accountKey(who.userId), ip);
      return ok;
    };
    if (user.totpEnabledAt) {
      // The code is the stronger proof: with 2FA on, a password alone does not elevate.
      const check = async () =>
        counted(!!code && (await this.mfa.verify(user.id, code, { allowRecovery: false })) !== null);
      await this.reauth.confirm(who, 'code', check, 'Invalid code');
    } else {
      const check = async () => counted(!!password && (await verifyPassword(password, user.password)));
      await this.reauth.confirm(who, 'password', check, 'Incorrect password');
    }
    this.throttle.clear(accountKey(who.userId), ip);
    const elevatedUntil = new Date(Date.now() + STEP_UP_MINUTES * 60 * 1000);
    await this.sessions.elevate(who.sessionId, who.userId, elevatedUntil);
    return { elevatedUntil };
  }

  /** Trade a valid refresh token for a new access token (and a rotated refresh token). */
  async refresh(presented: string, meta: SessionMeta = {}): Promise<AuthResult> {
    const { session, refreshToken } = await this.sessions.rotate(presented, meta);
    const user = await this.userService.findById(session.userId);
    if (!user || user.isLocked) {
      await this.sessions.revokeById(session.id);
      throw new UnauthorizedException('Invalid refresh token');
    }
    return { ...this.signAccessToken(user, session.id), refreshToken };
  }

  async logout(sessionId?: number, refreshToken?: string): Promise<void> {
    if (refreshToken) await this.sessions.revokeByRefreshToken(refreshToken);
    if (sessionId) await this.sessions.revokeById(sessionId);
  }

  /**
   * Email a reset link. Anyone can ask for any address, so a request changes nothing for the owner beyond one email per
   * `RESET_COOLDOWN_MS`: links mailed earlier keep working until they expire or one of them is used.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.userService.findByEmail(email);
    // Always succeeds from the caller's point of view (no email enumeration), and takes about as
    // long for an unknown address: do the same kind of database + hashing work before returning.
    if (!user) {
      sha256(randomToken(32));
      await this.resetTokenRepository.delete({ user: { id: 0 } }).catch(() => undefined);
      return;
    }
    const now = Date.now();
    // Told by the expiry, which only a reset link has within this hour's last minutes (an invitation lasts days).
    const recent = await this.resetTokenRepository.existsBy({
      user: { id: user.id },
      expiresAt: Between(new Date(now + RESET_TTL_MS - RESET_COOLDOWN_MS), new Date(now + RESET_TTL_MS)),
    });
    if (recent) return;
    await this.resetTokenRepository.delete({ user: { id: user.id }, expiresAt: LessThan(new Date(now)) });

    const token = randomToken(32);
    await this.resetTokenRepository.save(
      this.resetTokenRepository.create({
        token: sha256(token), // only the hash is stored; the raw token travels by email
        user,
        expiresAt: new Date(now + RESET_TTL_MS),
      }),
    );
    // Not awaited: the response time must not reveal whether the account exists.
    void this.sendResetMail(user, token).catch((e: Error) => this.logger.warn(`Reset email failed: ${e.message}`));
  }

  private async sendResetMail(
    user: Pick<User, 'email' | 'username' | 'language' | 'isEmailConfirmed'>,
    token: string,
  ): Promise<void> {
    const app = await this.mail.appName().catch(() => 'NOAgenda');
    const args = {
      app,
      greeting: mailGreeting(this.translator, user),
      link: this.mail.link('/user/password-reset', { token }),
    };
    const delivered = await this.mail.send({
      to: user.email,
      subject: this.translator.t(user.language, 'email.reset.subject', args),
      text: this.translator.t(user.language, 'email.reset.body', args),
    });
    // Nobody got this link: do not make the owner wait before asking again.
    if (!delivered && this.mail.enabled) await this.resetTokenRepository.delete({ token: sha256(token) });
  }

  /**
   * Email the activation link of an account an admin created: the user opens it to choose a password,
   * which also confirms the address (resetPassword). Older links stop working. Returns the link as well,
   * so an admin can pass it on by hand when mail cannot be delivered.
   */
  async sendInvite(user: {
    id: number;
    email: string;
    username: string;
    language?: string | null;
  }): Promise<{ delivered: boolean; link: string }> {
    await this.resetTokenRepository.delete({ user: { id: user.id } });
    const token = randomToken(32);
    await this.resetTokenRepository.save(
      this.resetTokenRepository.create({
        token: sha256(token),
        user: { id: user.id },
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      }),
    );
    await this.userService.markInvited(user.id);
    const link = this.mail.link('/user/password-reset', { token, invite: '1' });
    const app = await this.mail.appName().catch(() => 'NOAgenda');
    const args = { app, greeting: mailGreeting(this.translator, { ...user, isEmailConfirmed: true }), link }; // an admin typed both
    const delivered = await this.mail.send(
      {
        to: user.email,
        subject: this.translator.t(user.language, 'email.invite.subject', args),
        text: this.translator.t(user.language, 'email.invite.body', args),
      },
      { retry: false }, // the admin waits for the answer, and gets the link
    );
    return { delivered, link };
  }

  /** The live reset link or invitation behind a token, or 400. */
  private async findResetToken(token: string): Promise<PasswordResetToken> {
    const record = await this.resetTokenRepository.findOne({
      where: { token: sha256(token) },
      relations: { user: true },
    });
    if (!record || record.expiresAt.getTime() < Date.now()) {
      if (record) await this.resetTokenRepository.delete(record.id);
      throw new BadRequestException('Invalid or expired reset token');
    }
    return record;
  }

  /** For whom a reset link is, before a password is typed. `invite`: it activates an account an admin created. */
  async checkResetToken(token: string): Promise<{ username: string; invite: boolean }> {
    const { user } = await this.findResetToken(token);
    return { username: user.username, invite: invitePending(user) };
  }

  async resetPassword(
    token: string,
    newPassword: string,
    { timezone, acceptTerms }: { timezone?: string; acceptTerms?: boolean } = {},
  ): Promise<void> {
    const record = await this.findResetToken(token);
    const invite = invitePending(record.user);
    if (invite && process.env.REQUIRE_TERMS_ACCEPTANCE === 'true' && !acceptTerms)
      throw new BadRequestException('You must accept the Terms of Service and Privacy Policy to register');
    // Claim the token first. The delete is atomic, so of two concurrent requests with the same
    // token only one gets affected=1 (single use), and a crash after this point cannot leave a
    // still-valid token behind.
    const claimed = await this.resetTokenRepository.delete(record.id);
    if (!claimed?.affected) throw new BadRequestException('Invalid or expired reset token');
    await this.userService.update(record.user.id, {
      password: newPassword,
      isEmailConfirmed: true,
      confirmBy: null,
      // The first thing an invited person does here: what the sign-up form asks everybody else.
      ...(invite && timezone ? { timezone } : {}),
      ...(invite && acceptTerms ? { termsAcceptedAt: new Date() } : {}),
    });
    await this.userService.resetLoginState(record.user.id);
    this.throttle.clearUser(accountKey(record.user.id));
    await this.resetTokenRepository.delete({ user: { id: record.user.id } }); // any other outstanding tokens
    // Before the sessions end, so that a linked account cannot open a new one in between.
    await this.oidc.unlinkAll({ ...record.user, isEmailConfirmed: true });
    await this.sessions.revokeAllForUser(record.user.id); // sign out everywhere
    // After the sessions, so that none of them can ask for another address, or set up or switch on anything any more.
    await this.emailVerification.dropMailedLinks(record.user);
    await this.accounts.cancelDeletionAfterReset(record.user);
    await this.accessStop.stopAll(record.user);
  }
}
