/**
 * Administration MFA : réinitialisation des facteurs d'un utilisateur et état
 * MFA des membres de l'organisation.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  user: { id: "admin1", globalRole: "admin" } as { id: string; globalRole: string } | null,
  orgId: "org1" as string | null,
  members: ["target", "admin1"] as string[],
  targetRole: "viewer" as string | null,
  unmanagedOrgs: [] as string[],
  reauthOk: true,
}));
const reauth = vi.hoisted(() => ({ verifyReauth: vi.fn(async () => state.reauthOk) }));
const admin = vi.hoisted(() => ({
  findUserRole: vi.fn(async () => state.targetRole),
  findUnmanagedOrgIds: vi.fn(async () => state.unmanagedOrgs),
  resetUserMfa: vi.fn(async () => undefined),
  notifyMfaReset: vi.fn(async () => undefined),
  listMfaStatus: vi.fn(async (ids: string[]) => ids.map((id) => ({ userId: id, factorCount: 1 }))),
}));
const revoke = vi.hoisted(() => ({ revokeUserSessions: vi.fn(async () => undefined) }));

vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => state.user }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => state.orgId }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: async () => state.members }));
vi.mock("@/lib/auth/mfa/admin", () => admin);
vi.mock("@/lib/auth/revoke-sessions", () => revoke);
vi.mock("@/lib/auth/mfa/reauth", () => reauth);
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST as reset } from "@/app/api/admin/users/[id]/mfa/reset/route";
import { GET as status } from "@/app/api/admin/users/mfa-status/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = () => new NextRequest("http://x/api/admin/users/target/mfa/reset", { method: "POST", body: JSON.stringify({ password: "pw" }), headers: { "content-type": "application/json" } });

beforeEach(() => {
  state.user = { id: "admin1", globalRole: "admin" };
  state.orgId = "org1";
  state.members = ["target", "admin1"];
  state.targetRole = "viewer";
  state.unmanagedOrgs = [];
  state.reauthOk = true;
  admin.resetUserMfa.mockClear();
  admin.notifyMfaReset.mockClear();
  revoke.revokeUserSessions.mockClear();
});

describe("POST /api/admin/users/[id]/mfa/reset", () => {
  it("refuse un non-administrateur (403)", async () => {
    state.user = { id: "u", globalRole: "editor" };
    expect((await reset(req(), ctx("target"))).status).toBe(403);
    expect(admin.resetUserMfa).not.toHaveBeenCalled();
  });

  it("refuse sans session (403)", async () => {
    state.user = null;
    expect((await reset(req(), ctx("target"))).status).toBe(403);
  });

  it("répond 404 pour un utilisateur d'une autre organisation", async () => {
    state.members = ["someone-else"];
    expect((await reset(req(), ctx("target"))).status).toBe(404);
    expect(admin.resetUserMfa).not.toHaveBeenCalled();
  });

  it("répond 404 quand l'admin appelant n'est pas membre de l'organisation résolue", async () => {
    state.members = ["target"];
    expect((await reset(req(), ctx("target"))).status).toBe(404);
    expect(admin.resetUserMfa).not.toHaveBeenCalled();
    expect(revoke.revokeUserSessions).not.toHaveBeenCalled();
  });

  it("protège un super_admin contre un admin simple", async () => {
    state.targetRole = "super_admin";
    expect((await reset(req(), ctx("target"))).status).toBe(403);
    expect(admin.resetUserMfa).not.toHaveBeenCalled();
  });

  it("refuse à un admin de réinitialiser un autre admin (403)", async () => {
    state.targetRole = "admin";
    expect((await reset(req(), ctx("target"))).status).toBe(403);
    expect(admin.resetUserMfa).not.toHaveBeenCalled();
    expect(revoke.revokeUserSessions).not.toHaveBeenCalled();
  });

  it("autorise un super_admin à réinitialiser un admin", async () => {
    state.user = { id: "root", globalRole: "super_admin" };
    state.members = ["target"];
    state.targetRole = "admin";
    expect((await reset(req(), ctx("target"))).status).toBe(200);
  });

  it("refuse (403) quand la cible appartient à une autre organisation que l'appelant n'administre pas", async () => {
    state.unmanagedOrgs = ["orgB"];
    expect((await reset(req(), ctx("target"))).status).toBe(403);
    expect(admin.resetUserMfa).not.toHaveBeenCalled();
    expect(revoke.revokeUserSessions).not.toHaveBeenCalled();
  });

  it("un super_admin traverse la variante multi-organisation", async () => {
    state.user = { id: "root", globalRole: "super_admin" };
    state.members = ["target"];
    state.unmanagedOrgs = ["orgB"];
    expect((await reset(req(), ctx("target"))).status).toBe(200);
  });

  it("autorise un super_admin à réinitialiser un super_admin", async () => {
    state.user = { id: "root", globalRole: "super_admin" };
    state.members = ["target"];
    state.targetRole = "super_admin";
    expect((await reset(req(), ctx("target"))).status).toBe(200);
  });

  it("refuse sans ré-authentification fraîche (403 reauth_failed) et ne touche à rien", async () => {
    state.reauthOk = false;
    const res = await reset(req(), ctx("target"));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("reauth_failed");
    expect(admin.resetUserMfa).not.toHaveBeenCalled();
    expect(revoke.revokeUserSessions).not.toHaveBeenCalled();
    expect(admin.notifyMfaReset).not.toHaveBeenCalled();
  });

  it("sans mot de passe fourni : 403 reauth_required", async () => {
    state.reauthOk = false;
    const res = await reset(new NextRequest("http://x/api/admin/users/target/mfa/reset", { method: "POST" }), ctx("target"));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("reauth_required");
  });

  it("nominal : supprime facteurs et codes puis révoque les sessions", async () => {
    const res = await reset(req(), ctx("target"));
    expect(res.status).toBe(200);
    expect(admin.resetUserMfa).toHaveBeenCalledWith("target", "admin1");
    expect(revoke.revokeUserSessions).toHaveBeenCalledWith("target");
    expect(reauth.verifyReauth).toHaveBeenCalledWith("admin1", "pw", undefined);
    expect(admin.notifyMfaReset).toHaveBeenCalledWith("target");
  });
});

describe("GET /api/admin/users/mfa-status", () => {
  it("refuse un non-administrateur (403)", async () => {
    state.user = { id: "u", globalRole: "editor" };
    expect((await status()).status).toBe(403);
  });

  it("répond 404 quand l'admin appelant n'est pas membre de l'organisation résolue", async () => {
    state.members = ["target"];
    expect((await status()).status).toBe(404);
  });

  it("renvoie l'état des membres de l'organisation", async () => {
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      statuses: { target: { enabled: true, factorCount: 1 }, admin1: { enabled: true, factorCount: 1 } },
    });
  });
});
