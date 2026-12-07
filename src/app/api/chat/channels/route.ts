import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { chatChannels, chatChannelMembers } from "@/lib/db/schema-chat";
import { and, eq, sql } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth/get-user";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import { canAccessChannel } from "@/lib/chat/channel-access";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const orgId = await getRequestOrgId(user);
  if (!orgId) return NextResponse.json([]);

  const rows = await db
    .select({
      id: chatChannels.id,
      type: chatChannels.type,
      name: chatChannels.name,
      teamId: chatChannels.teamId,
      spaceId: chatChannels.spaceId,
      lastReadAt: chatChannelMembers.lastReadAt,
      unreadCount: sql<number>`
        (SELECT COUNT(*) FROM chat_messages m
         WHERE m.channel_id = ${chatChannels.id}
           AND m.created_at > COALESCE(${chatChannelMembers.lastReadAt}, '-infinity'::timestamptz)
           AND m.deleted_at IS NULL)::int
      `,
    })
    .from(chatChannelMembers)
    .innerJoin(chatChannels, eq(chatChannelMembers.channelId, chatChannels.id))
    .where(and(eq(chatChannelMembers.userId, user.id), eq(chatChannels.organizationId, orgId)))
    .orderBy(chatChannels.type, chatChannels.name);

  // Appartenance réelle : une ligne de canal périmée ne liste rien (R9)
  const checks = await Promise.all(rows.map((r) => canAccessChannel(user.id, r.id, orgId)));
  return NextResponse.json(rows.filter((_, i) => checks[i]));
}
