/**
 * ASVS lot 2, I2 : les modèles de design sont cloisonnés par organisation.
 * Les modèles système restent visibles de toutes, jamais créés par l'API.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  whereArgs: [] as unknown[],
  insertValues: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/db", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.from = () => chain;
  chain.where = (w: unknown) => {
    h.whereArgs.push(w);
    return chain;
  };
  chain.orderBy = async () => [];
  chain.insert = () => ({
    values: (v: Record<string, unknown>) => {
      h.insertValues.push(v);
      return { returning: async () => [{ id: "new-id" }] };
    },
  });
  return { db: chain };
});
vi.mock("@/lib/db/schema", () => ({
  designTemplates: {
    id: "id", name: "name", category: "category", variables: "variables",
    isGlobal: "isGlobal", isSystem: "isSystem", organizationId: "organizationId", spaceId: "spaceId",
  },
}));
vi.mock("drizzle-orm", () => ({
  and: (...a: unknown[]) => ({ and: a }),
  or: (...a: unknown[]) => ({ or: a }),
  eq: (c: unknown, v: unknown) => ({ eq: [c, v] }),
  inArray: (c: unknown, v: unknown) => ({ inArray: [c, v] }),
}));
vi.mock("@/lib/auth/require-org-scoped", () => ({
  requireOrgScoped: vi.fn(async () => ({
    user: { id: "u1", globalRole: "admin", capabilities: [] },
    orgId: "org-a",
    orgSlug: "a",
  })),
  OrgScopeError: class extends Error {},
}));
vi.mock("@/lib/auth/check-access", () => ({ getAccessibleSpaceIds: vi.fn(async () => ["sp-1"]) }));
vi.mock("@/lib/auth/rbac", () => ({
  canManageTemplateCategory: vi.fn(() => true),
  DESIGN_TEMPLATE_CATEGORY: "design",
}));

beforeEach(() => {
  h.whereArgs.length = 0;
  h.insertValues.length = 0;
});

describe("GET /api/studio/design-templates", () => {
  it("filtre par organisation courante et laisse passer les modèles système", async () => {
    const { GET } = await import("@/app/api/studio/design-templates/route");
    await GET(new NextRequest("http://localhost/api/studio/design-templates"));
    const w = JSON.stringify(h.whereArgs[0]);
    expect(w).toContain('{"eq":["organizationId","org-a"]}');
    expect(w).toContain('{"eq":["isSystem",true]}');
    expect(w).toContain('{"eq":["isGlobal",true]}');
  });
});

describe("POST /api/studio/design-templates", () => {
  const post = (body: Record<string, unknown>) =>
    new NextRequest("http://localhost/api/studio/design-templates", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });

  it("un modèle global est rattaché à l'organisation courante, jamais système", async () => {
    const { POST } = await import("@/app/api/studio/design-templates/route");
    const res = await POST(post({ name: "Affiche", isGlobal: true, content: {}, isSystem: true }));
    expect(res.status).toBe(201);
    expect(h.insertValues[0]).toMatchObject({ organizationId: "org-a", isGlobal: true });
    expect(h.insertValues[0]).not.toHaveProperty("isSystem");
  });
});
