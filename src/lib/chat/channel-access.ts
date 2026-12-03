import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { chatChannels, chatChannelMembers } from "@/lib/db/schema-chat";
import { organizationMembers } from "@/lib/db/schema-org";
import { spaces, spacePermissions, teamMembers } from "@/lib/db/schema";
import { getSpacePermission } from "@/lib/auth/check-access";
import logger from "@/lib/logger";

/**
 * L'appartenance réelle (organisation, équipe, espace) est la source de vérité
 * de l'accès à un canal. La ligne chat_channel_members n'est qu'un index de
 * lecture : elle ne suffit jamais seule (item 45, F2).
 */

type Evictor = (userId: string, channelIds: string[]) => void;

const EVICTOR_KEY = "__loriaxChatEvictor";
type GlobalWithEvictor = typeof globalThis & { [EVICTOR_KEY]?: Evictor };

/** Le serveur de chat s'enregistre ici ; partagé via globalThis (Next et server.ts ont des instances de module distinctes). */
export function registerChatEvictor(fn: Evictor): void {
  (globalThis as GlobalWithEvictor)[EVICTOR_KEY] = fn;
}

function evict(userId: string, channelIds: string[]): void {
  if (channelIds.length === 0) return;
  try {
    (globalThis as GlobalWithEvictor)[EVICTOR_KEY]?.(userId, channelIds);
  } catch (err) {
    logger.error({ err }, "[channel-access] Erreur expulsion sockets");
  }
}

interface ChannelRow {
  type: string;
  teamId: string | null;
  spaceId: string | null;
  organizationId: string;
}

/** Droit réel sur le canal, indépendamment de la ligne chat_channel_members. */
async function isEntitled(userId: string, ch: ChannelRow): Promise<boolean> {
  const [org] = await db
    .select({ userId: organizationMembers.userId })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.organizationId, ch.organizationId), eq(organizationMembers.userId, userId)))
    .limit(1);
  if (!org) return false;

  if (ch.type === "team") {
    if (!ch.teamId) return false;
    const [row] = await db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, ch.teamId), eq(teamMembers.userId, userId)))
      .limit(1);
    return !!row;
  }

  if (ch.type === "space") {
    if (!ch.spaceId) return false;
    // Permission d'espace : un seul calcul (équipe, équipe propriétaire, espace
    // d'organisation, dispense admin bornée), jamais recalculé à la main.
    return (await getSpacePermission(userId, ch.spaceId)) !== null;
  }

  return true;
}

/**
 * Membre du canal ET toujours en droit d'y accéder (organisation, équipe ou
 * espace). `orgId` restreint au canal d'une organisation donnée.
 */
export async function canAccessChannel(
  userId: string,
  channelId: string,
  orgId?: string
): Promise<boolean> {
  const conditions = [eq(chatChannelMembers.channelId, channelId), eq(chatChannelMembers.userId, userId)];
  if (orgId) conditions.push(eq(chatChannels.organizationId, orgId));
  const [ch] = await db
    .select({
      type: chatChannels.type,
      teamId: chatChannels.teamId,
      spaceId: chatChannels.spaceId,
      organizationId: chatChannels.organizationId,
    })
    .from(chatChannelMembers)
    .innerJoin(chatChannels, eq(chatChannels.id, chatChannelMembers.channelId))
    .where(and(...conditions))
    .limit(1);
  if (!ch) return false;
  return isEntitled(userId, ch);
}

async function removeRows(userId: string, channelIds: string[]): Promise<void> {
  if (channelIds.length === 0) return;
  await db
    .delete(chatChannelMembers)
    .where(and(eq(chatChannelMembers.userId, userId), inArray(chatChannelMembers.channelId, channelIds)));
  evict(userId, channelIds);
}

/** Retire un utilisateur du canal d'une équipe et des canaux des espaces qu'il n'atteint plus. */
export async function removeUserFromTeamChannels(teamId: string, userId: string): Promise<void> {
  const teamChannels = await db
    .select({ id: chatChannels.id })
    .from(chatChannels)
    .where(and(eq(chatChannels.type, "team"), eq(chatChannels.teamId, teamId)));
  await removeRows(userId, teamChannels.map((c) => c.id));

  // Espaces ouverts à l'équipe : l'accès peut disparaître avec l'équipe.
  const teamSpaces = await db
    .select({ spaceId: spacePermissions.spaceId })
    .from(spacePermissions)
    .where(eq(spacePermissions.teamId, teamId));
  for (const { spaceId } of teamSpaces) await pruneSpaceChannels(spaceId);

  // Espaces dont l'équipe est PROPRIÉTAIRE : l'accès implicite disparaît aussi.
  const ownedSpaces = await db
    .select({ id: spaces.id })
    .from(spaces)
    .where(eq(spaces.ownerTeamId, teamId));
  for (const { id } of ownedSpaces) await pruneSpaceChannels(id);
}

/** Revalide les membres du canal d'un espace et retire ceux qui n'y ont plus droit. */
export async function pruneSpaceChannels(spaceId: string): Promise<void> {
  const channels = await db
    .select({
      id: chatChannels.id,
      type: chatChannels.type,
      teamId: chatChannels.teamId,
      spaceId: chatChannels.spaceId,
      organizationId: chatChannels.organizationId,
    })
    .from(chatChannels)
    .where(and(eq(chatChannels.type, "space"), eq(chatChannels.spaceId, spaceId)));
  for (const ch of channels) {
    const members = await db
      .select({ userId: chatChannelMembers.userId })
      .from(chatChannelMembers)
      .where(eq(chatChannelMembers.channelId, ch.id));
    for (const { userId } of members) {
      if (!(await isEntitled(userId, ch))) await removeRows(userId, [ch.id]);
    }
  }
}

/** Départ ou exclusion d'organisation : retire l'utilisateur de tous les canaux de cette organisation. */
export async function removeUserFromOrgChannels(orgId: string, userId: string): Promise<void> {
  const rows = await db
    .select({ channelId: chatChannelMembers.channelId })
    .from(chatChannelMembers)
    .innerJoin(chatChannels, eq(chatChannels.id, chatChannelMembers.channelId))
    .where(and(eq(chatChannelMembers.userId, userId), eq(chatChannels.organizationId, orgId)));
  await removeRows(userId, rows.map((r) => r.channelId));
}
