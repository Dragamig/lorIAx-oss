import { and, inArray, isNotNull, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { authSessions } from "@/lib/db/schema-auth-sessions";

/** Délai de rétention d'une session expirée ou révoquée avant suppression (ASVS R16). */
export const AUTH_SESSION_RETENTION_MS = 30 * 24 * 3_600_000;
/** Taille d'un lot de suppression. */
export const AUTH_SESSION_PURGE_BATCH = 500;
/** Garde-fou : nombre maximal de lots par passage. */
export const AUTH_SESSION_PURGE_MAX_BATCHES = 20;

/**
 * Supprime les sessions révoquées, ou inactives (donc expirées, le JWT vit 24 h),
 * depuis plus que le délai de rétention. Par lots bornés. Retourne le nombre supprimé.
 */
export async function purgeAuthSessions(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - AUTH_SESSION_RETENTION_MS);
  let total = 0;
  for (let i = 0; i < AUTH_SESSION_PURGE_MAX_BATCHES; i++) {
    const rows = await db
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(
        or(
          and(isNotNull(authSessions.revokedAt), lt(authSessions.revokedAt, cutoff)),
          lt(authSessions.lastSeenAt, cutoff),
        ),
      )
      .limit(AUTH_SESSION_PURGE_BATCH);
    if (rows.length === 0) break;
    await db.delete(authSessions).where(
      inArray(
        authSessions.id,
        rows.map((r) => r.id),
      ),
    );
    total += rows.length;
    if (rows.length < AUTH_SESSION_PURGE_BATCH) break;
  }
  return total;
}
