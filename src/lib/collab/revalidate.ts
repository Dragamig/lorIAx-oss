import logger from "@/lib/logger";
import { checkCollabDocumentEditAccess, checkCollabDocumentViewAccess } from "./auth-ws";
import { createPassCache } from "@/lib/realtime/ws-revalidate";
import { WS_REVOKED_CLOSE_CODE } from "@/lib/realtime/ws-guard";
import { runBounded, WS_REVALIDATE_CONCURRENCY } from "@/lib/realtime/ws-pass";

/** Message sans état annonçant la rétrogradation en lecture seule. */
export const COLLAB_READONLY_PAYLOAD = JSON.stringify({ type: "readonly" });
/** Motif de fermeture d'un seul document (accès perdu, session intacte). */
export const COLLAB_ACCESS_LOST_REASON = "Accès refusé";

/** Contexte posé par `onAuthenticate` sur chaque connexion Hocuspocus. */
export interface CollabConnectionUser {
  id: string;
  sid: string;
  orgId: string | null;
  connectedAt: number;
}

interface ConnectionLike {
  readOnly: boolean;
  context?: { user?: Partial<CollabConnectionUser> };
  close(event?: { code: number; reason: string }): void;
  sendStateless?(payload: string): void;
  webSocket?: { close(code?: number, reason?: string): void };
}

export interface CollabServerLike {
  documents: Map<string, { name: string; getConnections(): ConnectionLike[] }>;
}

export interface RevalidateDeps {
  identity: ReturnType<typeof createPassCache>;
  canView: typeof checkCollabDocumentViewAccess;
  canEdit: typeof checkCollabDocumentEditAccess;
}

/** Ferme seulement la connexion du document : les autres documents multiplexés sur la socket restent ouverts. */
function closeDocumentOnly(conn: ConnectionLike): void {
  try {
    conn.close({ code: WS_REVOKED_CLOSE_CODE, reason: COLLAB_ACCESS_LOST_REASON });
  } catch {
    /* déjà fermée */
  }
}

function kick(conn: ConnectionLike, reason: string): void {
  try {
    conn.close({ code: WS_REVOKED_CLOSE_CODE, reason });
  } catch {
    /* déjà fermée */
  }
  try {
    conn.webSocket?.close(WS_REVOKED_CLOSE_CODE, reason);
  } catch {
    /* déjà fermée */
  }
}

/**
 * Réévalue toutes les connexions de collaboration ouvertes : identité (session,
 * compte), puis droit de lecture (fermeture) et d'écriture (passage en lecture
 * seule, effectif dès le crochet de message). Une erreur de lecture en base ne
 * coupe personne : la passe suivante réessaiera.
 */
export async function revalidateCollabConnections(
  server: CollabServerLike,
  deps: Partial<RevalidateDeps> = {}
): Promise<{ closed: number; downgraded: number }> {
  const identity = deps.identity ?? createPassCache();
  const canView = deps.canView ?? checkCollabDocumentViewAccess;
  const canEdit = deps.canEdit ?? checkCollabDocumentEditAccess;
  const access = new Map<string, Promise<{ view: boolean; edit: boolean } | null>>();
  let closed = 0;
  let downgraded = 0;

  const tasks: Array<{ doc: { name: string }; conn: ConnectionLike }> = [];
  for (const doc of [...server.documents.values()]) {
    for (const conn of doc.getConnections()) tasks.push({ doc, conn });
  }

  await runBounded(tasks, WS_REVALIDATE_CONCURRENCY, async ({ doc, conn }) => {
      const u = conn.context?.user;
      // Sans identité ni session, la connexion ne peut pas être évaluée : fermée (fail-closed).
      if (!u?.id || !u.sid) {
        kick(conn, "Session révoquée");
        closed += 1;
        return;
      }
      const denial = await identity({ userId: u.id, sid: u.sid, connectedAt: u.connectedAt ?? 0 });
      if (denial) {
        logger.warn({ userId: u.id, reason: denial, documentName: doc.name }, "[collab] Connexion refusée à la réévaluation");
        kick(conn, "Session révoquée");
        closed += 1;
        return;
      }
      const key = `${u.id}:${doc.name}:${u.orgId ?? ""}`;
      let verdict = access.get(key);
      if (!verdict) {
        verdict = (async () => {
          try {
            const view = await canView(u.id!, doc.name, u.orgId ?? null);
            const edit = view ? await canEdit(u.id!, doc.name, u.orgId ?? null) : false;
            return { view, edit };
          } catch (err) {
            logger.warn({ err, documentName: doc.name }, "[collab] Réévaluation impossible, connexion conservée");
            return null;
          }
        })();
        access.set(key, verdict);
      }
      const v = await verdict;
      if (!v) return;
      if (!v.view) {
        logger.warn({ userId: u.id, documentName: doc.name }, "[collab] Droit de lecture perdu, connexion fermée");
        closeDocumentOnly(conn);
        closed += 1;
      } else if (!v.edit && !conn.readOnly) {
        logger.warn({ userId: u.id, documentName: doc.name }, "[collab] Droit d'écriture perdu, passage en lecture seule");
        conn.readOnly = true;
        try {
          conn.sendStateless?.(COLLAB_READONLY_PAYLOAD);
        } catch {
          /* socket en cours de fermeture */
        }
        downgraded += 1;
      }
  });
  return { closed, downgraded };
}
