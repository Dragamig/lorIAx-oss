/**
 * R5 : GET /api/templates ne liste que les modèles de l'organisation courante,
 * et POST rattache le modèle créé à cette organisation.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const whereArgs: unknown[] = [];
const insertValues: unknown[] = [];

vi.mock("@/lib/db", () => {
  const self: Record<string, unknown> = {};
  self.select = () => self;
  self.from = () => self;
  self.where = (w: unknown) => { whereArgs.push(w); return self; };
  self.orderBy = async () => [];
  self.insert = () => ({
    values: (v: unknown) => { insertValues.push(v); return { returning: async () => [{ id: "t1" }] }; },
  });
  return { db: self };
});
vi.mock("@/lib/db/schema", () => ({
  templates: { organizationId: "organizationId", isSystem: "isSystem", isGlobal: "isGlobal", spaceId: "spaceId", category: "c", name: "n" },
}));
vi.mock("drizzle-orm", () => ({
  and: (...a: unknown[]) => ({ and: a }),
  or: (...a: unknown[]) => ({ or: a }),
  eq: (c: unknown, v: unknown) => ({ eq: [c, v] }),
}));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", globalRole: "admin", capabilities: [] })),
}));
vi.mock("@/lib/auth/check-access", () => ({ getAccessibleSpaceIds: vi.fn(async () => []) }));
const orgMock = vi.fn();
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: () => orgMock() }));
vi.mock("@/lib/auth/rbac", () => ({ canManageTemplateCategory: () => true }));
vi.mock("@/lib/templates/builtin", () => ({ BUILTIN_TEMPLATES: [] }));
vi.mock("@/lib/automations/template-variables", () => ({ deriveTemplateVariables: () => [] }));

import { GET, POST } from "@/app/api/templates/route";

beforeEach(() => {
  whereArgs.length = 0;
  insertValues.length = 0;
  orgMock.mockReset();
});

describe("/api/templates : cloisonnement par organisation", () => {
  it("la liste est filtrée sur l'organisation courante", async () => {
    orgMock.mockResolvedValue("org-a");
    await GET(new NextRequest("http://x/api/templates"));
    expect(JSON.stringify(whereArgs[0])).toContain('{"eq":["organizationId","org-a"]}');
    // Les modèles système du seed restent visibles de toutes les organisations.
    expect(JSON.stringify(whereArgs[0])).toContain('{"eq":["isSystem",true]}');
  });

  it("403 sans organisation résolue (aucune lecture)", async () => {
    orgMock.mockResolvedValue(null);
    const res = await GET(new NextRequest("http://x/api/templates"));
    expect(res.status).toBe(403);
    expect(whereArgs).toHaveLength(0);
  });

  it("la création rattache le modèle global à l'organisation courante", async () => {
    orgMock.mockResolvedValue("org-a");
    const res = await POST(
      new Request("http://x/api/templates", {
        method: "POST",
        body: JSON.stringify({ name: "M", content: { markdown: "x" }, isGlobal: true }),
      })
    );
    expect(res.status).toBe(201);
    expect(insertValues[0]).toMatchObject({ organizationId: "org-a", isGlobal: true });
  });

  it("403 à la création sans organisation résolue", async () => {
    orgMock.mockResolvedValue(null);
    const res = await POST(
      new Request("http://x/api/templates", { method: "POST", body: JSON.stringify({ name: "M", content: {} }) })
    );
    expect(res.status).toBe(403);
    expect(insertValues).toHaveLength(0);
  });
});
