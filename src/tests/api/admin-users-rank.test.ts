/** R10 / L2-1 : rang et appartenance sur PATCH et DELETE /api/admin/users. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const T = "00000066-0000-4000-8000-000000000066";
const C = "00000055-0000-4000-8000-000000000055";
const OTHER = "00000077-0000-4000-8000-000000000077";
const state = vi.hoisted(() => ({
  caller: { id: "00000055-0000-4000-8000-000000000055", globalRole: "admin" } as { id: string; globalRole: string },
  members: [] as string[],
  targetRole: "viewer",
  superAdmins: [] as { id: string }[],
  updates: 0,
  unmanaged: [] as string[],
}));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    update: vi.fn(() => { state.updates++; return self; }),
    set: vi.fn(() => self),
    where: vi.fn(() => self),
    select: vi.fn((cols: Record<string, unknown>) => { self._cols = cols; return self; }),
    from: vi.fn(() => self),
    limit: vi.fn(async () =>
      self._cols && "email" in self._cols
        ? [{ globalRole: state.targetRole, name: "V", email: "v@x.test" }]
        : self._cols && "id" in self._cols
          ? state.superAdmins
          : [{ globalRole: state.targetRole }],
    ),
    execute: vi.fn(async () => undefined),
    delete: vi.fn(() => self),
    transaction: async (fn: (tx: unknown) => Promise<void>) => fn(self),
  };
  return { db: self };
});
vi.mock("@/lib/auth", () => ({ clearAuthUserStateCache: vi.fn() }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => state.caller }));
vi.mock("@/lib/auth/mfa/admin", () => ({ findUnmanagedOrgIds: async () => state.unmanaged }));
vi.mock("@/lib/auth/revoke-sessions", () => ({ revokeUserSessions: vi.fn(), revokeUserApiKeys: vi.fn() }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => "org" }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: async () => state.members }));
vi.mock("@/lib/databases/view-cleanup", () => ({ deletePersonalViewsOf: vi.fn() }));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/git/repository", () => ({ initRepository: vi.fn() }));
vi.mock("@/lib/calendar/auto-provision", () => ({ ensurePersonalCalendar: vi.fn() }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/audit/log", () => ({ auditLog: vi.fn() }));

import { PATCH, DELETE } from "@/app/api/admin/users/route";

const req = (method: string, body: unknown) =>
  new NextRequest("http://x/api/admin/users", { method, body: JSON.stringify(body) });

beforeEach(() => {
  state.caller = { id: C, globalRole: "admin" };
  state.members = [C, T];
  state.targetRole = "viewer";
  state.superAdmins = [{ id: T }, { id: C }];
  state.updates = 0;
  state.unmanaged = [];
});

describe("PATCH rang et appartenance", () => {
  it("admin ne peut pas rétrograder un super_admin", async () => {
    state.targetRole = "super_admin";
    const res = await PATCH(req("PATCH", { id: T, globalRole: "viewer" }));
    expect(res.status).toBe(403);
    expect(state.updates).toBe(0);
  });
  it("admin ne peut pas modifier un autre admin", async () => {
    state.targetRole = "admin";
    expect((await PATCH(req("PATCH", { id: T, name: "x" }))).status).toBe(403);
  });
  it("cible d'une autre organisation : 404", async () => {
    expect((await PATCH(req("PATCH", { id: OTHER, name: "x" }))).status).toBe(404);
    expect(state.updates).toBe(0);
  });
  it("admin ne peut pas attribuer un rang supérieur au sien", async () => {
    state.caller = { id: C, globalRole: "editor" };
    // editor n'a pas accès admin : 403 d'office
    expect((await PATCH(req("PATCH", { id: T, globalRole: "admin" }))).status).toBe(403);
  });
  it("admin peut promouvoir un viewer en editor", async () => {
    expect((await PATCH(req("PATCH", { id: T, globalRole: "editor" }))).status).toBe(200);
  });
  it("admin ne peut pas changer son propre rôle", async () => {
    state.targetRole = "admin";
    expect((await PATCH(req("PATCH", { id: C, globalRole: "viewer" }))).status).toBe(403);
  });
  it("admin peut modifier son propre nom", async () => {
    state.targetRole = "admin";
    expect((await PATCH(req("PATCH", { id: C, name: "Moi" }))).status).toBe(200);
  });
  it("super_admin peut rétrograder un autre super_admin s'il en reste un", async () => {
    state.caller = { id: C, globalRole: "super_admin" };
    state.targetRole = "super_admin";
    expect((await PATCH(req("PATCH", { id: T, globalRole: "admin" }))).status).toBe(200);
  });
  it("le dernier super_admin ne peut pas être rétrogradé", async () => {
    state.caller = { id: C, globalRole: "super_admin" };
    state.targetRole = "super_admin";
    state.superAdmins = [{ id: T }];
    expect((await PATCH(req("PATCH", { id: T, globalRole: "admin" }))).status).toBe(409);
    expect(state.updates).toBe(0);
  });
});

describe("DELETE", () => {
  it("le dernier super_admin ne peut pas être supprimé", async () => {
    state.caller = { id: C, globalRole: "super_admin" };
    state.targetRole = "super_admin";
    state.superAdmins = [{ id: T }];
    expect((await DELETE(req("DELETE", { id: T }))).status).toBe(409);
  });
  it("cible d'une autre organisation : 404", async () => {
    state.caller = { id: C, globalRole: "super_admin" };
    expect((await DELETE(req("DELETE", { id: OTHER }))).status).toBe(404);
  });
  it("admin ne peut pas supprimer (super_admin requis)", async () => {
    expect((await DELETE(req("DELETE", { id: T }))).status).toBe(403);
  });
});

describe("B1 : cible partagée avec une organisation non gérée", () => {
  const B = ["org-b"];
  it("refuse la promotion d'un membre partagé avec B (403, aucune écriture)", async () => {
    state.unmanaged = B;
    expect((await PATCH(req("PATCH", { id: T, globalRole: "admin" }))).status).toBe(403);
    expect(state.updates).toBe(0);
  });
  it("refuse la suspension d'un compte partagé", async () => {
    state.unmanaged = B;
    expect((await PATCH(req("PATCH", { id: T, suspended: true }))).status).toBe(403);
    expect(state.updates).toBe(0);
  });
  it("refuse capacités et nom d'un compte partagé", async () => {
    state.unmanaged = B;
    expect((await PATCH(req("PATCH", { id: T, capabilities: ["facility_manager"] }))).status).toBe(403);
    expect((await PATCH(req("PATCH", { id: T, name: "x" }))).status).toBe(403);
    expect(state.updates).toBe(0);
  });
  it("laisse un super_admin d'instance modifier un compte partagé", async () => {
    state.unmanaged = B;
    state.caller = { id: C, globalRole: "super_admin" };
    expect((await PATCH(req("PATCH", { id: T, globalRole: "admin" }))).status).toBe(200);
  });
  it("laisse l'admin changer son propre nom même membre simple ailleurs", async () => {
    state.unmanaged = B;
    expect((await PATCH(req("PATCH", { id: C, name: "Moi" }))).status).toBe(200);
  });
  it("sans organisation non gérée, la modification passe", async () => {
    expect((await PATCH(req("PATCH", { id: T, globalRole: "editor" }))).status).toBe(200);
  });
  it("DELETE reste réservé au super_admin d'instance (admin d'org refusé)", async () => {
    state.unmanaged = B;
    expect((await DELETE(req("DELETE", { id: T }))).status).toBe(403);
    expect(state.updates).toBe(0);
  });
});
