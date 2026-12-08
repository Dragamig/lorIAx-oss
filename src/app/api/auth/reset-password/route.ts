import { MIN_PASSWORD_LENGTH, validateNewPassword } from "@/lib/auth/password-policy";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/db/schema";
import { eq, and, or, isNull, gt } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/lib/auth/password-hash";
import { checkRateLimitAsync, RATE_LIMITS, getClientIpOrNull } from "@/lib/rate-limit";
import { z } from "zod";
import { hashToken } from "@/lib/auth/token-hash";
import { revokeUserApiKeys, revokeUserSessions } from "@/lib/auth/revoke-sessions";
import logger from "@/lib/logger";
import { auditSecurity } from "@/lib/audit/security-events";
import { markVerifiedAfterPasswordReset } from "@/lib/auth/email-verification";

const schema = z.object({
  token: z.string().min(1, "Token requis"),
  password: z.string().min(MIN_PASSWORD_LENGTH, `Le mot de passe doit faire au moins ${MIN_PASSWORD_LENGTH} caractères`),
});

export async function POST(request: Request) {
  // AZ-26 : compteur PARTAGÉ. AZ-25 : sans adresse déterminable, le palier par
  // IP est sauté plutôt qu'indexé sur une constante partagée par tous, ce qui
  // aurait rendu la réinitialisation inaccessible à tout le monde. Le palier par
  // jeton, appliqué plus bas, couvre le cas et est de toute façon la dimension
  // pertinente ici : c'est le jeton qu'on bruteforce, pas l'adresse.
  const ip = getClientIpOrNull(request);
  if (ip) {
    const rateLimitResult = await checkRateLimitAsync(
      `reset-password:${ip}`,
      RATE_LIMITS.auth
    );
    if (!rateLimitResult.success) {
      return NextResponse.json(
        { error: "Trop de tentatives. Réessayez plus tard." },
        { status: 429 }
      );
    }
  }

  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 }
      );
    }

    const { token, password } = parsed.data;
    const passwordCheck = validateNewPassword(password);
    if (!passwordCheck.ok) {
      return NextResponse.json({ error: passwordCheck.error }, { status: 400 });
    }

    // Le nouveau code ne stocke que le haché (item 30). Repli de la fenêtre de
    // déploiement : un jeton émis en clair par l'ancien runtime (colonne `token`)
    // reste reconnu jusqu'à la migration suivante.
    const tokenHash = hashToken(token);
    const tokenMatch = or(
      eq(passwordResetTokens.tokenHash, tokenHash),
      eq(passwordResetTokens.token, token),
    );

    // Palier par jeton : toujours actif, y compris sans adresse exploitable.
    const tokenRateLimit = await checkRateLimitAsync(
      `reset-password:token:${tokenHash.slice(0, 32)}`,
      RATE_LIMITS.auth
    );
    if (!tokenRateLimit.success) {
      return NextResponse.json(
        { error: "Trop de tentatives. Réessayez plus tard." },
        { status: 429 }
      );
    }

    // Find valid, unused, non-expired token
    const [resetToken] = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          tokenMatch,
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, new Date())
        )
      )
      .limit(1);

    if (!resetToken) {
      return NextResponse.json(
        { error: "Lien invalide ou expiré. Veuillez refaire une demande." },
        { status: 400 }
      );
    }

    // Contrôle contextuel (e-mail, nom) : possible seulement une fois le jeton
    // résolu, c'est lui qui désigne le compte.
    const [account] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, resetToken.userId))
      .limit(1);
    const contextCheck = validateNewPassword(password, {
      email: account?.email,
      name: account?.name,
    });
    if (!contextCheck.ok) {
      return NextResponse.json({ error: contextCheck.error }, { status: 400 });
    }

    // Hash new password and update user
    const passwordHash = await hashPassword(password);

    // One transaction: password change, token consumption and proof of mailbox
    // ownership succeed or fail together.
    const consumed = await db.transaction(async (tx) => {
      // Consommation atomique (item 50) : seule la requête qui fait passer
      // `used_at` de NULL à now() obtient une ligne ; une consommation
      // concurrente, un jeton expiré ou déjà utilisé n'en obtient aucune.
      const claimed = await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            tokenMatch,
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, new Date())
          )
        )
        .returning({ id: passwordResetTokens.id });
      if (claimed.length === 0) return false;

      await tx
        .update(users)
        // AZ-05 : `tokenInvalidatedAt` révoque les sessions ouvertes avant le
        // changement de mot de passe, comme le fait déjà `force-reset-password`.
        // Sans lui, un cookie volé survivait 24 h à la réinitialisation.
        .set({
          passwordHash,
          mustResetPassword: false,
          tokenInvalidatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, resetToken.userId));

      await markVerifiedAfterPasswordReset(tx, resetToken.userId);
      return true;
    });
    if (!consumed) {
      return NextResponse.json(
        { error: "Lien invalide ou expiré. Veuillez refaire une demande." },
        { status: 400 }
      );
    }
    await revokeUserSessions(resetToken.userId);
    // Un mot de passe réinitialisé suppose un compte potentiellement compromis :
    // les clés d'API lrx_ ne doivent pas lui survivre.
    await revokeUserApiKeys(resetToken.userId);
    auditSecurity("password_reset", { userId: resetToken.userId, result: "success", request });

    return NextResponse.json({
      message: "Mot de passe réinitialisé avec succès.",
    });
  } catch (error) {
    logger.error({ err: error }, "[reset-password] Erreur réinitialisation mot de passe");
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
