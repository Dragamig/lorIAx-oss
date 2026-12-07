/**
 * Database connection strings per usage (ASVS V13.2.2, least privilege).
 *
 * - "app": runtime queries (DML only), DATABASE_URL.
 * - "migration": schema changes at startup and restore, MIGRATION_DATABASE_URL.
 * - "backup": pg_dump, BACKUP_DATABASE_URL (read-only role).
 *
 * Every dedicated variable falls back to DATABASE_URL, so an instance that only
 * sets DATABASE_URL keeps working unchanged.
 *
 * Pure module (no Next.js imports): also used by server.ts and scripts.
 */

import { readFileSync } from "node:fs";

export type DbUsage = "app" | "migration" | "backup";

type Env = Record<string, string | undefined>;

const DEDICATED_VARIABLE: Record<DbUsage, string | null> = {
  app: null,
  migration: "MIGRATION_DATABASE_URL",
  backup: "BACKUP_DATABASE_URL",
};

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Connection string for a usage, or undefined when nothing is configured. */
export function resolveDatabaseUrl(
  usage: DbUsage,
  env: Env = process.env,
): string | undefined {
  const dedicated = DEDICATED_VARIABLE[usage];
  return (dedicated ? nonEmpty(env[dedicated]) : undefined) ?? nonEmpty(env.DATABASE_URL);
}

/**
 * TLS towards PostgreSQL (ASVS V12.3.1), driven by DATABASE_SSLMODE:
 * - unset or "disable": no TLS option passed, an sslmode parameter in the
 *   URL still applies (default, compatible with the internal Docker network);
 * - "require": TLS without certificate check (encryption only);
 * - "verify-full": TLS with certificate and host name check, CA read from
 *   DATABASE_SSL_ROOT_CERT when set, otherwise the system store.
 */
export type DbSslMode = "disable" | "require" | "verify-full";

export interface DbSslOptions {
  rejectUnauthorized: boolean;
  ca?: string;
}

export function resolveDbSslMode(env: Env = process.env): DbSslMode {
  const raw = nonEmpty(env.DATABASE_SSLMODE)?.toLowerCase();
  if (!raw || raw === "disable") return "disable";
  if (raw === "require" || raw === "verify-full") return raw;
  throw new Error(
    `DATABASE_SSLMODE invalide "${raw}" : valeurs admises disable, require, verify-full`,
  );
}

export function resolveDbSsl(
  env: Env = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): DbSslOptions | undefined {
  const mode = resolveDbSslMode(env);
  if (mode === "disable") return undefined;
  if (mode === "require") return { rejectUnauthorized: false };
  const caPath = nonEmpty(env.DATABASE_SSL_ROOT_CERT);
  return { rejectUnauthorized: true, ...(caPath ? { ca: readFile(caPath) } : {}) };
}

/** pg Pool options for a usage: connection string plus TLS when configured. */
export function poolOptions(
  usage: DbUsage,
  env: Env = process.env,
): { connectionString: string | undefined; ssl?: DbSslOptions } {
  const ssl = resolveDbSsl(env);
  return { connectionString: resolveDatabaseUrl(usage, env), ...(ssl ? { ssl } : {}) };
}

/**
 * Environment for the libpq tools (pg_dump, pg_restore): same TLS policy,
 * passed through PGSSLMODE and PGSSLROOTCERT. Unset mode leaves the
 * environment untouched.
 */
export function pgToolEnv(env: Env = process.env): Env {
  const mode = resolveDbSslMode(env);
  if (mode === "disable") return { ...env };
  const caPath = nonEmpty(env.DATABASE_SSL_ROOT_CERT);
  return {
    ...env,
    PGSSLMODE: mode,
    ...(caPath ? { PGSSLROOTCERT: caPath } : mode === "verify-full" ? { PGSSLROOTCERT: "system" } : {}),
  };
}
