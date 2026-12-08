import { Cron } from "croner";
import { z } from "zod";
import { db } from "@/lib/db";
import { systemSettings, backupJobs } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { runBackupAsync } from "./runner";

import logger from "@/lib/logger";
interface ScheduleConfig {
  clientCron: string;
  technicalCron: string;
  enabled: boolean;
}

const ScheduleConfigSchema = z.object({
  clientCron: z.string(),
  technicalCron: z.string(),
  enabled: z.boolean(),
});

let clientJob: Cron | null = null;
let technicalJob: Cron | null = null;

async function triggerScheduledBackup(type: "client" | "technical") {
  try {
    const [job] = await db
      .insert(backupJobs)
      .values({ type, status: "running", triggeredBy: null })
      .returning();

    runBackupAsync(job.id, type).catch((err) => {
      logger.error({ err, jobId: job.id }, "[backup-scheduler] Erreur job");
    });

    logger.info({ type, jobId: job.id }, "[backup-scheduler] Sauvegarde lancée");
  } catch (err) {
    logger.error({ err, type }, "[backup-scheduler] Impossible de lancer la sauvegarde");
  }
}

export async function initBackupScheduler() {
  try {
    const [row] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, "backup_schedule"));

    if (!row?.value) return;

    const config = ScheduleConfigSchema.parse(row.value);
    if (!config.enabled) return;

    if (config.clientCron) {
      clientJob = new Cron(config.clientCron, () => triggerScheduledBackup("client"));
      logger.info({ cron: config.clientCron }, "[backup-scheduler] Client planifié");
    }

    if (config.technicalCron) {
      technicalJob = new Cron(config.technicalCron, () => triggerScheduledBackup("technical"));
      logger.info({ cron: config.technicalCron }, "[backup-scheduler] Technique planifié");
    }
  } catch (err) {
    logger.error({ err }, "[backup-scheduler] Erreur d'initialisation:");
  }
}

export async function reloadBackupScheduler() {
  clientJob?.stop();
  clientJob = null;
  technicalJob?.stop();
  technicalJob = null;
  await initBackupScheduler();
}
