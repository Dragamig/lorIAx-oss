import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { deleteExpiredConversationsBatch, listOrgsWithConversations } from "./store";
import { getHistoryRetention } from "./retention-settings";

const DEFAULT_BATCH = 200;

/** Réduit une erreur à son nom et son code : le message d'une erreur SQL porte requête et paramètres. */
export function safeErr(err: unknown): { errName: string; code?: string } {
  const e = err as { name?: unknown; code?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : undefined;
  return { errName: typeof e?.name === "string" ? e.name : "Error", ...(code ? { code } : {}) };
}

export type PurgeResult = { conversations: number; organizations: number; failedOrganizations: number };

/**
 * Supprime les conversations dont le dernier message dépasse le délai de leur organisation.
 * Par lots, une transaction par lot, sous verrou advisory ; ne croise jamais deux organisations.
 * Une erreur sur une organisation est comptée et journalisée sans contenu, les autres continuent.
 */
export async function purgeExpiredConversations(opts: { batchSize?: number } = {}): Promise<PurgeResult> {
  const limit = Math.max(1, Math.floor(opts.batchSize ?? DEFAULT_BATCH));
  const result: PurgeResult = { conversations: 0, organizations: 0, failedOrganizations: 0 };
  const orgIds = await listOrgsWithConversations();
  for (const orgId of orgIds) {
    try {
      const { retentionDays: days } = await getHistoryRetention(orgId);
      let lockedElsewhere = false;
      for (;;) {
        const n = await db.transaction(async (tx) => {
          const lock = await tx.execute(
            sql`select pg_try_advisory_xact_lock(hashtextextended('ai-conversations-purge', 0)) as locked`,
          );
          if (!(lock.rows[0] as { locked: boolean }).locked) return null;
          return deleteExpiredConversationsBatch(tx, { orgId, days, limit });
        });
        if (n === null) {
          lockedElsewhere = true;
          break;
        }
        result.conversations += n;
        if (n < limit) break;
      }
      if (lockedElsewhere) {
        logger.info(
          { skipped: true, conversations: result.conversations, organizations: result.organizations },
          "[Cinder] purge ignorée : verrou tenu ailleurs",
        );
        return result;
      }
      result.organizations += 1;
    } catch (err) {
      result.failedOrganizations += 1;
      logger.error(safeErr(err), "[Cinder] purge des conversations en échec pour une organisation");
    }
  }
  return result;
}

export function isConversationsPurgeDisabled(): boolean {
  return process.env.AI_CONVERSATIONS_PURGE === "off";
}

/** Enveloppe sûre pour le job planifié : n'échoue jamais, journalise des comptes seulement. */
export async function runConversationsPurgeJob(): Promise<void> {
  try {
    const res = await purgeExpiredConversations();
    if (res.conversations > 0 || res.failedOrganizations > 0) {
      logger.info(res, "[Cinder] purge des conversations terminée");
    }
  } catch (err) {
    logger.error(safeErr(err), "[Cinder] purge planifiée des conversations en échec");
  }
}
