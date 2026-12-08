import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { db } from "@/lib/db";
import { poolOptions, resolveDatabaseUrl } from "./connection";

/**
 * Connection for the few schema changes made at runtime (pgvector column and
 * HNSW index of the embedding tables, whose dimension is chosen by the
 * administrator). Uses the migration role so the application role keeps DML
 * only (ASVS V13.2.2). Without MIGRATION_DATABASE_URL, reuses the main pool.
 */
let ddlDb: typeof db | null = null;

export function getDdlDb(): typeof db {
  if (ddlDb) return ddlDb;
  const migrationUrl = resolveDatabaseUrl("migration");
  if (!migrationUrl || migrationUrl === resolveDatabaseUrl("app")) {
    ddlDb = db;
  } else {
    ddlDb = drizzle(new Pool({ ...poolOptions("migration"), max: 2, idleTimeoutMillis: 30_000 })) as unknown as typeof db;
  }
  return ddlDb;
}
