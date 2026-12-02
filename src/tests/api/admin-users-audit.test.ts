/**
 * V16.3.1 : changement de rôle et suppression d'utilisateur par un admin
 * sont journalisés avec l'acteur, la cible et l'ancien/nouveau rôle.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    update: vi.fn(() => self),
    set: vi.fn(() => self),
    where: vi.fn(() => self),
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    innerJoin: vi.fn(() => self),
    limit: vi.fn(async () => [{ globalRole: "viewer", name: "V", email: "v@x.test" }]),
    execute: vi.fn(async () => undefined),
    delete: vi.fn(() => self),
    transaction: async (fn: (tx: unknown) => Promise<void>) => fn(self),
  };
  return { db: self };
});
vi.mock("@/lib/auth", () => ({ clearAuthUserStateCache: vi.fn() }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => ({ id: "admin", globalRole: "super_admin" }) }));
vi.mock("@/lib/auth/rbac", () => ({ hasGlobalRole: () => true }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => "org" }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: async () => ["00000066-0000-4000-8000-000000000066"] }));
vi.mock("@/lib/databases/view-cleanup", () => ({ deletePersonalViewsOf: vi.fn() }));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/git/repository", () => ({ initRepository: vi.fn() }));
vi.mock("@/lib/calendar/auto-provision", () => ({ ensurePersonalCalendar: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const audit = vi.hoisted(() => ({ auditLog: vi.fn() }));
vi.mock("@/lib/audit/log", () => audit);

import { PATCH, DELETE } from "@/app/api/admin/users/route";

const req = (method: string, body: unknown) =>
  new NextRequest("http://x/api/admin/users", { method, body: JSON.stringify(body) });

beforeEach(() => audit.auditLog.mockClear());

describe("journalisation des actions d'administration", () => {
  it("changement de rôle : role_changed avec ancien et nouveau rôle", async () => {
    const res = await PATCH(req("PATCH", { id: "00000066-0000-4000-8000-000000000066", globalRole: "editor" }));
    expect(res.status).toBe(200);
    const call = audit.auditLog.mock.calls.find((c) => c[0] === "role_changed");
    expect(call?.[1]).toBe("admin");
    expect(call?.[2]).toMatchObject({ targetUserId: "00000066-0000-4000-8000-000000000066", oldRole: "viewer", newRole: "editor" });
  });

  it("suppression : user_deleted avec la cible", async () => {
    const res = await DELETE(req("DELETE", { id: "00000066-0000-4000-8000-000000000066" }));
    expect(res.status).toBe(200);
    const call = audit.auditLog.mock.calls.find((c) => c[0] === "user_deleted");
    expect(call?.[1]).toBe("admin");
    expect(call?.[2]).toMatchObject({ targetUserId: "00000066-0000-4000-8000-000000000066" });
  });
});
