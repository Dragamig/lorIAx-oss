/**
 * Orchestration d'un tick des automatisations planifiées (Spec 1 §5).
 * Appelée chaque minute par le croner de server.ts. Réutilise le scheduler
 * croner déjà présent (pas de nouvelle dépendance) ; l'anti-doublon multi-pod
 * est déjà assuré par les verrous advisory de l'executor (tickCron/tickDate).
 */
import { tickCron, tickDateAutomations } from "@/lib/automations/executor";
import { withTimeout } from "@/lib/automations/with-timeout";
import { MAILING_STEP_TIMEOUT_MS } from "@/lib/mailing/timeouts";

import logger from "@/lib/logger";
/** La purge de rétention Tally n'a pas besoin de tourner chaque minute. */
export const TALLY_PURGE_EVERY_MS = 10 * 60_000;
let lastTallyPurge = 0;
/** Purge des sessions d'authentification expirées ou révoquées (ASVS R16). */
export const AUTH_SESSIONS_PURGE_EVERY_MS = 60 * 60_000;
let lastAuthSessionsPurge = 0;
/** Purge de rétention de `audit_logs` (ASVS R20), vérifiée toutes les heures, quotidienne en pratique. */
export const AUDIT_LOG_PURGE_EVERY_MS = 6 * 60 * 60_000;
let lastAuditLogPurge = 0;
/** Purge de `ai_usage_logs` (ASVS V14.2.2), même cadence que `audit_logs`. */
export const AI_USAGE_PURGE_EVERY_MS = 6 * 60 * 60_000;
let lastAiUsagePurge = 0;

/** Tick cron, date, Tally : chaque étape bornée, erreurs absorbées (ne throw jamais). */
export async function automationSchedulerTick(): Promise<void> {
  try {
    await withTimeout("automations-cron", () => tickCron());
  } catch (err) {
    logger.error({ err }, "[automations-cron] Erreur:");
  }
  try {
    await withTimeout("automations-date", () => tickDateAutomations());
  } catch (err) {
    logger.error({ err }, "[automations-date] Erreur:");
  }
  try {
    await withTimeout("tally-import", async () => {
      const { failStaleTallyImports } = await import("@/lib/integrations/tally/import-runner");
      await failStaleTallyImports();
    });
  } catch (err) {
    logger.error({ err }, "[tally-import] Erreur:");
  }
  try {
    const now = Date.now();
    if (now - lastTallyPurge >= TALLY_PURGE_EVERY_MS) {
      lastTallyPurge = now;
      await withTimeout("tally-purge", async () => {
        const { purgeTallyImportData } = await import("@/lib/integrations/tally/import-items");
        await purgeTallyImportData();
      });
    }
  } catch (err) {
    logger.error({ err }, "[tally-purge] Erreur:");
  }
  try {
    const now = Date.now();
    if (now - lastAuthSessionsPurge >= AUTH_SESSIONS_PURGE_EVERY_MS) {
      lastAuthSessionsPurge = now;
      await withTimeout("auth-sessions-purge", async () => {
        const { purgeAuthSessions } = await import("@/lib/auth/purge-sessions");
        await purgeAuthSessions();
      });
    }
  } catch (err) {
    logger.error({ err }, "[auth-sessions-purge] Erreur:");
  }
  try {
    const now = Date.now();
    if (now - lastAuditLogPurge >= AUDIT_LOG_PURGE_EVERY_MS) {
      lastAuditLogPurge = now;
      await withTimeout("audit-log-purge", async () => {
        const { purgeAuditLogs } = await import("@/lib/audit/purge");
        await purgeAuditLogs();
      });
    }
  } catch (err) {
    logger.error({ err }, "[audit-log-purge] Erreur:");
  }
  try {
    const now = Date.now();
    if (now - lastAiUsagePurge >= AI_USAGE_PURGE_EVERY_MS) {
      lastAiUsagePurge = now;
      await withTimeout("ai-usage-purge", async () => {
        const { purgeAiUsageLogs } = await import("@/lib/ai/usage-purge");
        await purgeAiUsageLogs();
      });
    }
  } catch (err) {
    logger.error({ err }, "[ai-usage-purge] Erreur:");
  }
}

/**
 * Tick de l'outbox mailing, sur sa propre Cron : indépendant des étapes d'automatisme.
 * Reprend aussi les mails `scheduled` échus (après redémarrage) via claimDue.
 */
export async function mailingSchedulerTick(): Promise<void> {
  try {
    await withTimeout("mailing-tick", async () => {
      const { mailingTick } = await import("@/lib/mailing/tick");
      await mailingTick();
    }, MAILING_STEP_TIMEOUT_MS);
  } catch (err) {
    logger.error({ err }, "[mailing-tick] Erreur:");
  }
}
