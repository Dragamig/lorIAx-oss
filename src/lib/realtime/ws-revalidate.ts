import { isAuthSessionActive } from "@/lib/auth/session-store";
import { checkAccountUsable, loadAccountState } from "@/lib/auth/account-state";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import logger from "@/lib/logger";

/** Intervalle de réévaluation des connexions (`WS_REVALIDATE_INTERVAL_MS`, défaut 60 s, 0 désactive). */
export function revalidateIntervalMs(): number {
  const raw = process.env.WS_REVALIDATE_INTERVAL_MS;
  if (raw === undefined || raw.trim() === "") return 60_000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 60_000;
}

export type IdentityDenial = "session_revoked" | "account_gone" | "suspended" | "unverified" | "must_reset_password" | "credentials_changed";

interface SessionIdentity {
  denial: IdentityDenial | null;
  tokenInvalidatedAt: number | null;
}

/** Lit l'état de la session et du compte, sans cache (I1). Indépendant de la socket. */
async function loadIdentity(userId: string, sid: string): Promise<SessionIdentity> {
  try {
    if (!(await isAuthSessionActive(sid, true, true))) return { denial: "session_revoked", tokenInvalidatedAt: null };
    const state = await loadAccountState(userId);
    if (!state) return { denial: "account_gone", tokenInvalidatedAt: null };
    const reason = checkAccountUsable(state, { via: "ws_token" });
    if (reason) return { denial: reason, tokenInvalidatedAt: null };
    const [row] = await db
      .select({ tokenInvalidatedAt: users.tokenInvalidatedAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return { denial: null, tokenInvalidatedAt: row?.tokenInvalidatedAt?.getTime() ?? null };
  } catch (err) {
    logger.warn({ err, userId }, "[ws-revalidate] Réévaluation impossible, connexion conservée");
    return { denial: null, tokenInvalidatedAt: null };
  }
}

function judge(id: SessionIdentity, connectedAt: number): IdentityDenial | null {
  if (id.denial) return id.denial;
  if (id.tokenInvalidatedAt !== null && id.tokenInvalidatedAt > connectedAt) return "credentials_changed";
  return null;
}

/**
 * Réévalue l'identité d'une connexion ouverte : session non révoquée ni inactive,
 * compte existant et utilisable, aucun changement d'identifiants depuis
 * l'ouverture. Renvoie le motif de refus, ou null. Les erreurs transitoires de
 * base ne coupent pas (null) : la passe suivante réessaiera.
 */
export async function revalidateIdentity(
  conn: { userId: string; sid: string; connectedAt: number },
): Promise<IdentityDenial | null> {
  return judge(await loadIdentity(conn.userId, conn.sid), conn.connectedAt);
}

/**
 * Mémoïse la lecture d'identité par (userId, sid) pendant une passe : une
 * requête par session, pas par socket. `connectedAt` n'entre pas dans la clé :
 * il est comparé séparément à `tokenInvalidatedAt`.
 */
export function createPassCache() {
  const cache = new Map<string, Promise<SessionIdentity>>();
  return async (conn: { userId: string; sid: string; connectedAt: number }) => {
    const key = `${conn.userId}:${conn.sid}`;
    let p = cache.get(key);
    if (!p) {
      p = loadIdentity(conn.userId, conn.sid);
      cache.set(key, p);
    }
    return judge(await p, conn.connectedAt);
  };
}
