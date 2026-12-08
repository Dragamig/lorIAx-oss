import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole, INSTANCE_ADMIN_ONLY_MESSAGE } from "@/lib/auth/rbac";
import { db } from "@/lib/db";
import { backupJobs, users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { createBackupS3Client } from "@/lib/backup/s3-backup";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { spawn } from "child_process";
import { createWriteStream, chmodSync, rmSync, mkdtempSync, writeFileSync } from "fs";
import { filterRestoreToc } from "@/lib/backup/restore-toc";
import { tmpdir } from "os";
import { join } from "path";
import { hashPassword, verifyPassword } from "@/lib/auth/password-hash";
import { auditLog } from "@/lib/audit/log";
import { getClientIp } from "@/lib/rate-limit";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import { pgToolEnv, resolveDatabaseUrl } from "@/lib/db/connection";
import { getRestoreLimiter } from "@/lib/concurrency/task-limiter";

import logger from "@/lib/logger";
const restoreSchema = z
  .object({ jobId: z.string().uuid(), confirmPassword: z.string().min(1).max(1000) })
  .strict();

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  // Portée instance : une restauration écrase la base entière, donc les
  // données de toutes les organisations, pas seulement celles de l'appelant
  // (audit du 2026-08-19, AZ-07).
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json(
      { error: INSTANCE_ADMIN_ONLY_MESSAGE },
      { status: 403 }
    );
  }

  const parsedBody = await parseJson(request, restoreSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { jobId, confirmPassword } = parsedBody.data;

  if (!jobId || !confirmPassword) {
    return NextResponse.json(
      { error: "Identifiant de sauvegarde et mot de passe requis" },
      { status: 400 }
    );
  }

  // Verify password
  const [dbUser] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  if (!dbUser?.passwordHash) {
    return NextResponse.json({ error: "Utilisateur non trouvé" }, { status: 400 });
  }

  const isValid = await verifyPassword(confirmPassword, dbUser.passwordHash);
  if (!isValid) {
    return NextResponse.json({ error: "Mot de passe incorrect" }, { status: 403 });
  }

  // Get backup job
  const [job] = await db
    .select()
    .from(backupJobs)
    .where(eq(backupJobs.id, jobId))
    .limit(1);

  if (!job || job.status !== "completed" || !job.s3Key) {
    return NextResponse.json(
      { error: "Sauvegarde introuvable ou non disponible" },
      { status: 404 }
    );
  }

  const s3 = await createBackupS3Client();
  if (!s3) {
    return NextResponse.json(
      { error: "Configuration S3 manquante" },
      { status: 500 }
    );
  }

  // One restore at a time: pg_restore --clean on concurrent runs would
  // interleave drops and loads (ASVS V15.2.2).
  const releaseRestore = getRestoreLimiter().tryAcquire();
  if (!releaseRestore) {
    return NextResponse.json(
      { error: "Une restauration est déjà en cours, réessayer à la fin de celle-ci" },
      { status: 409 }
    );
  }

  // Create isolated temp directory with restricted permissions (0o700: rwx------)
  let tempDir: string;
  try {
    tempDir = mkdtempSync(join(tmpdir(), "loriax-restore-"));
    chmodSync(tempDir, 0o700);
  } catch (err) {
    releaseRestore();
    return safeErrorResponse(err, { context: "backup-restore" });
  }
  const tmpFile = join(tempDir, `${job.id}.dump`);

  try {
    // Download dump from S3
    const response = await s3.client.send(
      new GetObjectCommand({
        Bucket: job.s3Bucket || s3.bucket,
        Key: job.s3Key,
      })
    );

    if (!response.Body) {
      throw new Error("Fichier de sauvegarde vide");
    }

    // Stream to temp file
    const nodeStream = response.Body as Readable;
    const writeStream = createWriteStream(tmpFile);
    await pipeline(nodeStream, writeStream);

    // Run pg_restore
    // pg_restore --clean drops and recreates objects: migration role.
    const databaseUrl = resolveDatabaseUrl("migration");
    if (!databaseUrl) {
      throw new Error("DATABASE_URL non définie");
    }

    // Une sauvegarde de 1.204.x contient la table attachments, retirée du
    // schéma : ses entrées sont écartées de la liste de restauration.
    const listing = spawn("pg_restore", ["-l", tmpFile], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let toc = "";
    listing.stdout.on("data", (chunk: Buffer) => {
      toc += chunk.toString();
    });
    const listCode = await new Promise<number>((resolve, reject) => {
      listing.on("close", resolve);
      listing.on("error", reject);
    });
    if (listCode !== 0) {
      throw new Error(`pg_restore -l a échoué (code ${listCode})`);
    }
    const { list, ignored } = filterRestoreToc(toc);
    if (ignored.length > 0) {
      logger.warn(
        { jobId: job.id, ignoredCount: ignored.length },
        "[backup.restore] entrées de tables retirées ignorées",
      );
    }
    const listFile = join(tempDir, "restore.list");
    writeFileSync(listFile, list, { mode: 0o600 });

    const pgRestore = spawn("pg_restore", [
      "-Fc",
      "--clean",
      "--if-exists",
      "-L",
      listFile,
      `--dbname=${databaseUrl}`,
      tmpFile,
    ], {
      stdio: ["ignore", "pipe", "pipe"],
      env: pgToolEnv() as NodeJS.ProcessEnv,
    });

    let stderr = "";
    pgRestore.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 10000) stderr += chunk.toString();
    });

    const exitCode = await new Promise<number>((resolve, reject) => {
      pgRestore.on("close", resolve);
      pgRestore.on("error", reject);
    });

    // pg_restore returns 0 on success, 1 on warnings (non-fatal), 2+ on errors
    if (exitCode >= 2) {
      throw new Error(`pg_restore a échoué (code ${exitCode}): ${stderr.slice(0, 500)}`);
    }

    auditLog(
      "backup.restore",
      user.id,
      { jobId: job.id, type: job.type, s3Key: job.s3Key },
      getClientIp(request)
    );

    return NextResponse.json({
      success: true,
      warnings: exitCode === 1 ? stderr.slice(0, 500) : undefined,
    });
  } catch (err) {
    return safeErrorResponse(err, { context: "backup-restore" });
  } finally {
    releaseRestore();
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}
