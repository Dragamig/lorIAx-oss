import { describe, it, expect, vi, beforeEach } from "vitest";

const st = vi.hoisted(() => ({
  user: null as null | { id: string; globalRole: string },
  reauthOk: true,
  orgId: "o1" as string | null,
  members: ["admin1", "t1"] as string[],
  targetRole: "editor" as string | null,
  unmanaged: [] as string[],
}));

vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: vi.fn(async () => st.user) }));
vi.mock("@/lib/auth/mfa/reauth", () => ({ verifyReauth: vi.fn(async () => st.reauthOk) }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => st.orgId) }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: vi.fn(async () => st.members) }));
vi.mock("@/lib/auth/mfa/admin", () => ({
  findUserRole: vi.fn(async () => st.targetRole),
  findUnmanagedOrgIds: vi.fn(async () => st.unmanaged),
}));
vi.mock("@/lib/auth/mfa/enroll-proof", () => ({
  issueAdminEnrollmentCode: vi.fn(async () => ({ code: "654321", expiresAt: new Date("2030-01-01T00:00:00Z") })),
}));
vi.mock("@/lib/audit/security-events", () => ({ auditSecurity: vi.fn() }));
vi.mock("@/lib/api/safe-error", () => ({
  safeErrorResponse: vi.fn(() => new Response(JSON.stringify({ error: "x" }), { status: 500 })),
}));

import { POST } from "./route";
import { issueAdminEnrollmentCode } from "@/lib/auth/mfa/enroll-proof";
import { auditSecurity } from "@/lib/audit/security-events";

const call = (body: unknown = { password: "pw" }, id = "t1") =>
  POST(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  st.user = { id: "admin1", globalRole: "admin" };
  st.reauthOk = true;
  st.orgId = "o1";
  st.members = ["admin1", "t1"];
  st.targetRole = "editor";
  st.unmanaged = [];
});

describe("POST /api/admin/users/[id]/mfa/enroll-code", () => {
  it("refuse sans session ou sans rôle admin", async () => {
    st.user = null;
    expect((await call()).status).toBe(403);
    st.user = { id: "u", globalRole: "editor" };
    expect((await call()).status).toBe(403);
    expect(issueAdminEnrollmentCode).not.toHaveBeenCalled();
  });

  it("exige la ré-authentification (reauth_required sans mot de passe, reauth_failed sinon)", async () => {
    st.reauthOk = false;
    const r1 = await call({});
    expect(r1.status).toBe(403);
    expect((await r1.json()).code).toBe("reauth_required");
    const r2 = await call({ password: "faux" });
    expect((await r2.json()).code).toBe("reauth_failed");
    expect(issueAdminEnrollmentCode).not.toHaveBeenCalled();
  });

  it("404 pour une cible hors organisation ou inconnue", async () => {
    expect((await call({ password: "pw" }, "autre")).status).toBe(404);
    st.targetRole = null;
    expect((await call()).status).toBe(404);
  });

  it("un admin ne sert pas un compte d'administration", async () => {
    st.targetRole = "super_admin";
    expect((await call()).status).toBe(403);
    st.targetRole = "admin";
    expect((await call()).status).toBe(403);
  });

  it("un admin ne sert pas une cible d'une organisation qu'il ne gère pas", async () => {
    st.unmanaged = ["o2"];
    expect((await call()).status).toBe(403);
    expect(issueAdminEnrollmentCode).not.toHaveBeenCalled();
  });

  it("un super_admin peut servir un compte d'administration", async () => {
    st.user = { id: "admin1", globalRole: "super_admin" };
    st.targetRole = "admin";
    st.unmanaged = ["o2"];
    const r = await call();
    expect(r.status).toBe(200);
    expect(issueAdminEnrollmentCode).toHaveBeenCalledWith("t1");
  });

  it("génère le code pour la cible, no-store, et journalise", async () => {
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(await r.json()).toEqual({ code: "654321", expiresAt: "2030-01-01T00:00:00.000Z" });
    expect(issueAdminEnrollmentCode).toHaveBeenCalledWith("t1");
    expect(auditSecurity).toHaveBeenCalledWith(
      "mfa_enroll_code_issued",
      expect.objectContaining({ userId: "t1", details: { actorId: "admin1" } }),
    );
  });
});
