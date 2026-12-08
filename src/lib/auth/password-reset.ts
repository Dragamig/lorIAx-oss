import { randomBytes } from "crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { hashToken } from "@/lib/auth/token-hash";
import { passwordResetTokens } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email/send";
import { passwordResetEmail } from "@/lib/email/templates/password-reset";

export const RESET_TOKEN_EXPIRY_MINUTES = 15;
export const ACTIVATION_TOKEN_EXPIRY_MINUTES = 24 * 60;

/**
 * Crée un jeton de réinitialisation et renvoie le lien correspondant. Seul le
 * haché SHA-256 du jeton est stocké (item 30) : le jeton brut n'existe que dans
 * le lien renvoyé.
 */
export async function createPasswordResetLink(
  userId: string,
  expiryMinutes: number = RESET_TOKEN_EXPIRY_MINUTES,
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
  // Item 50 : un seul jeton valide par utilisateur, les précédents non
  // consommés sont invalidés à l'émission (même transaction que l'insertion).
  await db.transaction(async (tx) => {
    await tx
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
    await tx.insert(passwordResetTokens).values({ userId, tokenHash: hashToken(token), expiresAt });
  });
  const baseUrl =
    process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return `${baseUrl}/reset-password?token=${token}`;
}

/**
 * Creates a password-reset token and mails the link. Shared by
 * /api/auth/forgot-password and by the sign-up routes (known unverified
 * address). Quotas stay the caller's responsibility.
 */
export async function sendPasswordResetEmail(user: {
  id: string;
  name: string;
  email: string;
}): Promise<void> {
  const resetUrl = await createPasswordResetLink(user.id);
  const template = passwordResetEmail({
    userName: user.name,
    resetUrl,
    expiresInMinutes: RESET_TOKEN_EXPIRY_MINUTES,
  });

  await sendEmail({
    to: user.email,
    subject: template.subject,
    html: template.html,
    text: template.text,
  });
}
