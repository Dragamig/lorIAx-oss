import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";
import { auditLogs } from "@/lib/db/schema";

const sql = readFileSync(path.join(process.cwd(), "src/lib/db/migrations/0087_audit_logs_structure.sql"), "utf8");
const code = sql
  .split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n");

describe("migration 0087 : audit_logs structuré", () => {
  const cols = getTableConfig(auditLogs).columns;
  it("schema.ts déclare outcome et request_id, nullables", () => {
    for (const name of ["outcome", "request_id"]) {
      const c = cols.find((x) => x.name === name)!;
      expect(c).toBeDefined();
      expect(c.notNull).toBe(false);
      expect(code).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${name}\\b`));
    }
  });
  it("idempotente : index et fonction recréables", () => {
    expect(code).toContain("CREATE INDEX IF NOT EXISTS audit_logs_request_id_idx");
    expect(code).toContain("CREATE OR REPLACE FUNCTION audit_logs_purge");
    expect(getTableConfig(auditLogs).indexes.map((i) => i.config.name)).toContain("audit_logs_request_id_idx");
  });
  it("la fonction de purge est SECURITY DEFINER, à chemin de recherche figé, plancher de 365 jours en base", () => {
    expect(code).toMatch(/SECURITY DEFINER/);
    expect(code).toMatch(/SET search_path = public, pg_temp/);
    expect(code).toMatch(/min_retention_days CONSTANT integer := 365/);
    expect(code).toMatch(/GREATEST\(COALESCE\(retention_days, min_retention_days\), min_retention_days\)/);
    expect(code).toMatch(/make_interval\(days => effective_days\)/);
    expect(code).not.toMatch(/make_interval\(days => retention_days\)/);
    expect(code).toMatch(/REVOKE ALL ON FUNCTION audit_logs_purge/);
  });
});
