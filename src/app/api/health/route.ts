import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual, createHash } from "node:crypto";
import { db } from "@/lib/db";
import { sql } from "drizzle-orm";
import { S3Client, HeadBucketCommand } from "@aws-sdk/client-s3";

export const dynamic = "force-dynamic";

/**
 * Le détail (base, stockage, latences) n'est servi qu'avec l'en-tête
 * `x-health-token` égal à HEALTH_DETAIL_TOKEN (comparaison en temps constant).
 * Variable absente ou vide : le détail n'est jamais servi.
 */
export function hasHealthDetailAccess(req: Pick<NextRequest, "headers">): boolean {
  const expected = process.env.HEALTH_DETAIL_TOKEN;
  if (!expected) return false;
  const given = req.headers.get("x-health-token");
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  const checks: Record<string, { status: string; latency?: number }> = {};
  let healthy = true;

  // Check PostgreSQL
  try {
    const start = Date.now();
    await db.execute(sql`SELECT 1`);
    checks.database = { status: "ok", latency: Date.now() - start };
  } catch {
    checks.database = { status: "error" };
    healthy = false;
  }

  // Check S3 storage (Garage / MinIO / AWS S3)
  try {
    const start = Date.now();
    // Validate required S3 configuration
    if (!process.env.S3_ENDPOINT || !process.env.S3_PORT) {
      throw new Error(
        `Missing S3 configuration: S3_ENDPOINT=${process.env.S3_ENDPOINT}, S3_PORT=${process.env.S3_PORT}`
      );
    }
    const s3 = new S3Client({
      endpoint: `http${process.env.S3_USE_SSL?.toLowerCase().trim() === "true" ? "s" : ""}://${process.env.S3_ENDPOINT}:${process.env.S3_PORT}`,
      region: process.env.S3_REGION || "garage",
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY!,
        secretAccessKey: process.env.S3_SECRET_KEY!,
      },
      forcePathStyle: true,
    });
    await s3.send(
      new HeadBucketCommand({ Bucket: process.env.S3_BUCKET || "loriax-files" })
    );
    checks.storage = { status: "ok", latency: Date.now() - start };
  } catch {
    checks.storage = { status: "error" };
    healthy = false;
  }

  const body: Record<string, unknown> = {
    status: healthy ? "healthy" : "degraded",
    version: process.env.APP_VERSION || process.env.npm_package_version || "dev",
  };
  if (hasHealthDetailAccess(req)) {
    body.timestamp = new Date().toISOString();
    body.checks = checks;
  }
  return NextResponse.json(body, { status: healthy ? 200 : 503 });
}
