import { describe, it, expect, vi, beforeEach } from "vitest";

const membership = vi.fn();
vi.mock("@/lib/org/resolve-request-org", () => ({
  hasOrgMembershipRow: (...a: unknown[]) => membership(...a),
}));

import { isOrgAdministrator } from "./org-admin";

describe("isOrgAdministrator", () => {
  beforeEach(() => membership.mockReset());

  it("super_admin administre toute organisation, sans lecture", async () => {
    expect(await isOrgAdministrator({ id: "s", globalRole: "super_admin" }, "org1")).toBe(true);
    expect(membership).not.toHaveBeenCalled();
  });

  it("admin : seulement avec une vraie ligne d'appartenance", async () => {
    membership.mockResolvedValue(true);
    expect(await isOrgAdministrator({ id: "a", globalRole: "admin" }, "org1")).toBe(true);
    expect(membership).toHaveBeenCalledWith("a", "org1");
    membership.mockResolvedValue(false);
    expect(await isOrgAdministrator({ id: "a", globalRole: "admin" }, "org-defaut")).toBe(false);
  });

  it("admin sans organisation résolue : refus", async () => {
    expect(await isOrgAdministrator({ id: "a", globalRole: "admin" }, null)).toBe(false);
    expect(membership).not.toHaveBeenCalled();
  });

  it("autres rôles : jamais", async () => {
    for (const role of ["editor", "viewer", "facility_manager"] as const) {
      expect(await isOrgAdministrator({ id: "u", globalRole: role }, "org1")).toBe(false);
    }
    expect(membership).not.toHaveBeenCalled();
  });
});
