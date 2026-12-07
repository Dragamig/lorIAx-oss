/**
 * ensureAuditLogsStructure : joue le fichier 0087 puis accorde l'exécution au rôle applicatif (base simulée).
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ queries: [] as string[], tablePresent: true, roleRows: [] as Array<{ grant_to: string }> }));
vi.mock("pg", () => {
  const client = {
    query: async (sql: string) => {
      h.queries.push(sql);
      if (sql.includes("to_regclass")) return { rows: [{ present: h.tablePresent }] };
      if (sql.includes("FROM pg_roles")) return { rows: h.roleRows };
      if (sql.includes("quote_ident")) return { rows: [{ q: '"loriax_app"' }] };
      return { rows: [] };
    },
    release: () => undefined,
  };
  class Pool {
    connect = async () => client;
    end = async () => undefined;
  }
  return { Pool };
});

import { ensureAuditLogsStructure, readAuditLogsSql } from "./migrate-audit-logs";

describe("ensureAuditLogsStructure", () => {
  beforeEach(() => {
    h.queries = [];
    h.tablePresent = true;
    h.roleRows = [];
  });
  it("sans table audit_logs : rien n'est joué", async () => {
    h.tablePresent = false;
    expect(await ensureAuditLogsStructure("postgres://x", "loriax")).toBeNull();
    expect(h.queries.some((q) => q.includes("audit_logs_purge"))).toBe(false);
  });
  it("joue 0087 en transaction puis accorde l'exécution au rôle applicatif distinct", async () => {
    h.roleRows = [{ grant_to: "loriax_app" }];
    const r = await ensureAuditLogsStructure("postgres://x", "loriax_app");
    expect(r).toEqual({ applied: true, granted: true });
    expect(h.queries).toContain("BEGIN");
    expect(h.queries).toContain(readAuditLogsSql());
    expect(h.queries).toContain("COMMIT");
    expect(h.queries).toContain('GRANT EXECUTE ON FUNCTION audit_logs_purge(integer, integer) TO "loriax_app"');
  });
  it("rôle applicatif absent ou identique au rôle courant : pas de GRANT", async () => {
    const r = await ensureAuditLogsStructure("postgres://x", "loriax");
    expect(r).toEqual({ applied: true, granted: false });
    expect(h.queries.some((q) => q.startsWith("GRANT"))).toBe(false);
  });
});
