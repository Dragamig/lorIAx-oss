import type SMTPTransport from "nodemailer/lib/smtp-transport";

/**
 * SMTP transport options (ASVS V12.3.1).
 *
 * SMTP_REQUIRE_TLS=true forces STARTTLS on a plain port (587) and refuses
 * TLS below 1.2: a server that does not offer STARTTLS makes the send fail
 * instead of falling back to clear text. Off by default for compatibility
 * with internal relays without TLS.
 */
export interface SmtpSettings {
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPassword?: string;
  smtpSecure?: boolean;
}

export function isSmtpTlsRequired(env: Record<string, string | undefined> = process.env): boolean {
  return env.SMTP_REQUIRE_TLS?.trim().toLowerCase() === "true";
}

export function buildSmtpTransportOptions(
  config: SmtpSettings,
  env: Record<string, string | undefined> = process.env,
): SMTPTransport.Options {
  const secure = config.smtpSecure ?? false;
  const requireTls = isSmtpTlsRequired(env);
  return {
    host: config.smtpHost,
    port: config.smtpPort || 587,
    secure,
    ...(requireTls
      ? { requireTLS: !secure, tls: { minVersion: "TLSv1.2" as const, rejectUnauthorized: true } }
      : {}),
    auth:
      config.smtpUser && config.smtpPassword
        ? { user: config.smtpUser, pass: config.smtpPassword }
        : undefined,
  };
}
