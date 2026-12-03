import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/schema", () => ({ spaces: {}, documents: {}, spacePermissions: {} }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn() }));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", globalRole: "editor" })),
}));
vi.mock("@/lib/org/scoped-space", () => ({
  getSpaceBySlugForRequest: vi.fn(async () => ({
    id: "s1",
    name: "Espace",
    slug: "s",
    type: "team",
    description: null,
    icon: null,
    classification: "internal",
    appearancePreset: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    gitRepoPath: "/data/repos/secret",
    ownerUserId: "owner",
    ownerTeamId: null,
    organizationId: "org1",
    isDemo: false,
  })),
}));
const readAccess = vi.fn();
vi.mock("@/lib/auth/check-access", () => ({
  checkSpaceReadAccess: (...a: unknown[]) => readAccess(...a),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));

import { GET } from "@/app/api/spaces/[slug]/route";

const call = () =>
  GET(new Request("http://x/api") as never, { params: Promise.resolve({ slug: "s" }) });

describe("GET /api/spaces/[slug] : contrôle d'accès", () => {
  beforeEach(() => readAccess.mockReset());

  it("refuse la fiche à un utilisateur sans permission sur l'espace", async () => {
    readAccess.mockResolvedValue(false);
    const res = await call();
    expect(res.status).toBe(404);
  });

  it("renvoie une fiche projetée, sans champs internes, avec permission", async () => {
    readAccess.mockResolvedValue(true);
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe("s1");
    expect(body.name).toBe("Espace");
    for (const k of ["gitRepoPath", "ownerUserId", "ownerTeamId", "organizationId", "isDemo"]) {
      expect(body).not.toHaveProperty(k);
    }
  });
});
