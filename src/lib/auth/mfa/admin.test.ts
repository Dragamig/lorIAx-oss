/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de requêtes Drizzle chaînables */
/** Réinitialisation MFA par un admin : l'événement est journalisé. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const audit = vi.hoisted(() => ({ auditSecurity: vi.fn() }));
vi.mock("@/lib/audit/security-events", () => audit);
vi.mock("@/lib/db", () => {
  const p: any = { where: () => Promise.resolve([]) };
  return { db: { delete: vi.fn(() => p) } };
});

import { resetUserMfa } from "./admin";

beforeEach(() => audit.auditSecurity.mockClear());

describe("resetUserMfa", () => {
  it("journalise mfa_reset_by_admin avec la cible et l'acteur", async () => {
    await resetUserMfa("cible", "admin1");
    expect(audit.auditSecurity).toHaveBeenCalledWith("mfa_reset_by_admin", {
      userId: "cible",
      result: "success",
      details: { actorId: "admin1" },
    });
  });
});
