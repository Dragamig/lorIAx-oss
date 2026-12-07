import { describe, it, expect, vi, beforeEach } from "vitest";

const tmplRow = vi.fn();
vi.mock("@/lib/db", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.from = () => chain;
  chain.where = () => chain;
  chain.limit = async () => tmplRow();
  chain.insert = () => ({ values: () => ({ returning: async () => [{ id: "d1" }] }) });
  return { db: chain };
});
vi.mock("@/lib/db/schema", () => ({
  documents: {}, templates: { id: "id" }, documentLabels: {}, labels: {},
  documentCollabStates: {}, userDatabases: {}, userDatabaseColumns: {},
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(), isNull: vi.fn(), and: vi.fn(), asc: vi.fn(), desc: vi.fn(), inArray: vi.fn(),
}));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", name: "U", email: "u@x", globalRole: "editor" })),
}));
vi.mock("@/lib/org/scoped-space", () => ({
  getSpaceBySlugForRequest: vi.fn(async () => ({
    id: "s1", slug: "s", classification: "internal", gitRepoPath: "/r", organizationId: "org1",
  })),
}));
vi.mock("@/lib/auth/check-access", () => ({
  getSpacePermission: vi.fn(async () => "editor"),
  getAccessibleSpaceIds: vi.fn(async () => ["s1"]),
}));
vi.mock("@/lib/storage/filesystem", () => ({ writeDocument: vi.fn() }));
vi.mock("@/lib/git/repository", () => ({ commitFile: vi.fn() }));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/onboarding/progress", () => ({ recordIfRealSpace: vi.fn(async () => {}) }));
vi.mock("@/lib/editor/template-to-yjs", () => ({ templateContentToYjsState: vi.fn() }));
vi.mock("@/lib/templates/org-scope", async () => await vi.importActual("@/lib/templates/org-scope"));
vi.mock("@/lib/auth/rbac", () => ({ canViewByClassification: vi.fn(() => true) }));
vi.mock("@/lib/auth/classification", () => ({ isClassificationAllowed: vi.fn(() => true) }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { POST } from "@/app/api/spaces/[slug]/documents/route";

const post = () =>
  POST(
    new Request("http://x/api", {
      method: "POST",
      body: JSON.stringify({ title: "Doc", templateId: "tpl-autre-org" }),
    }),
    { params: Promise.resolve({ slug: "s" }) }
  );

describe("POST documents : modèle d'un autre tenant", () => {
  beforeEach(() => tmplRow.mockReset());

  it("refuse (404) le modèle global d'une autre organisation", async () => {
    tmplRow.mockResolvedValue([
      { id: "tpl-autre-org", isGlobal: true, organizationId: "org-b", spaceId: null, content: { markdown: "SECRET" } },
    ]);
    const res = await post();
    expect(res.status).toBe(404);
  });

  it("refuse (404) un modèle rattaché à un espace inaccessible", async () => {
    tmplRow.mockResolvedValue([
      { id: "tpl-autre-org", isGlobal: false, organizationId: "org1", spaceId: "s-autre-org", content: { markdown: "SECRET" } },
    ]);
    const res = await post();
    expect(res.status).toBe(404);
  });
});
