import { and, inArray, isNotNull, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { aiUsageLogs } from "@/lib/db/schema";
import logger from "@/lib/logger";

/** Corps de requête et de réponse : effacés après 30 jours (`AI_USAGE_BODY_RETENTION_DAYS`, 0 = illimité). */
export const AI_USAGE_BODY_DEFAULT_DAYS = 30;
/** Lignes de consommation (jetons, coût) : supprimées après 365 jours (`AI_USAGE_LOG_RETENTION_DAYS`, 0 = illimité). */
export const AI_USAGE_ROW_DEFAULT_DAYS = 365;
/** Lots bornés (relecture 6, I7) : une transaction courte par lot, jamais de `RETURNING` sur toute la table. */
export const AI_USAGE_PURGE_BATCH = 5_000;
export const AI_USAGE_PURGE_MAX_BATCHES = 40;
/** Plancher : une valeur plus basse est ramenée à 7 jours. */
export const AI_USAGE_MIN_DAYS = 7;

/** Jours de rétention d'une variable d'environnement : défaut si absente ou invalide, null si 0, plancher 7. */
export function retentionDays(raw: string | undefined, fallback: number): number | null {
  const v = raw?.trim();
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) return fallback;
  if (n === 0) return null;
  return Math.max(n, AI_USAGE_MIN_DAYS);
}

export interface AiUsagePurgeResult {
  bodiesCleared: number;
  rowsDeleted: number;
}

/** Purge de `ai_usage_logs` (ASVS V14.2.2) : corps vidés d'abord, lignes supprimées ensuite. */
export async function purgeAiUsageLogs(now = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<AiUsagePurgeResult> {
  const bodyDays = retentionDays(env.AI_USAGE_BODY_RETENTION_DAYS, AI_USAGE_BODY_DEFAULT_DAYS);
  const rowDays = retentionDays(env.AI_USAGE_LOG_RETENTION_DAYS, AI_USAGE_ROW_DEFAULT_DAYS);
  const result: AiUsagePurgeResult = { bodiesCleared: 0, rowsDeleted: 0 };

  if (bodyDays !== null) {
    const cutoff = new Date(now.getTime() - bodyDays * 24 * 3_600_000);
    const hasBody = or(isNotNull(aiUsageLogs.requestBody), isNotNull(aiUsageLogs.responseBody));
    for (let i = 0; i < AI_USAGE_PURGE_MAX_BATCHES; i++) {
      const ids = await db
        .select({ id: aiUsageLogs.id })
        .from(aiUsageLogs)
        .where(and(lt(aiUsageLogs.createdAt, cutoff), hasBody))
        .limit(AI_USAGE_PURGE_BATCH);
      if (ids.length === 0) break;
      await db
        .update(aiUsageLogs)
        .set({ requestBody: null, responseBody: null })
        .where(inArray(aiUsageLogs.id, ids.map((r) => r.id)));
      result.bodiesCleared += ids.length;
      if (ids.length < AI_USAGE_PURGE_BATCH) break;
    }
  }
  if (rowDays !== null) {
    const cutoff = new Date(now.getTime() - rowDays * 24 * 3_600_000);
    for (let i = 0; i < AI_USAGE_PURGE_MAX_BATCHES; i++) {
      const ids = await db
        .select({ id: aiUsageLogs.id })
        .from(aiUsageLogs)
        .where(lt(aiUsageLogs.createdAt, cutoff))
        .limit(AI_USAGE_PURGE_BATCH);
      if (ids.length === 0) break;
      await db.delete(aiUsageLogs).where(inArray(aiUsageLogs.id, ids.map((r) => r.id)));
      result.rowsDeleted += ids.length;
      if (ids.length < AI_USAGE_PURGE_BATCH) break;
    }
  }
  if (result.bodiesCleared > 0 || result.rowsDeleted > 0) {
    logger.info({ event: "ai_usage_purge", ...result }, "[ai-usage-purge] corps vidés et lignes supprimées");
  }
  return result;
}
