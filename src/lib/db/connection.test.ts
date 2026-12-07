import { describe, expect, it } from "vitest";
import {
  pgToolEnv,
  poolOptions,
  resolveDatabaseUrl,
  resolveDbSsl,
  resolveDbSslMode,
} from "./connection";

const APP = "postgresql://loriax_app:a@pgbouncer:6432/loriax";
const MIG = "postgresql://loriax_migrator:m@postgres:5432/loriax";
const BAK = "postgresql://loriax_backup:b@postgres:5432/loriax";

describe("resolveDatabaseUrl", () => {
  it("falls back to DATABASE_URL for every usage when only it is set", () => {
    const env = { DATABASE_URL: APP };
    expect(resolveDatabaseUrl("app", env)).toBe(APP);
    expect(resolveDatabaseUrl("migration", env)).toBe(APP);
    expect(resolveDatabaseUrl("backup", env)).toBe(APP);
  });

  it("uses the dedicated variable of each usage", () => {
    const env = { DATABASE_URL: APP, MIGRATION_DATABASE_URL: MIG, BACKUP_DATABASE_URL: BAK };
    expect(resolveDatabaseUrl("app", env)).toBe(APP);
    expect(resolveDatabaseUrl("migration", env)).toBe(MIG);
    expect(resolveDatabaseUrl("backup", env)).toBe(BAK);
  });

  it("treats an empty dedicated variable as unset", () => {
    const env = { DATABASE_URL: APP, MIGRATION_DATABASE_URL: "  ", BACKUP_DATABASE_URL: "" };
    expect(resolveDatabaseUrl("migration", env)).toBe(APP);
    expect(resolveDatabaseUrl("backup", env)).toBe(APP);
  });

  it("never lets the application usage read a dedicated variable", () => {
    expect(resolveDatabaseUrl("app", { MIGRATION_DATABASE_URL: MIG })).toBeUndefined();
  });

  it("returns undefined when nothing is configured", () => {
    expect(resolveDatabaseUrl("backup", {})).toBeUndefined();
  });
});

describe("PostgreSQL TLS options", () => {
  const base = { DATABASE_URL: APP };

  it("passes no TLS option by default", () => {
    expect(resolveDbSslMode(base)).toBe("disable");
    expect(poolOptions("app", base)).toEqual({ connectionString: APP });
    expect(pgToolEnv(base).PGSSLMODE).toBeUndefined();
  });

  it("encrypts without certificate check in require mode", () => {
    const env = { ...base, DATABASE_SSLMODE: "require" };
    expect(poolOptions("app", env).ssl).toEqual({ rejectUnauthorized: false });
    expect(pgToolEnv(env).PGSSLMODE).toBe("require");
  });

  it("checks the certificate against the configured CA in verify-full mode", () => {
    const env = { ...base, DATABASE_SSLMODE: "VERIFY-FULL", DATABASE_SSL_ROOT_CERT: "/certs/ca.pem" };
    expect(resolveDbSsl(env, () => "CA")).toEqual({ rejectUnauthorized: true, ca: "CA" });
    expect(pgToolEnv(env)).toMatchObject({ PGSSLMODE: "verify-full", PGSSLROOTCERT: "/certs/ca.pem" });
  });

  it("falls back to the system store in verify-full mode without CA file", () => {
    const env = { ...base, DATABASE_SSLMODE: "verify-full" };
    expect(resolveDbSsl(env)).toEqual({ rejectUnauthorized: true });
    expect(pgToolEnv(env).PGSSLROOTCERT).toBe("system");
  });

  it("rejects an unknown mode instead of silently disabling TLS", () => {
    expect(() => resolveDbSslMode({ DATABASE_SSLMODE: "prefer" })).toThrow(/DATABASE_SSLMODE/);
  });
});
