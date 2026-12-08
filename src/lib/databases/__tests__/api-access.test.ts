import { describe, it, expect, vi, beforeEach } from "vitest";

const selectRows = vi.fn();
const permission = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({ innerJoin: () => ({ where: () => ({ limit: () => selectRows() }) }) }),
    }),
  },
}));
vi.mock("@/lib/auth/check-access", () => ({ getSpacePermission: (...a: unknown[]) => permission(...a) }));

import { decideDatabaseAccess, requireApiDatabaseAccess } from "../api-access";

const user = { id: "u1", orgId: "org1" };
const base = {
  id: "d1", spaceId: "s1", name: "B", description: null, icon: null, createdBy: "u1",
  createdAt: new Date(), updatedAt: new Date(), archivedAt: null, deletedAt: null, spaceOrgId: "org1",
};

describe("decideDatabaseAccess", () => {
  const ok = { database: { archivedAt: null, deletedAt: null }, spaceOrgId: "org1", apiOrgId: "org1" };
  it("404 si absente", () => {
    expect(decideDatabaseAccess({ ...ok, database: null, permission: "admin", min: "viewer" })?.status).toBe(404);
  });
  it("404 si autre organisation", () => {
    expect(decideDatabaseAccess({ ...ok, spaceOrgId: "org2", permission: "admin", min: "viewer" })?.status).toBe(404);
  });
  it("404 si archivée ou supprimée", () => {
    const d = new Date();
    expect(decideDatabaseAccess({ ...ok, database: { archivedAt: d, deletedAt: null }, permission: "admin", min: "viewer" })?.status).toBe(404);
    expect(decideDatabaseAccess({ ...ok, database: { archivedAt: null, deletedAt: d }, permission: "admin", min: "viewer" })?.status).toBe(404);
  });
  it("403 si permission insuffisante", () => {
    expect(decideDatabaseAccess({ ...ok, permission: null, min: "viewer" })?.status).toBe(403);
    expect(decideDatabaseAccess({ ...ok, permission: "viewer", min: "editor" })?.status).toBe(403);
  });
  it("accorde viewer en lecture et editor en écriture", () => {
    expect(decideDatabaseAccess({ ...ok, permission: "viewer", min: "viewer" })).toBeNull();
    expect(decideDatabaseAccess({ ...ok, permission: "editor", min: "editor" })).toBeNull();
    expect(decideDatabaseAccess({ ...ok, permission: "admin", min: "editor" })).toBeNull();
  });
});

describe("requireApiDatabaseAccess", () => {
  beforeEach(() => {
    selectRows.mockReset();
    permission.mockReset();
  });
  it("404 sans appeler la permission pour une autre organisation", async () => {
    selectRows.mockResolvedValue([{ ...base, spaceOrgId: "org2" }]);
    const res = await requireApiDatabaseAccess(user, "d1", "viewer");
    expect("error" in res && res.error.status).toBe(404);
    expect(permission).not.toHaveBeenCalled();
  });
  it("404 si base absente", async () => {
    selectRows.mockResolvedValue([]);
    const res = await requireApiDatabaseAccess(user, "d1", "viewer");
    expect("error" in res && res.error.status).toBe(404);
  });
  it("403 pour un viewer en écriture", async () => {
    selectRows.mockResolvedValue([base]);
    permission.mockResolvedValue("viewer");
    const res = await requireApiDatabaseAccess(user, "d1", "editor");
    expect("error" in res && res.error.status).toBe(403);
  });
  it("renvoie la base (avec spaceId) pour un viewer en lecture", async () => {
    selectRows.mockResolvedValue([base]);
    permission.mockResolvedValue("viewer");
    const res = await requireApiDatabaseAccess(user, "d1", "viewer");
    expect("database" in res && res.database.spaceId).toBe("s1");
    expect("database" in res && "archivedAt" in res.database).toBe(false);
  });
});
