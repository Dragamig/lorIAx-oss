import { NextResponse } from "next/server";
import { requireScope, type ApiUser } from "@/lib/api/auth-api";
import { requireApiDatabaseAccess } from "./api-access";

export interface DatabaseBlockRef {
  databaseId: string;
  /** Chemin du nœud dans le contentJson, ex. « content.2 ». */
  path: string;
  node: Record<string, unknown>;
}

/** Tous les databaseBlock du document (contenu déjà validé), dans l'ordre de lecture. */
export function collectDatabaseBlocks(json: Record<string, unknown>): DatabaseBlockRef[] {
  const out: DatabaseBlockRef[] = [];
  const stack: Array<[Record<string, unknown>, string]> = [[json, ""]];
  while (stack.length > 0) {
    const [node, path] = stack.pop() as [Record<string, unknown>, string];
    if (node.type === "databaseBlock") {
      const attrs = (node.attrs ?? {}) as Record<string, unknown>;
      out.push({ databaseId: String(attrs.databaseId), path, node });
    }
    if (Array.isArray(node.content)) {
      for (let i = node.content.length - 1; i >= 0; i--) {
        stack.push([node.content[i] as Record<string, unknown>, path ? `${path}.content.${i}` : `content.${i}`]);
      }
    }
  }
  return out;
}

/** Bases distinctes référencées par un même document (chacune coûte des requêtes d'accès). */
export const MAX_DISTINCT_DATABASES_PER_DOCUMENT = 20;

function failure(error: string, path: string | null, status: number) {
  return NextResponse.json({ success: false, error, path }, { status });
}

/**
 * Contrôle d'accès des databaseBlock d'un contenu validé : scope databases:read,
 * puis chaque base doit être accessible en lecture (même organisation, ni
 * archivée ni supprimée) ET appartenir à l'espace du document cible (le sélecteur
 * de l'interface ne liste que les bases de l'espace courant ; une base d'un autre
 * espace ferait fuir son nom, écrit dans databaseName, aux lecteurs du document).
 * Réécrit databaseName avec le vrai nom de la base.
 * Retourne une réponse d'erreur, ou null si tout est accordé.
 */
export async function checkDatabaseBlocksAccess(
  apiUser: ApiUser,
  contentJson: Record<string, unknown>,
  targetSpaceId: string,
): Promise<NextResponse | null> {
  const blocks = collectDatabaseBlocks(contentJson);
  if (blocks.length === 0) return null;

  const scopeErr = requireScope(apiUser, "databases:read");
  if (scopeErr) return scopeErr;

  const distinct = new Set<string>();
  for (const b of blocks) {
    distinct.add(b.databaseId);
    if (distinct.size > MAX_DISTINCT_DATABASES_PER_DOCUMENT) {
      return failure(
        `Trop de bases distinctes dans le document (${MAX_DISTINCT_DATABASES_PER_DOCUMENT} au maximum)`,
        `${b.path}.attrs.databaseId`,
        400,
      );
    }
  }

  const names = new Map<string, string>();
  for (const b of blocks) {
    let name = names.get(b.databaseId);
    if (name === undefined) {
      const res = await requireApiDatabaseAccess(apiUser, b.databaseId, "viewer");
      if ("error" in res || res.database.spaceId !== targetSpaceId) {
        // Même message pour absente, autre organisation et accès refusé : aucune fuite d'existence.
        return failure("Base de données introuvable ou inaccessible", `${b.path}.attrs.databaseId`, 400);
      }
      name = res.database.name;
      names.set(b.databaseId, name);
    }
    (b.node.attrs as Record<string, unknown>).databaseName = name;
  }
  return null;
}
