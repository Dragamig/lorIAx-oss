import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { authSessions } from "@/lib/db/schema";
import logger from "@/lib/logger";
import { BACKGROUND_REQUEST_HEADER } from "@/lib/auth/background-request";
import { evictWsConnections } from "@/lib/realtime/ws-connections";

/**
 * Durée de vie du verdict positif mis en cache par instance.
 * Délai résiduel (ASVS V7.4) : une révocation faite sur CETTE instance est vue
 * immédiatement (cache purgé) ; faite sur une autre réplique, elle n'est vue
 * ici qu'au plus tard après ce TTL (5 s). Aucun canal inter-instances
 * (pub/sub) n'est ajouté : Redis n'est utilisé que pour le rate-limit, et le
 * coût d'une lecture PK toutes les 5 s par session reste négligeable.
 */
const DEFAULT_CACHE_TTL_MS = 5_000;
/** Écriture de `last_seen_at` au plus une fois par intervalle. */
const LAST_SEEN_INTERVAL_MS = 5 * 60_000;
const CACHE_MAX = 5000;

/** Délai d'inactivité par défaut d'une session (ASVS V7.3.1) : 8 h. */
export const DEFAULT_IDLE_TIMEOUT_MS = 8 * 60 * 60_000;

const activeCache = new Map<string, number>();

/** Délai d'inactivité en ms (`AUTH_SESSION_IDLE_TIMEOUT_MS`) ; 0 le désactive. */
export function idleTimeoutMs(): number {
  const raw = process.env.AUTH_SESSION_IDLE_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_IDLE_TIMEOUT_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_IDLE_TIMEOUT_MS;
}

/** Tronque une adresse IP : IPv4 en /24 (a.b.c.x), IPv6 en /48 (a:b:c::). */
export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v = ip.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v.split(".").slice(0, 3).join(".") + ".x";
  if (v.includes(":")) return v.split(":").slice(0, 3).join(":") + "::";
  return null;
}

async function currentIpHint(): Promise<string | null> {
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    const raw = h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip");
    return truncateIp(raw);
  } catch {
    return null;
  }
}

/** Vrai si la requête courante porte l'en-tête de requête de fond (sondage, battement). */
async function isBackgroundRequest(): Promise<boolean> {
  try {
    const { headers } = await import("next/headers");
    return (await headers()).get(BACKGROUND_REQUEST_HEADER) === "1";
  } catch {
    return false;
  }
}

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
    .values({
      userId,
      userAgent: userAgent ? userAgent.slice(0, 120) : null,
      ipHint: await currentIpHint(),
    })
    .returning({ id: authSessions.id });
  return row.id;
}

/**
 * Vrai si la session existe et n'est pas révoquée. Un verdict positif est
 * mis en cache quelques secondes ; un verdict négatif ne l'est jamais.
 */
export async function isAuthSessionActive(
  sid: string,
  background?: boolean,
  noCache = false,
): Promise<boolean> {
  // `noCache` (canal WebSocket, I1) : le cache est propre à chaque instance du
  // module (Next et server.ts en ont chacun une) et à chaque processus ; une
  // révocation ne le purge donc pas toujours. Les vérifications WS lisent la
  // base (clé primaire) et ne lisent ni n'alimentent le cache.
  const ttl = noCache ? 0 : cacheTtl();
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

  // Inactivité (V7.3.1) : `last_seen_at` n'est écrit qu'au plus toutes les 5 min,
  // la précision reste très inférieure au délai.
  const idle = idleTimeoutMs();
  if (idle > 0 && row.lastSeenAt && now - new Date(row.lastSeenAt).getTime() > idle) {
    activeCache.delete(sid);
    return false;
  }

  // Une requête de fond (sondage, battement) ne compte pas comme activité (I1) :
  // elle reste servie tant que la session n'a pas expiré, sans repousser l'expiration.
  const isBackground = background ?? (await isBackgroundRequest());
  if (
    !isBackground &&
    (!row.lastSeenAt || now - new Date(row.lastSeenAt).getTime() > LAST_SEEN_INTERVAL_MS)
  ) {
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
  // R18 : les sockets ouvertes de la session sont expulsées sans attendre la réévaluation.
  evictWsConnections({ sid });
}

/** Révoque toutes les sessions d'un compte (mot de passe, rôle, désactivation). */
export async function revokeAllUserAuthSessions(userId: string): Promise<void> {
  // Le cache est indexé par sid : on le vide en entier sur cette instance.
  activeCache.clear();
  await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
  evictWsConnections({ userId });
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
  evictWsConnections(keepSid ? { userId, exceptSid: keepSid } : { userId });
}

export interface UserAuthSessionInfo {
  id: string;
  userAgent: string | null;
  ipHint: string | null;
  createdAt: Date;
  lastSeenAt: Date;
}

/** Sessions actives (non révoquées, non inactives) d'un compte, la plus récente en tête. */
export async function listUserAuthSessions(userId: string): Promise<UserAuthSessionInfo[]> {
  const rows = await db
    .select({
      id: authSessions.id,
      userAgent: authSessions.userAgent,
      ipHint: authSessions.ipHint,
      createdAt: authSessions.createdAt,
      lastSeenAt: authSessions.lastSeenAt,
    })
    .from(authSessions)
    .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)))
    .orderBy(desc(authSessions.lastSeenAt));
  const idle = idleTimeoutMs();
  const now = Date.now();
  return rows.filter((r) => idle === 0 || now - new Date(r.lastSeenAt).getTime() <= idle);
}

/** Révoque une session SEULEMENT si elle appartient à `userId`. Renvoie vrai si une ligne a été révoquée. */
export async function revokeOwnAuthSession(userId: string, sid: string): Promise<boolean> {
  activeCache.delete(sid);
  const rows = await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(authSessions.id, sid), eq(authSessions.userId, userId), isNull(authSessions.revokedAt)))
    .returning({ id: authSessions.id });
  if (rows.length > 0) evictWsConnections({ sid });
  return rows.length > 0;
}
