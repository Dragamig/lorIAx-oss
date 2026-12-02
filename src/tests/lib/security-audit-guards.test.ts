/**
 * V16.3.2 : les refus des gardes centralisés sont journalisés (access_denied).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    innerJoin: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(async () => [{ id: "space-1", organizationId: "org-1" }]),
  };
  return { db: self };
});
const h = vi.hoisted(() => ({ user: null as null | { id: string; globalRole: string }, perm: null as string | null }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => h.user }));
vi.mock("@/lib/auth/check-access", () => ({ getSpacePermission: async () => h.perm }));
vi.mock("@/lib/org/resolve-request-org", () => ({
  resolveRequestOrg: async () => ({ orgId: "org-1", orgSlug: "default" }),
  hasOrgMembershipRow: async () => true,
}));
const audit = vi.hoisted(() => ({ auditLog: vi.fn() }));
vi.mock("@/lib/audit/log", () => audit);
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { requireOrgScoped, OrgScopeError } from "@/lib/auth/require-org-scoped";
import { NextRequest } from "next/server";

const req = () => new NextRequest("http://x/api/y", { headers: { "x-org-slug": "default", "user-agent": "ua" } });

beforeEach(() => {
  audit.auditLog.mockClear();
  h.user = null;
  h.perm = null;
});

describe("gardes centralisés", () => {
  it("403 (permission insuffisante) : access_denied avec l'utilisateur et la raison", async () => {
    h.user = { id: "u1", globalRole: "viewer" };
    h.perm = "viewer";
    await expect(
      requireOrgScoped({ resource: { type: "space", id: "space-1" }, minPermission: "editor" }, req()),
    ).rejects.toBeInstanceOf(OrgScopeError);
    const call = audit.auditLog.mock.calls.find((c) => c[0] === "access_denied");
    expect(call?.[1]).toBe("u1");
    expect(call?.[2]).toMatchObject({ result: "denied", status: 403, reason: "permission-denied" });
  });

  it("401 (sans session) : access_denied sans utilisateur", async () => {
    await expect(requireOrgScoped({}, req())).rejects.toBeInstanceOf(OrgScopeError);
    const call = audit.auditLog.mock.calls.find((c) => c[0] === "access_denied");
    expect(call?.[1]).toBeNull();
    expect(call?.[2]).toMatchObject({ status: 401 });
  });
});
