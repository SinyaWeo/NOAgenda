import { Injectable, Logger } from '@nestjs/common';
import type { Transporter } from 'nodemailer';
import { frontendLink } from '../../common/frontend-link';
import { isStopping, pause, track } from '../../common/background';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { mailFrom, smtpTransport } from './smtp';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Waits before trying a message again when the mail server cannot take it right now. */
export const MAIL_RETRY_DELAYS_MS = [10_000, 60_000, 600_000];

/** Trying later may help: no connection, or a temporary (4xx) answer. Not a refusal for good (5xx) or a bad sign-in. */
function isTemporary(err: { code?: string; responseCode?: number }): boolean {
  if (err.responseCode) return err.responseCode >= 400 && err.responseCode < 500;
  return ['ECONNECTION', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'EPROTOCOL'].includes(
    err.code ?? '',
  );
}

/**
 * Sends transactional email over SMTP.
 *
 * Config: SMTP_HOST, SMTP_PORT (587), SMTP_SECURE (true for 465), SMTP_USER, SMTP_PASS, MAIL_FROM.
 * Without SMTP_HOST nothing is sent: the message is written to the log instead
 * (so password reset links are usable in development) and `enabled` is false.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport?: Transporter;
  private readonly from: string;

  constructor(private readonly appSettings: AppSettingsService) {
    this.from = mailFrom();
    this.transport = smtpTransport();
    if (!this.transport && process.env.NODE_ENV === 'production') {
      this.logger.warn('SMTP_HOST is not set: password reset and verification emails cannot be delivered.');
    }
  }

  /** Absolute link to a frontend page (PUBLIC_URL, else the CORS origin, else local dev). */
  link(path: string, query: Record<string, string> = {}): string {
    return frontendLink(path, query);
  }

  /** The configured app name, for subjects and wording. */
  appName(): Promise<string> {
    return this.appSettings.getAppName();
  }

  /** True when mail can really be delivered. */
  get enabled(): boolean {
    return !!this.transport;
  }

  /**
   * Never throws: callers must not leak (or fail on) delivery problems. Returns success. While the mail server is
   * temporarily unavailable it tries again for some minutes, so do not hold a request for it; `retry: false`
   * answers after one attempt.
   */
  send(msg: MailMessage, { retry = true } = {}): Promise<boolean> {
    return track(this.deliver(msg, retry ? MAIL_RETRY_DELAYS_MS : []));
  }

  private async deliver(msg: MailMessage, delays: number[]): Promise<boolean> {
    if (!this.transport) {
      // The body holds single-use reset/verification links: log it only outside production.
      const body = process.env.NODE_ENV === 'production' ? '' : `\n${msg.text}`;
      this.logger.log(`[mail disabled] To: ${msg.to} | ${msg.subject}${body}`);
      return false;
    }
    for (let n = 0; ; n++) {
      try {
        await this.transport.sendMail({ from: this.from, ...msg });
        return true;
      } catch (err) {
        const failed = `Failed to send "${msg.subject}" to ${msg.to}: ${(err as Error).message}`;
        const delay = delays[n];
        if (delay === undefined || isStopping() || !isTemporary(err as object)) {
          this.logger.error(failed);
          return false;
        }
        this.logger.warn(`${failed} (trying again in ${delay / 1000} s)`);
        await pause(delay);
      }
    }
  }
}
