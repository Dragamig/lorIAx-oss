import { inArray, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import logger from "@/lib/logger";

/**
 * Rétention par défaut de `audit_logs` : 365 jours. Un an couvre un cycle annuel
 * d'investigation et d'audit, reste dans l'ordre de grandeur de la conservation de
 * traces de sécurité admise par la CNIL (6 à 12 mois pour les journaux d'accès) et borne
 * la croissance de la table. Configurable : `AUDIT_LOG_RETENTION_DAYS`.
 */
export const AUDIT_LOG_DEFAULT_RETENTION_DAYS = 365;
/**
 * Plancher : une valeur plus basse est ramenée à 365 jours. Même constante dans la fonction SQL
 * `audit_logs_purge` (migration 0087), qui l'impose côté base quel que soit l'argument.
 */
export const AUDIT_LOG_MIN_RETENTION_DAYS = 365;
export const AUDIT_LOG_PURGE_BATCH = 5_000;
export const AUDIT_LOG_PURGE_MAX_BATCHES = 40;

/**
 * Nombre de jours de rétention. `AUDIT_LOG_RETENTION_DAYS=0` désactive la purge
 * (conservation illimitée) ; une valeur invalide donne le défaut ; une valeur
 * inférieure au plancher (365) est relevée au plancher.
 */
export function auditLogRetentionDays(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.AUDIT_LOG_RETENTION_DAYS?.trim();
  if (raw === undefined || raw === "") return AUDIT_LOG_DEFAULT_RETENTION_DAYS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return AUDIT_LOG_DEFAULT_RETENTION_DAYS;
  if (n === 0) return null;
  return Math.max(n, AUDIT_LOG_MIN_RETENTION_DAYS);
}

/** 42883 : fonction absente (0087 non jouée) ; 42501 : fonction présente mais exécution non accordée au rôle applicatif. */
function isFunctionUnavailable(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  const code = e?.code ?? e?.cause?.code;
  return code === "42883" || code === "42501";
}

/**
 * Supprime les lignes de `audit_logs` plus anciennes que la rétention, par lots bornés.
 * Utilise la fonction SQL `audit_logs_purge` (migration 0087, SECURITY DEFINER) pour que
 * l'application n'ait pas besoin du droit DELETE sur la table ; si la fonction n'existe pas
 * encore, repli sur un DELETE par lots. Retourne le nombre de lignes supprimées.
 */
export async function purgeAuditLogs(now = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const days = auditLogRetentionDays(env);
  if (days === null) return 0;
  let total = 0;
  let useFunction = true;
  for (let i = 0; i < AUDIT_LOG_PURGE_MAX_BATCHES; i++) {
    let removed: number;
    if (useFunction) {
      try {
        const res = await db.execute(
          sql`SELECT audit_logs_purge(${days}::integer, ${AUDIT_LOG_PURGE_BATCH}::integer) AS removed`,
        );
        removed = Number((res.rows[0] as { removed?: number | string } | undefined)?.removed ?? 0);
      } catch (err) {
        if (!isFunctionUnavailable(err)) throw err;
        useFunction = false;
        logger.warn("[audit-purge] fonction audit_logs_purge absente ou non exécutable (migration 0087, GRANT EXECUTE), repli sur DELETE");
        continue;
      }
    } else {
      const cutoff = new Date(now.getTime() - days * 24 * 3_600_000);
      const rows = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(lt(auditLogs.createdAt, cutoff))
        .limit(AUDIT_LOG_PURGE_BATCH);
      if (rows.length === 0) break;
      await db.delete(auditLogs).where(inArray(auditLogs.id, rows.map((r) => r.id)));
      removed = rows.length;
    }
    total += removed;
    if (removed < AUDIT_LOG_PURGE_BATCH) break;
  }
  if (total > 0) logger.info({ event: "audit_purge", removed: total, retentionDays: days }, "[audit-purge] %d lignes supprimées", total);
  return total;
}
