/**
 * V6.4.1 : la création d'un compte par un admin ne transmet jamais de mot de
 * passe. Secret aléatoire, mustResetPassword=true, lien d'activation 24 h.
 */
import { createHash } from "crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  inserts: [] as { table: unknown; values: Record<string, unknown> }[],
  emailOk: true,
}));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    insert: vi.fn((table: unknown) => ({
      values: (v: Record<string, unknown>) => {
        state.inserts.push({ table, values: v });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const p: any = Promise.resolve(undefined);
        p.returning = async () => [{ id: "new-user", name: v.name, email: v.email, globalRole: v.globalRole, createdAt: new Date() }];
        p.onConflictDoNothing = async () => undefined;
        return p;
      },
    })),
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(async () => []),
    update: vi.fn(() => ({ set: () => ({ where: async () => undefined }) })),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(self),
  };
  return { db: self };
});
vi.mock("@/lib/auth", () => ({ clearAuthUserStateCache: vi.fn() }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => ({ id: "admin", globalRole: "super_admin" }) }));
vi.mock("@/lib/auth/rbac", () => ({ hasGlobalRole: () => true }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => "org" }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: async () => [] }));
vi.mock("@/lib/databases/view-cleanup", () => ({ deletePersonalViewsOf: vi.fn() }));
vi.mock("@/lib/modules/hooks", () => ({
  getHooks: () => ({ usage: { checkUsersLimit: async () => ({ exceeded: false }) } }),
}));
const sendEmail = vi.hoisted(() => vi.fn());
const capState = vi.hoisted(() => ({ full: false }));
vi.mock("@/lib/org/add-member", async () => {
  const { organizationMembers } = await import("@/lib/db/schema-org");
  class OrgFullError extends Error {}
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const addMemberInTx = async (tx: any, a: { orgId: string; userId: string; role: string }) => {
    if (capState.full) return { ok: false as const, reason: "org-full" as const };
    await tx.insert(organizationMembers).values({ organizationId: a.orgId, userId: a.userId, role: a.role }).onConflictDoNothing();
    return { ok: true as const };
  };
  return { OrgFullError, resolvePlanCap: async () => null, addMemberInTx, addMemberWithinCap: async () => ({ ok: true as const }) };
});
vi.mock("@/lib/email/send", () => ({ sendEmail }));
vi.mock("@/lib/git/repository", () => ({ initRepository: vi.fn() }));
vi.mock("@/lib/calendar/auto-provision", () => ({ ensurePersonalCalendar: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST } from "@/app/api/admin/users/route";
import { users, passwordResetTokens } from "@/lib/db/schema";

const req = (body: unknown) =>
  new NextRequest("http://x/api/admin/users", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  state.inserts = [];
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
});

describe("création d'utilisateur par un admin", () => {
  it("refuse un mot de passe fourni par le client (champ inconnu, 400)", async () => {
    const res = await POST(req({ name: "Ada", email: "ada@x.fr", password: "Secret-123456", globalRole: "editor" }));
    expect(res.status).toBe(400);
  });
  it("sans mot de passe : mustResetPassword=true, jeton 24 h, rien de secret dans la réponse", async () => {
    const res = await POST(req({ name: "Ada", email: "ada@x.fr", globalRole: "editor" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("Secret-123456");
    expect(body.user.passwordHash).toBeUndefined();
    expect(body.activationUrl).toBeUndefined();
    expect(body.emailSent).toBe(true);

    const u = state.inserts.find((i) => i.table === users)!;
    expect(u.values.mustResetPassword).toBe(true);
    expect(u.values.passwordHash).toBeTruthy();
    const t = state.inserts.find((i) => i.table === passwordResetTokens)!;
    expect(t.values.userId).toBe("new-user");
    const ttl = (t.values.expiresAt as Date).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(23 * 3600_000);
    expect(ttl).toBeLessThanOrEqual(24 * 3600_000);
    expect(sendEmail.mock.calls[0][0].text).not.toContain("Secret-123456");
  });

  it("nom et email suffisent (plus de mot de passe requis)", async () => {
    const res = await POST(req({ name: "Bob", email: "bob@x.fr" }));
    expect(res.status).toBe(201);
  });

  it("SMTP absent : le lien d'activation est renvoyé une seule fois, jamais le mot de passe", async () => {
    sendEmail.mockResolvedValue({ success: false });
    const res = await POST(req({ name: "Cy", email: "cy@x.fr" }));
    const body = await res.json();
    expect(body.emailSent).toBe(false);
    expect(body.activationUrl).toMatch(/\/reset-password\?token=[0-9a-f]{64}$/);
    const t = state.inserts.find((i) => i.table === passwordResetTokens)!;
    const raw = (body.activationUrl as string).split("token=")[1];
    expect(t.values.token).toBeUndefined();
    expect(t.values.tokenHash).toBe(createHash("sha256").update(raw).digest("hex"));
  });

  it("plafond d'utilisateurs atteint sous verrou : 403 et aucun courriel d'activation", async () => {
    capState.full = true;
    try {
      const res = await POST(req({ name: "Dan", email: "dan@x.fr" }));
      expect(res.status).toBe(403);
      expect(sendEmail).not.toHaveBeenCalled();
    } finally {
      capState.full = false;
    }
  });
});
