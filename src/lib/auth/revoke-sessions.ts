import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiKeys, users } from "@/lib/db/schema";
import { clearAuthUserStateCache } from "@/lib/auth";
import { revokeAllUserAuthSessions } from "@/lib/auth/session-store";
import { auditSecurity } from "@/lib/audit/security-events";

/**
 * Coupe toutes les sessions ouvertes et les clés d'API d'un compte : `tokenInvalidatedAt` borne
 * les jetons émis avant, et l'état mémoïsé du rappel `jwt` est purgé pour que
 * la révocation prenne effet sans attendre l'expiration du cache.
 */
export async function revokeUserSessions(userId: string): Promise<void> {
  await db
    .update(users)
    .set({ tokenInvalidatedAt: new Date() })
    .where(eq(users.id, userId));
  clearAuthUserStateCache(userId);
  await revokeAllUserAuthSessions(userId);
  // `resolveApiKey` refuse les clés créées avant `tokenInvalidatedAt` : on les
  // marque aussi révoquées pour que la liste et le plafond reflètent l'état réel.
  await revokeUserApiKeys(userId);
  auditSecurity("sessions_revoked", { userId, result: "success" });
}

/** Révoque les clés d'API `lrx_` encore actives du compte. */
export async function revokeUserApiKeys(userId: string): Promise<void> {
  await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));
}
