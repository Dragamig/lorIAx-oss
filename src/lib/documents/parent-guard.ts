import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { checkDocumentViewAccess } from "@/lib/auth/check-access";
import type { SessionUser } from "@/types";

export type ParentCheck =
  | { ok: true }
  | { ok: false; status: 400 | 404; error: string };

const NOT_FOUND = { ok: false, status: 404, error: "Dossier parent introuvable" } as const;

/**
 * Un parentId doit désigner un dossier lisible de l'espace cible. Parent
 * inexistant, d'un autre espace (donc possiblement d'une autre organisation)
 * ou illisible : même réponse 404, pour ne pas servir d'oracle d'existence.
 */
export async function validateParentInSpace(
  user: SessionUser,
  parentId: string,
  spaceId: string
): Promise<ParentCheck> {
  const [parent] = await db
    .select({ id: documents.id, spaceId: documents.spaceId, isFolder: documents.isFolder })
    .from(documents)
    .where(eq(documents.id, parentId))
    .limit(1);

  if (!parent || parent.spaceId !== spaceId) return NOT_FOUND;
  if (!(await checkDocumentViewAccess(user, spaceId, parentId))) return NOT_FOUND;
  if (!parent.isFolder) {
    return { ok: false, status: 400, error: "Le parent spécifié n'est pas un dossier" };
  }
  return { ok: true };
}
