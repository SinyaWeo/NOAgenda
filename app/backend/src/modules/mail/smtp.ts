import * as nodemailer from 'nodemailer';

/** The sender of every message. */
export const mailFrom = (): string => process.env.MAIL_FROM || 'NOAgenda <no-reply@localhost>';

/** The mail server from SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER and SMTP_PASS; undefined without SMTP_HOST. */
export function smtpTransport(): nodemailer.Transporter | undefined {
  if (!process.env.SMTP_HOST) return undefined;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}
