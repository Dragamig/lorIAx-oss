import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { UIMessage } from "ai";
import { db } from "@/lib/db";
import {
  aiConversations,
  aiConversationMessages,
  type AiConversationRow,
  type AiMessageStatus,
} from "@/lib/db/schema-conversations";
import { aiProposals } from "@/lib/db/schema-ai-proposals";
import { LIST_MAX } from "./limits";

type Scope = { orgId: string; userId: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const own = (a: { id: string } & Scope) =>
  and(eq(aiConversations.id, a.id), eq(aiConversations.orgId, a.orgId), eq(aiConversations.userId, a.userId));

/** Propositions sans effet appliqué : supprimées avec la conversation ; les autres gardent leur ligne (SET NULL). */
export const DELETABLE_PROPOSAL_STATUSES = ["pending", "dismissed", "stale", "expired", "failed"] as const;

export async function createConversationWithMessage(args: {
  id: string;
  orgId: string;
  userId: string;
  title: string;
  message: { id: string; parts: UIMessage["parts"] };
}): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(aiConversations).values({
      id: args.id,
      orgId: args.orgId,
      userId: args.userId,
      title: args.title,
    });
    await tx.insert(aiConversationMessages).values({
      id: args.message.id,
      conversationId: args.id,
      role: "user",
      parts: args.message.parts,
      status: "complete",
    });
  });
}

export async function appendMessage(args: {
  conversationId: string;
  orgId: string;
  userId: string;
  id: string;
  role: "user" | "assistant";
  parts: UIMessage["parts"];
  status: AiMessageStatus;
}): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      const touched = await tx
        .update(aiConversations)
        .set({ lastMessageAt: new Date() })
        .where(own({ id: args.conversationId, orgId: args.orgId, userId: args.userId }))
        .returning({ id: aiConversations.id });
      if (touched.length === 0) return false;
      await tx.insert(aiConversationMessages).values({
        id: args.id,
        conversationId: args.conversationId,
        role: args.role,
        parts: args.parts,
        status: args.status,
      });
      return true;
    });
  } catch (e) {
    // Conversation supprimée pendant le flux (clé étrangère) : pas d'exception.
    if ((e as { code?: string }).code === "23503") return false;
    throw e;
  }
}

export async function getOwnConversation(a: { id: string } & Scope): Promise<AiConversationRow | null> {
  const [row] = await db.select().from(aiConversations).where(own(a)).limit(1);
  return row ?? null;
}

export async function loadMessages(a: { conversationId: string } & Scope): Promise<UIMessage[]> {
  const rows = await db
    .select({
      id: aiConversationMessages.id,
      role: aiConversationMessages.role,
      parts: aiConversationMessages.parts,
      status: aiConversationMessages.status,
    })
    .from(aiConversationMessages)
    .innerJoin(aiConversations, eq(aiConversations.id, aiConversationMessages.conversationId))
    .where(own({ id: a.conversationId, orgId: a.orgId, userId: a.userId }))
    .orderBy(aiConversationMessages.seq);
  return rows
    // Une réponse vide interrompue ou en erreur reste visible (Régénérer, Réessayer) ; seules les vides `complete` sont écartées.
    .filter((r) => Array.isArray(r.parts) && (r.parts.length > 0 || r.status !== "complete"))
    .map((r) => ({
      id: r.id,
      role: r.role,
      parts: r.parts as UIMessage["parts"],
      metadata: { status: r.status },
    }));
}

const escapeLike = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listConversations(
  a: Scope & { q?: string },
): Promise<Pick<AiConversationRow, "id" | "title" | "createdAt" | "lastMessageAt">[]> {
  const q = a.q?.trim();
  return db
    .select({
      id: aiConversations.id,
      title: aiConversations.title,
      createdAt: aiConversations.createdAt,
      lastMessageAt: aiConversations.lastMessageAt,
    })
    .from(aiConversations)
    .where(
      and(
        eq(aiConversations.orgId, a.orgId),
        eq(aiConversations.userId, a.userId),
        q ? sql`${aiConversations.title} ILIKE ${`%${escapeLike(q)}%`} ESCAPE '\\'` : undefined,
      ),
    )
    .orderBy(desc(aiConversations.lastMessageAt))
    .limit(LIST_MAX);
}

export async function renameConversation(a: { id: string; title: string } & Scope): Promise<boolean> {
  const rows = await db
    .update(aiConversations)
    .set({ title: a.title })
    .where(own(a))
    .returning({ id: aiConversations.id });
  return rows.length > 0;
}

export async function deleteConversation(a: { id: string } & Scope): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ id: aiConversations.id }).from(aiConversations).where(own(a)).limit(1);
    if (!row) return false;
    await tx
      .delete(aiProposals)
      .where(
        and(
          eq(aiProposals.conversationId, a.id),
          eq(aiProposals.orgId, a.orgId),
          eq(aiProposals.userId, a.userId),
          inArray(aiProposals.status, [...DELETABLE_PROPOSAL_STATUSES]),
        ),
      );
    const deleted = await tx.delete(aiConversations).where(own(a)).returning({ id: aiConversations.id });
    return deleted.length > 0;
  });
}

export async function deleteUserConversationsInOrg(tx: Tx, a: Scope): Promise<number> {
  const scope = and(eq(aiConversations.orgId, a.orgId), eq(aiConversations.userId, a.userId));
  const ids = tx
    .select({ id: aiConversations.id })
    .from(aiConversations)
    .where(scope);
  await tx
    .delete(aiProposals)
    .where(
      and(
        inArray(aiProposals.conversationId, ids),
        eq(aiProposals.orgId, a.orgId),
        eq(aiProposals.userId, a.userId),
        inArray(aiProposals.status, [...DELETABLE_PROPOSAL_STATUSES]),
      ),
    );
  const deleted = await tx.delete(aiConversations).where(scope).returning({ id: aiConversations.id });
  return deleted.length;
}

/** Organisations qui ont au moins une conversation. */
export async function listOrgsWithConversations(): Promise<string[]> {
  const rows = await db.selectDistinct({ orgId: aiConversations.orgId }).from(aiConversations);
  return rows.map((r) => r.orgId);
}

/**
 * Supprime au plus `limit` conversations de `orgId` dont le dernier message dépasse `days` jours.
 * Lignes verrouillées (SKIP LOCKED) : une conversation en cours d'écriture est reprise au passage suivant.
 * Mêmes règles de propositions qu'une suppression par l'utilisateur.
 */
export async function deleteExpiredConversationsBatch(
  tx: Tx,
  a: { orgId: string; days: number; limit: number },
): Promise<number> {
  const expired = and(
    eq(aiConversations.orgId, a.orgId),
    sql`${aiConversations.lastMessageAt} < now() - make_interval(days => ${a.days})`,
  );
  const picked = await tx
    .select({ id: aiConversations.id })
    .from(aiConversations)
    .where(expired)
    .limit(a.limit)
    .for("update", { skipLocked: true });
  if (picked.length === 0) return 0;
  const ids = picked.map((r) => r.id);
  await tx
    .delete(aiProposals)
    .where(
      and(
        inArray(aiProposals.conversationId, ids),
        eq(aiProposals.orgId, a.orgId),
        inArray(aiProposals.status, [...DELETABLE_PROPOSAL_STATUSES]),
      ),
    );
  const deleted = await tx
    .delete(aiConversations)
    .where(and(inArray(aiConversations.id, ids), expired))
    .returning({ id: aiConversations.id });
  return deleted.length;
}

export async function countUserConversationsInOrg(a: Scope): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiConversations)
    .where(and(eq(aiConversations.orgId, a.orgId), eq(aiConversations.userId, a.userId)));
  return row?.n ?? 0;
}

export async function linkProposalsToMessage(
  a: Scope & { conversationId: string; messageId: string; proposalIds: string[] },
): Promise<void> {
  if (a.proposalIds.length === 0) return;
  // Le message doit appartenir à une conversation du couple (org, user) ; sinon rien n'est lié.
  const [msg] = await db
    .select({ id: aiConversationMessages.id })
    .from(aiConversationMessages)
    .innerJoin(aiConversations, eq(aiConversations.id, aiConversationMessages.conversationId))
    .where(
      and(
        eq(aiConversationMessages.id, a.messageId),
        own({ id: a.conversationId, orgId: a.orgId, userId: a.userId }),
      ),
    )
    .limit(1);
  if (!msg) return;
  await db
    .update(aiProposals)
    .set({ conversationId: a.conversationId, messageId: a.messageId })
    .where(
      and(
        inArray(aiProposals.id, a.proposalIds),
        eq(aiProposals.orgId, a.orgId),
        eq(aiProposals.userId, a.userId),
      ),
    );
}
