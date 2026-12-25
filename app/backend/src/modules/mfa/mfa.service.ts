import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { User } from '../user/user.entity';
import { SessionService } from '../session/session.service';
import { ReauthLimitService, type ReauthWho } from '../session/reauth-limit.service';
import { MailService } from '../mail/mail.service';
import { Translator } from '../../i18n/translator.service';
import { mailGreeting } from '../../i18n/mail-greeting';
import { verifyPassword } from '../../common/password';
import { isEncrypted, secretBox } from '../../common/secret-box';
import { generateTotpSecret, matchTotp, totpUri } from '../../common/totp';
import { isDemoMode } from '../../common/demo-users';
import { mfaRequiredSql } from './mfa-policy';

export const RECOVERY_CODE_COUNT = 10;
/** Letters and digits that cannot be mistaken for each other when copied by hand. */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export interface MfaStatus {
  enabled: boolean;
  enabledAt: Date | null;
  /** Unused recovery codes left. */
  recoveryCodesLeft: number;
  /** An admin setting or one of the user's teams requires 2FA: it cannot be switched off. */
  required: boolean;
}

/** Which second factor a code turned out to be. */
export type MfaCodeKind = 'totp' | 'recovery';

type MfaUser = Pick<
  User,
  | 'id'
  | 'username'
  | 'email'
  | 'isEmailConfirmed'
  | 'language'
  | 'password'
  | 'totpSecret'
  | 'totpEnabledAt'
  | 'totpLastStep'
> & { totpRecoveryCodes?: string | null };

/** Domain separation for the keyed hash of recovery codes. */
const RECOVERY_MAC_CONTEXT = 'users.totpRecoveryCodes';

/**
 * Moving to another authenticator app. The new secret waits sealed in the browser, not in the account: until a code
 * from the new app confirms it, the old app keeps working, and an abandoned change leaves nothing behind.
 */
const REPLACE_CONTEXT = 'mfa.replace';
export const REPLACE_EXPIRED = 'The change of the authenticator app has expired, please start again';
export const CODES_CHANGED = 'The recovery codes were changed in another window, please try again';
const REPLACE_TTL_MS = 15 * 60 * 1000;

interface PendingReplacement {
  userId: number;
  sessionId: number | null;
  secret: string;
  /** Marks the secret it replaces: once that one is gone (changed or switched off), this change is void. */
  replaces: string;
  expiresAt: number;
}

const markOf = (secret: string) => secretBox().mac(secret, REPLACE_CONTEXT);

function openReplacement(token: string): PendingReplacement | null {
  // decrypt() passes plain text through (legacy column values): a forged, unencrypted change must not.
  if (!isEncrypted(token)) return null;
  try {
    const change = JSON.parse(secretBox().decrypt(token, REPLACE_CONTEXT)) as PendingReplacement;
    return change.expiresAt > Date.now() ? change : null;
  } catch {
    return null;
  }
}

/** Lower case, no spaces or dashes: how recovery codes are compared. */
function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[\s-]/g, '');
}

/**
 * What is stored for a recovery code: a keyed hash (HMAC with a key derived from SECRETS_KEY, see
 * SecretBox.mac). A plain hash would let someone with a copy of the database guess these short codes
 * offline; without the key they cannot.
 */
function hashRecoveryCode(code: string): string {
  return secretBox().mac(normalizeRecoveryCode(code), RECOVERY_MAC_CONTEXT);
}

function recoveryCodeMatches(stored: string, code: string): boolean {
  return secretBox().macMatches(stored, normalizeRecoveryCode(code), RECOVERY_MAC_CONTEXT);
}

function newRecoveryCodes(): string[] {
  const part = () => Array.from({ length: 5 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('');
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => `${part()}-${part()}`);
}

function parseHashes(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Two-factor authentication with an authenticator app (TOTP, common/totp.ts) plus single-use recovery
 * codes. The secret is encrypted at rest; recovery codes are stored only as keyed hashes
 * (HMAC with a key from SECRETS_KEY) and shown once.
 * Switching 2FA on or off signs the account out everywhere else and tells the owner by email.
 */
@Injectable()
export class MfaService {
  private readonly logger = new Logger(MfaService.name);

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly translator: Translator,
    private readonly reauth: ReauthLimitService,
  ) {}

  private async load(userId: number): Promise<MfaUser | null> {
    return this.users
      .createQueryBuilder('u')
      .addSelect(['u.password', 'u.totpSecret', 'u.totpLastStep', 'u.totpRecoveryCodes'])
      .where('u.id = :id', { id: userId })
      .getOne();
  }

  private async loadOrFail(userId: number): Promise<MfaUser> {
    const user = await this.load(userId);
    if (!user) throw new BadRequestException('Unknown user');
    return user;
  }

  /** 400 for a wrong password, 429 after too many from this session. */
  private assertPassword(user: MfaUser, password: string, sessionId?: number): Promise<void> {
    const check = () => verifyPassword(password, user.password);
    return this.reauth.confirm({ userId: user.id, sessionId }, 'password', check, 'Incorrect password');
  }

  /** 400 for a wrong 2FA code, 429 after too many from this session. */
  private assertCode(who: ReauthWho, code: string, opts: { allowRecovery?: boolean } = {}): Promise<void> {
    const check = async () => (await this.verify(who.userId, code, opts)) !== null;
    return this.reauth.confirm(who, 'code', check, 'Invalid code');
  }

  /** Whether an admin setting or a team requires 2FA from this user (on or not). */
  async isRequired(userId: number): Promise<boolean> {
    const rows: { required: unknown }[] = await this.users.query(
      `SELECT ${mfaRequiredSql('u')} AS required FROM users u WHERE u.id = ?`,
      [userId],
    );
    return Number(rows[0]?.required) === 1;
  }

  async isEnabled(userId: number): Promise<boolean> {
    const user = await this.users.findOne({ where: { id: userId }, select: { id: true, totpEnabledAt: true } });
    return !!user?.totpEnabledAt;
  }

  /** The secret codes are checked against now; null while 2FA is off. */
  async activeSecret(userId: number): Promise<string | null> {
    const user = await this.load(userId);
    return (user?.totpEnabledAt && user.totpSecret) || null;
  }

  async status(userId: number): Promise<MfaStatus> {
    const user = await this.loadOrFail(userId);
    return {
      enabled: !!user.totpEnabledAt,
      enabledAt: user.totpEnabledAt ?? null,
      recoveryCodesLeft: user.totpEnabledAt ? parseHashes(user.totpRecoveryCodes).length : 0,
      required: !isDemoMode() && (await this.isRequired(userId)),
    };
  }

  /**
   * Step 1 of switching 2FA on: a new secret for the authenticator app (as text and as the otpauth URI the
   * QR code shows). Nothing changes for sign-in until `enable` confirms a code from the app.
   */
  async setup(userId: number, password: string, sessionId?: number): Promise<{ secret: string; uri: string }> {
    const user = await this.loadOrFail(userId);
    await this.assertPassword(user, password, sessionId);
    if (user.totpEnabledAt) throw new ConflictException('Two-factor authentication is already on');
    const secret = generateTotpSecret();
    await this.users.update(userId, { totpSecret: secret, totpLastStep: null });
    return { secret, uri: await this.uriFor(user, secret) };
  }

  private async uriFor(user: MfaUser, secret: string): Promise<string> {
    const issuer = await this.mail.appName().catch(() => 'NOAgenda');
    return totpUri(secret, user.username, issuer);
  }

  /**
   * Move 2FA to another authenticator app (a new phone), step 1: the password and a code from the current app, or
   * a recovery code (used up by this). Works also where 2FA is required, since it is never off meanwhile. The new
   * secret comes back with `change`, which `confirmReplace` needs; the old app works until then.
   */
  async startReplace(
    userId: number,
    password: string,
    code: string,
    sessionId?: number,
  ): Promise<{ secret: string; uri: string; change: string }> {
    const user = await this.loadOrFail(userId);
    if (!user.totpEnabledAt || !user.totpSecret) throw new BadRequestException('Two-factor authentication is not on');
    await this.assertPassword(user, password, sessionId);
    await this.assertCode({ userId, sessionId }, code);
    const secret = generateTotpSecret();
    const pending: PendingReplacement = {
      userId,
      sessionId: sessionId ?? null,
      secret,
      replaces: markOf(user.totpSecret),
      expiresAt: Date.now() + REPLACE_TTL_MS,
    };
    const change = secretBox().encrypt(JSON.stringify(pending), REPLACE_CONTEXT);
    return { secret, uri: await this.uriFor(user, secret), change };
  }

  /**
   * Step 2: a code from the new app. From now on only that one counts; the recovery codes are new as well (the old
   * ones may have been lost with the phone) and other sessions are signed out.
   */
  async confirmReplace(
    userId: number,
    change: string,
    code: string,
    sessionId?: number,
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await this.loadOrFail(userId);
    const pending = openReplacement(change);
    if (
      !pending ||
      pending.userId !== userId ||
      pending.sessionId !== (sessionId ?? null) ||
      !user.totpEnabledAt ||
      !user.totpSecret ||
      !secretBox().macMatches(pending.replaces, user.totpSecret, REPLACE_CONTEXT)
    ) {
      throw new BadRequestException(REPLACE_EXPIRED);
    }
    const step = matchTotp(pending.secret, code);
    if (step === null) throw new BadRequestException('Invalid code');
    const recoveryCodes = newRecoveryCodes();
    // Compare-and-set: of two confirmations at once only one wins, so the codes shown are the codes that work.
    const res = await this.users
      .createQueryBuilder()
      .update(User)
      .set({
        totpSecret: pending.secret,
        totpLastStep: step,
        totpRecoveryCodes: JSON.stringify(recoveryCodes.map(hashRecoveryCode)),
      })
      .where('id = :id AND totpRecoveryCodes = :old', { id: userId, old: user.totpRecoveryCodes })
      .execute();
    if (!res.affected) throw new BadRequestException(REPLACE_EXPIRED);
    await this.sessions.revokeAllForUser(userId, sessionId);
    this.notify(user, 'replaced');
    return { recoveryCodes };
  }

  /**
   * Step 2: the first code from the app proves it was set up right. Turns 2FA on and returns the recovery
   * codes, the only time they are ever shown. Other sessions of the account are signed out.
   */
  async enable(userId: number, code: string, keepSessionId?: number): Promise<{ recoveryCodes: string[] }> {
    const user = await this.loadOrFail(userId);
    if (user.totpEnabledAt) throw new ConflictException('Two-factor authentication is already on');
    if (!user.totpSecret) throw new BadRequestException('Start the setup first');
    const step = matchTotp(user.totpSecret, code);
    if (step === null) throw new BadRequestException('Invalid code');
    const recoveryCodes = newRecoveryCodes();
    // Compare-and-set, as in confirmReplace: of two at once one wins, and only its codes are shown.
    const res = await this.users
      .createQueryBuilder()
      .update(User)
      .set({
        totpEnabledAt: new Date(),
        totpLastStep: step,
        totpRecoveryCodes: JSON.stringify(recoveryCodes.map(hashRecoveryCode)),
      })
      .where('id = :id AND totpEnabledAt IS NULL', { id: userId })
      .execute();
    if (!res.affected) throw new ConflictException('Two-factor authentication is already on');
    await this.sessions.revokeAllForUser(userId, keepSessionId);
    this.notify(user, 'enabled');
    return { recoveryCodes };
  }

  /** Switch 2FA off (password and a current code). Refused while an admin setting or a team requires it. */
  async disable(userId: number, password: string, code: string, keepSessionId?: number): Promise<void> {
    const user = await this.loadOrFail(userId);
    if (!user.totpEnabledAt) throw new BadRequestException('Two-factor authentication is not on');
    await this.assertPassword(user, password, keepSessionId);
    if (await this.isRequired(userId)) {
      throw new ForbiddenException('Two-factor authentication is required for your account');
    }
    await this.assertCode({ userId, sessionId: keepSessionId }, code);
    await this.clear(userId);
    await this.sessions.revokeAllForUser(userId, keepSessionId);
    this.notify(user, 'disabled');
  }

  /** New recovery codes (a current code from the app needed); the old ones stop working. */
  async regenerateRecoveryCodes(
    userId: number,
    code: string,
    sessionId?: number,
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await this.loadOrFail(userId);
    if (!user.totpEnabledAt || !user.totpSecret) throw new BadRequestException('Two-factor authentication is not on');
    await this.assertCode({ userId, sessionId }, code, { allowRecovery: false });
    const recoveryCodes = newRecoveryCodes();
    const res = await this.users
      .createQueryBuilder()
      .update(User)
      .set({ totpRecoveryCodes: JSON.stringify(recoveryCodes.map(hashRecoveryCode)) })
      .where('id = :id AND totpRecoveryCodes = :old', { id: userId, old: user.totpRecoveryCodes })
      .execute();
    if (!res.affected) throw new ConflictException(CODES_CHANGED);
    return { recoveryCodes };
  }

  /**
   * Check a second-factor code for sign-in or step-up: a code from the app (each one is good once), or,
   * unless `allowRecovery` is false, one of the recovery codes (used up by this). Null when it does not
   * match or 2FA is off.
   */
  async verify(userId: number, code: string, opts: { allowRecovery?: boolean } = {}): Promise<MfaCodeKind | null> {
    const user = await this.load(userId);
    if (!user?.totpEnabledAt || !user.totpSecret) return null;
    const step = matchTotp(user.totpSecret, code, user.totpLastStep ?? null);
    if (step !== null) {
      // Compare-and-set: of two requests with the same code only one gets it accepted.
      const res = await this.users
        .createQueryBuilder()
        .update(User)
        .set({ totpLastStep: step })
        .where('id = :id AND (totpLastStep IS NULL OR totpLastStep < :step)', { id: userId, step })
        .execute();
      return res.affected ? 'totp' : null;
    }
    if (opts.allowRecovery === false) return null;
    const hashes = parseHashes(user.totpRecoveryCodes);
    const hash = hashes.find((h) => recoveryCodeMatches(h, code));
    if (!hash) return null;
    const res = await this.users
      .createQueryBuilder()
      .update(User)
      .set({ totpRecoveryCodes: JSON.stringify(hashes.filter((h) => h !== hash)) })
      .where('id = :id AND totpRecoveryCodes = :old', { id: userId, old: user.totpRecoveryCodes })
      .execute();
    return res.affected ? 'recovery' : null;
  }

  /** An admin switches a user's 2FA off (lost phone and recovery codes). The user is told by email. */
  async adminReset(userId: number): Promise<void> {
    const user = await this.loadOrFail(userId);
    await this.clear(userId);
    if (user.totpEnabledAt) this.notify(user, 'reset');
  }

  private async clear(userId: number): Promise<void> {
    await this.users.update(userId, {
      totpSecret: null,
      totpEnabledAt: null,
      totpLastStep: null,
      totpRecoveryCodes: null,
    });
  }

  /** Security notice to the owner, in their saved language. Not awaited: mail trouble must not block the change. */
  private notify(user: MfaUser, what: 'enabled' | 'disabled' | 'replaced' | 'reset'): void {
    void (async () => {
      const app = await this.mail.appName().catch(() => 'NOAgenda');
      const args = { app, greeting: mailGreeting(this.translator, user) };
      await this.mail.send({
        to: user.email,
        subject: this.translator.t(user.language, `email.mfa.${what}.subject`, args),
        text: this.translator.t(user.language, `email.mfa.${what}.body`, args),
      });
    })().catch((e: Error) => this.logger.warn(`2FA notice to user ${user.id} failed: ${e.message}`));
  }
}
