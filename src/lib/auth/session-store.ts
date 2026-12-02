import { and, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { authSessions } from "@/lib/db/schema";
import logger from "@/lib/logger";

/** Durée de vie du verdict mis en cache par instance (secondes de latence de révocation). */
const DEFAULT_CACHE_TTL_MS = 30_000;
/** Écriture de `last_seen_at` au plus une fois par intervalle. */
const LAST_SEEN_INTERVAL_MS = 5 * 60_000;
const CACHE_MAX = 5000;

const activeCache = new Map<string, number>();

function cacheTtl(): number {
  const raw = process.env.AUTH_SESSION_STORE_CACHE_TTL_MS;
  if (raw === undefined) return DEFAULT_CACHE_TTL_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_CACHE_TTL_MS;
}

/** Enregistre une session et renvoie son identifiant (le `sid` du jeton). */
export async function createAuthSession(userId: string, userAgent?: string | null): Promise<string> {
  const [row] = await db
    .insert(authSessions)
    .values({ userId, userAgent: userAgent ? userAgent.slice(0, 120) : null })
    .returning({ id: authSessions.id });
  return row.id;
}

/**
 * Vrai si la session existe et n'est pas révoquée. Un verdict positif est
 * mis en cache quelques secondes ; un verdict négatif ne l'est jamais.
 */
export async function isAuthSessionActive(sid: string): Promise<boolean> {
  const ttl = cacheTtl();
  const now = Date.now();
  const hit = activeCache.get(sid);
  if (ttl > 0 && hit !== undefined && hit > now) return true;

  const [row] = await db
    .select({ revokedAt: authSessions.revokedAt, lastSeenAt: authSessions.lastSeenAt })
    .from(authSessions)
    .where(eq(authSessions.id, sid))
    .limit(1);

  if (!row || row.revokedAt) {
    activeCache.delete(sid);
    return false;
  }

  if (!row.lastSeenAt || now - new Date(row.lastSeenAt).getTime() > LAST_SEEN_INTERVAL_MS) {
    void Promise.resolve(
      db.update(authSessions).set({ lastSeenAt: new Date() }).where(eq(authSessions.id, sid)),
    ).catch((err) => logger.warn({ err }, "auth_sessions: last_seen_at non mis à jour"));
  }

  if (ttl > 0) {
    if (activeCache.size >= CACHE_MAX) activeCache.clear();
    activeCache.set(sid, now + ttl);
  }
  return true;
}

/** Révoque une session précise (déconnexion). */
export async function revokeAuthSession(sid: string): Promise<void> {
  activeCache.delete(sid);
  await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(authSessions.id, sid), isNull(authSessions.revokedAt)));
}

/** Révoque toutes les sessions d'un compte (mot de passe, rôle, désactivation). */
export async function revokeAllUserAuthSessions(userId: string): Promise<void> {
  // Le cache est indexé par sid : on le vide en entier sur cette instance.
  activeCache.clear();
  await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
}

/**
 * Révoque les sessions d'un compte SAUF la courante (changement de facteur MFA,
 * ASVS V7.4.3). Sans `keepSid` (jeton antérieur au `sid`), toutes les lignes
 * sont révoquées : le jeton courant n'en dépend pas.
 */
export async function revokeOtherUserAuthSessions(userId: string, keepSid?: string): Promise<void> {
  activeCache.clear();
  const conds = [eq(authSessions.userId, userId), isNull(authSessions.revokedAt)];
  if (keepSid) conds.push(ne(authSessions.id, keepSid));
  await db.update(authSessions).set({ revokedAt: new Date() }).where(and(...conds));
}
