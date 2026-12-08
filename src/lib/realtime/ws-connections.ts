/**
 * Registre des connexions WebSocket vivantes (chat et collaboration), pour les
 * expulser quand leur session est révoquée (R18) ou leur compte refusé (item 46).
 *
 * Partagé via `globalThis` : Next.js et server.ts chargent des instances
 * distinctes des modules, alors que la révocation part d'une route Next et que
 * les sockets vivent côté server.ts. Module sans dépendance (jamais next/headers).
 * Limite : le registre est propre au processus ; sur plusieurs répliques, la
 * réévaluation périodique (ws-revalidate) couvre les sockets des autres.
 */
export interface LiveWsConnection {
  userId: string;
  sid: string;
  /** Ferme la socket avec le motif donné. Ne doit jamais lever. */
  close(reason: string): void;
}

const KEY = "__loriaxWsConnections";
type G = typeof globalThis & { [KEY]?: Set<LiveWsConnection> };

function registry(): Set<LiveWsConnection> {
  const g = globalThis as G;
  return (g[KEY] ??= new Set());
}

/** Enregistre une connexion ; renvoie la fonction de retrait (à appeler à la fermeture). */
export function registerWsConnection(conn: LiveWsConnection): () => void {
  registry().add(conn);
  return () => {
    registry().delete(conn);
  };
}

export interface EvictFilter {
  userId?: string;
  /** Seules les connexions de cette session. */
  sid?: string;
  /** Toutes sauf celles de cette session. */
  exceptSid?: string;
}

/** Ferme les connexions qui correspondent ; renvoie leur nombre. */
export function evictWsConnections(filter: EvictFilter, reason = "Session révoquée"): number {
  let n = 0;
  for (const conn of [...registry()]) {
    if (filter.userId && conn.userId !== filter.userId) continue;
    if (filter.sid && conn.sid !== filter.sid) continue;
    if (filter.exceptSid && conn.sid === filter.exceptSid) continue;
    try {
      conn.close(reason);
    } catch {
      /* une socket déjà fermée ne doit pas bloquer les autres */
    }
    registry().delete(conn);
    n += 1;
  }
  return n;
}

/** Instantané pour la réévaluation périodique. */
export function listWsConnections(): LiveWsConnection[] {
  return [...registry()];
}

/** Pour les tests. */
export function clearWsConnections(): void {
  registry().clear();
}
