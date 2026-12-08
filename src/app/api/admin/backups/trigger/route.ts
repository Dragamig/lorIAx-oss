import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole, INSTANCE_ADMIN_ONLY_MESSAGE } from "@/lib/auth/rbac";
import { db } from "@/lib/db";
import { backupJobs } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { runBackupAsync } from "@/lib/backup/runner";
import { auditLog } from "@/lib/audit/log";
import { getClientIp } from "@/lib/rate-limit";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";

import logger from "@/lib/logger";
const triggerSchema = z.object({ type: z.enum(["client", "technical", "full"]) }).strict();

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  // Portée instance : déclencher une sauvegarde produit un dump PostgreSQL de
  // toutes les organisations et le pousse vers le stockage S3 de l'instance
  // (audit du 2026-08-19, AZ-07).
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json(
      { error: INSTANCE_ADMIN_ONLY_MESSAGE },
      { status: 403 }
    );
  }

  const parsed = await parseJson(request, triggerSchema);
  if (!parsed.ok) return parsed.response;
  const type = parsed.data.type;

  if (!type || !["client", "technical", "full"].includes(type)) {
    return NextResponse.json(
      { error: "Type de sauvegarde invalide" },
      { status: 400 }
    );
  }

  // Check no job of same type is already running
  const [existing] = await db
    .select()
    .from(backupJobs)
    .where(and(eq(backupJobs.type, type), eq(backupJobs.status, "running")))
    .limit(1);

  if (existing) {
    return NextResponse.json(
      { error: "Une sauvegarde de ce type est déjà en cours" },
      { status: 409 }
    );
  }

  // Create job
  const [job] = await db
    .insert(backupJobs)
    .values({
      type,
      status: "running",
      triggeredBy: user.id,
    })
    .returning();

  // Fire and forget
  runBackupAsync(job.id, type).catch((err) => {
    logger.error({ err, jobId: job.id }, "[backup] Erreur inattendue pour le job");
  });

  auditLog("backup.trigger", user.id, { type, jobId: job.id }, getClientIp(request));

  return NextResponse.json({ jobId: job.id }, { status: 202 });
}
