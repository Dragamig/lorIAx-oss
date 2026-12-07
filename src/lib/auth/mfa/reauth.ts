import { verifyPassword } from "@/lib/auth/password-hash";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isQuotaExceeded, resetQuota } from "@/lib/rate-limit";

/** 5 essais par 5 minutes, 10 par heure, par compte (échecs seulement). */
const REAUTH_TIERS = [
  { maxRequests: 5, windowMs: 5 * 60 * 1000 },
  { maxRequests: 10, windowMs: 60 * 60 * 1000 },
] as const;

/** Ancienneté maximale de la connexion d'un compte sans mot de passe local. */
export const REAUTH_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Ré-authentification récente par mot de passe, exigée pour ajouter ou retirer
 * un facteur. Un compte sans mot de passe local (LDAP) n'a rien à confirmer ici :
 * sa session vient d'une authentification externe.
 */
export async function verifyReauth(
  userId: string,
  password: unknown,
  authTime?: number,
): Promise<boolean> {
  const key = `mfa-reauth:${userId}`;
  // Consommation avant vérification (atomique) ; un succès rembourse.
  if (await isQuotaExceeded(key, REAUTH_TIERS)) return false;

  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!row) return false;
  // Compte sans mot de passe local (LDAP) : exiger une connexion récente, un
  // simple cookie volé ne doit pas suffire à toucher aux facteurs.
  if (!row.passwordHash) {
    return typeof authTime === "number" && Date.now() - authTime < REAUTH_MAX_AGE_MS;
  }

  const ok = typeof password === "string" && password.length > 0
    ? await verifyPassword(password, row.passwordHash)
    : false;
  if (ok) await resetQuota(key, REAUTH_TIERS);
  return ok;
}
