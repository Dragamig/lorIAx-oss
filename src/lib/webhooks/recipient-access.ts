import { db } from "@/lib/db";
import { users, documents } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { checkSpaceReadAccess, isGlobalAdmin } from "@/lib/auth/check-access";
import { filterViewableDocuments } from "@/lib/auth/document-visibility";
import type { SessionUser } from "@/types";

/**
 * Le propriétaire d'un webhook peut-il recevoir cet événement ? Un webhook est
 * un abonnement en lecture continue : chaque livraison exige le droit de
 * lecture de l'espace de l'événement (organisation comprise) et, quand
 * l'événement porte un document, son plafond de classification. Vaut aussi
 * pour les webhooks créés avant ce contrôle. Fail-closed.
 */
export async function webhookOwnerMayReceive(
  webhook: { userId: string },
  data: Record<string, unknown>,
  organizationId: string
): Promise<boolean> {
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      globalRole: users.globalRole,
      capabilities: users.capabilities,
    })
    .from(users)
    .where(eq(users.id, webhook.userId))
    .limit(1);
  if (!row) return false;
  const owner = row as unknown as SessionUser;

  const spaceId = typeof data.spaceId === "string" ? data.spaceId : null;
  // Événement sans espace : seule la portée organisation entière le justifie.
  if (!spaceId) return isGlobalAdmin(owner);

  if (!(await checkSpaceReadAccess(owner, spaceId, { orgId: organizationId }))) return false;

  const documentId = typeof data.documentId === "string" ? data.documentId : null;
  if (!documentId) return true;

  const [doc] = await db
    .select({
      id: documents.id,
      spaceId: documents.spaceId,
      classification: documents.classification,
      createdBy: documents.createdBy,
    })
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);
  // Document supprimé : seul le droit de lecture de l'espace peut s'appliquer.
  if (!doc) return true;
  return (await filterViewableDocuments(owner, [doc])).length === 1;
}
