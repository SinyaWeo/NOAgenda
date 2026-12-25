/**
 * Whether login requires a verified address. Defaults to on when email can be
 * delivered and off otherwise (so a server without SMTP is not locked out).
 * Override with REQUIRE_EMAIL_VERIFICATION=true|false.
 */
export function confirmationRequired(mail: { enabled: boolean } = { enabled: !!process.env.SMTP_HOST }): boolean {
  const v = process.env.REQUIRE_EMAIL_VERIFICATION;
  return v ? v === 'true' : mail.enabled; // empty/unset => follow whether mail can be delivered
}
