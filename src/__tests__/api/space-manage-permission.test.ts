import { describe, it, expect, vi, beforeEach } from "vitest";

const updateReturning = vi.fn(async () => [{ id: "s1", name: "Nouveau" }]);
vi.mock("@/lib/db", () => ({
  db: { update: () => ({ set: () => ({ where: () => ({ returning: updateReturning }) }) }) },
}));
vi.mock("@/lib/db/schema", () => ({ spaces: {}, documents: {} }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn() }));
const sessionUser = vi.fn();
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: () => sessionUser() }));
vi.mock("@/lib/org/scoped-space", () => ({
  getSpaceBySlugForRequest: vi.fn(async () => ({ id: "s1", slug: "s", ownerUserId: "owner", organizationId: "org1" })),
}));
const permission = vi.fn();
vi.mock("@/lib/auth/check-access", () => ({
  checkSpaceReadAccess: vi.fn(),
  getSpacePermission: (...a: unknown[]) => permission(...a),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));

import { PATCH } from "@/app/api/spaces/[slug]/route";

const patch = () =>
  PATCH(
    new Request("http://x/api/spaces/s", {
      method: "PATCH",
      body: JSON.stringify({ name: "Nouveau" }),
      headers: { "content-type": "application/json" },
    }) as never,
    { params: Promise.resolve({ slug: "s" }) },
  );

describe("PATCH /api/spaces/[slug] : gestion réservée à la permission admin de l'espace", () => {
  beforeEach(() => {
    permission.mockReset();
    updateReturning.mockClear();
  });

  it("refuse un admin global sans permission admin sur l'espace (organisation dont il n'est pas membre)", async () => {
    sessionUser.mockResolvedValue({ id: "a1", globalRole: "admin" });
    permission.mockResolvedValue(null);
    const res = await patch();
    expect(res.status).toBe(403);
    expect(permission).toHaveBeenCalledWith("a1", "s1");
    expect(updateReturning).not.toHaveBeenCalled();
  });

  it("refuse un éditeur de l'espace", async () => {
    sessionUser.mockResolvedValue({ id: "u1", globalRole: "editor" });
    permission.mockResolvedValue("editor");
    expect((await patch()).status).toBe(403);
  });

  it("accepte une permission admin, y compris accordée à une équipe", async () => {
    sessionUser.mockResolvedValue({ id: "u2", globalRole: "viewer" });
    permission.mockResolvedValue("admin");
    expect((await patch()).status).toBe(200);
    expect(updateReturning).toHaveBeenCalledTimes(1);
  });
});
