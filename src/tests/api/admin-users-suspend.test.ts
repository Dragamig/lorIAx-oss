/** Item 23 : suspension de compte via PATCH admin/users et revoke-sessions admin. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const T = "00000066-0000-4000-8000-000000000066";
const C = "00000055-0000-4000-8000-000000000055";
const state = vi.hoisted(() => ({
  caller: { id: "00000055-0000-4000-8000-000000000055", globalRole: "admin" } as { id: string; globalRole: string },
  members: [] as string[],
  targetRole: "viewer",
  superAdmins: [] as { id: string }[],
  sets: [] as Record<string, unknown>[],
  unmanaged: [] as string[],
}));
const rev = vi.hoisted(() => ({ revokeUserSessions: vi.fn(async () => undefined), revokeUserApiKeys: vi.fn(async () => undefined) }));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    update: vi.fn(() => self),
    set: vi.fn((v: Record<string, unknown>) => (state.sets.push(v), self)),
    where: vi.fn(() => self),
    select: vi.fn((cols: Record<string, unknown>) => ((self._cols = cols), self)),
    from: vi.fn(() => self),
    limit: vi.fn(async () =>
      self._cols && "id" in self._cols ? state.superAdmins : [{ globalRole: state.targetRole }],
    ),
  };
  return { db: self };
});
vi.mock("@/lib/auth", () => ({ clearAuthUserStateCache: vi.fn() }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => state.caller }));
vi.mock("@/lib/auth/revoke-sessions", () => rev);
vi.mock("@/lib/auth/mfa/admin", () => ({
  findUserRole: async () => state.targetRole,
  findUnmanagedOrgIds: async () => state.unmanaged,
}));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => "org" }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: async () => state.members }));
vi.mock("@/lib/databases/view-cleanup", () => ({ deletePersonalViewsOf: vi.fn() }));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/git/repository", () => ({ initRepository: vi.fn() }));
vi.mock("@/lib/calendar/auto-provision", () => ({ ensurePersonalCalendar: vi.fn() }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/audit/log", () => ({ auditLog: vi.fn() }));

import { PATCH } from "@/app/api/admin/users/route";
import { POST as revokeSessions } from "@/app/api/admin/users/[id]/revoke-sessions/route";

const req = (body: unknown) => new NextRequest("http://x/api/admin/users", { method: "PATCH", body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const rreq = () => new NextRequest("http://x/api/admin/users/t/revoke-sessions", { method: "POST" });

beforeEach(() => {
  state.caller = { id: C, globalRole: "admin" };
  state.members = [C, T];
  state.targetRole = "viewer";
  state.superAdmins = [{ id: T }, { id: C }];
  state.sets = [];
  state.unmanaged = [];
  rev.revokeUserSessions.mockClear();
  rev.revokeUserApiKeys.mockClear();
});

describe("PATCH suspended", () => {
  it("suspendre pose suspendedAt, révoque sessions et clés d'API", async () => {
    expect((await PATCH(req({ id: T, suspended: true }))).status).toBe(200);
    expect(state.sets[0].suspendedAt).toBeInstanceOf(Date);
    expect(rev.revokeUserSessions).toHaveBeenCalledWith(T);
    expect(rev.revokeUserApiKeys).toHaveBeenCalledWith(T);
  });
  it("réactiver remet suspendedAt à null sans révoquer", async () => {
    expect((await PATCH(req({ id: T, suspended: false }))).status).toBe(200);
    expect(state.sets[0].suspendedAt).toBeNull();
    expect(rev.revokeUserSessions).not.toHaveBeenCalled();
  });
  it("un admin ne suspend pas un autre admin (rang)", async () => {
    state.targetRole = "admin";
    expect((await PATCH(req({ id: T, suspended: true }))).status).toBe(403);
    expect(state.sets).toHaveLength(0);
  });
  it("on ne se suspend pas soi-même", async () => {
    expect((await PATCH(req({ id: C, suspended: true }))).status).toBe(403);
    expect(state.sets).toHaveLength(0);
  });
  it("le dernier super_admin n'est pas suspendable", async () => {
    state.caller = { id: C, globalRole: "super_admin" };
    state.targetRole = "super_admin";
    state.superAdmins = [{ id: T }];
    expect((await PATCH(req({ id: T, suspended: true }))).status).toBe(409);
    expect(state.sets).toHaveLength(0);
  });
  it("cible hors organisation : 404", async () => {
    state.members = [C];
    expect((await PATCH(req({ id: T, suspended: true }))).status).toBe(404);
  });
});

describe("POST /api/admin/users/[id]/revoke-sessions", () => {
  it("non-administrateur : 403", async () => {
    state.caller = { id: "x", globalRole: "editor" };
    expect((await revokeSessions(rreq(), ctx(T))).status).toBe(403);
    expect(rev.revokeUserSessions).not.toHaveBeenCalled();
  });
  it("cible hors organisation : 404", async () => {
    state.members = [C];
    expect((await revokeSessions(rreq(), ctx(T))).status).toBe(404);
  });
  it("admin visant un admin : 403", async () => {
    state.targetRole = "admin";
    expect((await revokeSessions(rreq(), ctx(T))).status).toBe(403);
  });
  it("cible d'une organisation non administrée : 403", async () => {
    state.unmanaged = ["o2"];
    expect((await revokeSessions(rreq(), ctx(T))).status).toBe(403);
  });
  it("cas nominal : sessions révoquées", async () => {
    expect((await revokeSessions(rreq(), ctx(T))).status).toBe(200);
    expect(rev.revokeUserSessions).toHaveBeenCalledWith(T);
  });
  it("super_admin peut viser un admin", async () => {
    state.caller = { id: C, globalRole: "super_admin" };
    state.targetRole = "admin";
    expect((await revokeSessions(rreq(), ctx(T))).status).toBe(200);
  });
});
