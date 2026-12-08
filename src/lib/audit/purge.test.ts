import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ results: [] as Array<number | Error>, calls: 0 }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    delete: () => ({ where: async () => undefined }),
    execute: async () => {
      h.calls++;
      const r = h.results.shift() ?? 0;
      if (r instanceof Error) throw r;
      return { rows: [{ removed: r }] };
    },
  },
}));
vi.mock("@/lib/db/schema", () => ({ auditLogs: { id: "id", createdAt: "createdAt" } }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { AUDIT_LOG_PURGE_BATCH, auditLogRetentionDays, purgeAuditLogs } from "./purge";

const env = (v?: string) => ({ AUDIT_LOG_RETENTION_DAYS: v }) as unknown as NodeJS.ProcessEnv;

describe("rétention de audit_logs", () => {
  beforeEach(() => {
    h.results = [];
    h.calls = 0;
  });
  it("365 jours par défaut, plancher 365, 0 = illimité, valeur invalide = défaut", () => {
    expect(auditLogRetentionDays(env())).toBe(365);
    expect(auditLogRetentionDays(env("90"))).toBe(365);
    expect(auditLogRetentionDays(env("400"))).toBe(400);
    expect(auditLogRetentionDays(env("5"))).toBe(365);
    expect(auditLogRetentionDays(env("0"))).toBeNull();
    expect(auditLogRetentionDays(env("abc"))).toBe(365);
    expect(auditLogRetentionDays(env("-3"))).toBe(365);
  });
  it("ne fait rien quand la rétention est désactivée", async () => {
    expect(await purgeAuditLogs(new Date(), env("0"))).toBe(0);
    expect(h.calls).toBe(0);
  });
  it("enchaîne les lots tant qu'ils sont pleins", async () => {
    h.results = [AUDIT_LOG_PURGE_BATCH, 12];
    expect(await purgeAuditLogs(new Date(), env())).toBe(AUDIT_LOG_PURGE_BATCH + 12);
    expect(h.calls).toBe(2);
  });
  it.each([["42883"], ["42501"]])("code %s (fonction absente ou non exécutable) : repli sur DELETE sans lever", async (code) => {
    h.results = [Object.assign(new Error("x"), { code })];
    await expect(purgeAuditLogs(new Date(), env())).resolves.toBe(0);
    expect(h.calls).toBe(1);
  });
  it("propage une erreur de base autre que fonction absente", async () => {
    h.results = [new Error("connexion perdue")];
    await expect(purgeAuditLogs(new Date(), env())).rejects.toThrow("connexion perdue");
  });
});
