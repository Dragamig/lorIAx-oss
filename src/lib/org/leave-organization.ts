import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organizationMembers } from "@/lib/db/schema-org";
import { deleteUserConversationsInOrg } from "@/lib/ai/cinder/history/store";
import { removeUserFromOrgChannels } from "@/lib/chat/channel-access";
import logger from "@/lib/logger";
import { getHooks } from "@/lib/modules/hooks";

export type RemoveMemberResult = {
  removed: boolean;
  deletedConversations: number;
  blocked?: "last_owner";
};

/**
 * Retire un membre d'une organisation et efface, dans la même transaction, ses
 * conversations Cinder de cette organisation. Tout ou rien.
 */
export async function removeMemberWithConversations(a: {
  orgId: string;
  userId: string;
  requireAnotherOwner?: boolean;
}): Promise<RemoveMemberResult> {
  const result = await db.transaction(async (tx): Promise<RemoveMemberResult> => {
    // Verrou sur les lignes des propriétaires : deux départs simultanés ne peuvent pas vider l'organisation.
    const owners = await tx
      .select({ userId: organizationMembers.userId })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, a.orgId), eq(organizationMembers.role, "owner")))
      .for("update");
    if (a.requireAnotherOwner && owners.length === 1 && owners[0].userId === a.userId) {
      return { removed: false, deletedConversations: 0, blocked: "last_owner" };
    }
    const gone = await tx
      .delete(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, a.orgId), eq(organizationMembers.userId, a.userId)))
      .returning({ userId: organizationMembers.userId });
    // Rien à purger sans retrait effectif : un non-membre ne perd aucune conversation.
    if (gone.length === 0) return { removed: false, deletedConversations: 0 };
    const deletedConversations = await deleteUserConversationsInOrg(tx, { orgId: a.orgId, userId: a.userId });
    return { removed: true, deletedConversations };
  });
  if (result.removed) {
    // Plus d'accès aux canaux de chat de l'organisation, sockets comprises
    await removeUserFromOrgChannels(a.orgId, a.userId).catch((err) =>
      logger.error({ err }, "[leave-organization] Erreur retrait canaux chat")
    );
    await getHooks().lifecycle.onMembershipChanged(a.orgId);
  }
  return result;
}
