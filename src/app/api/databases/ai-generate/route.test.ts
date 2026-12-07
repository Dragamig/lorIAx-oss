import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  level: "confidential" as string,
  generateObject: vi.fn(async () => ({ object: { name: "B", columns: [{ name: "Nom", type: "text" }] } })),
}));

vi.mock("ai", () => ({ generateObject: h.generateObject }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/schema", () => ({ userDatabases: {}, userDatabaseColumns: {} }));
vi.mock("@/lib/auth/require-org-scoped", () => ({
  OrgScopeError: class OrgScopeError extends Error {
    response = new Response(null, { status: 404 });
  },
  requireOrgScoped: async () => ({ user: { id: "u1" }, orgId: "o1" }),
}));
vi.mock("@/lib/ai/provider", () => ({
  getLanguageModel: () => ({}),
  getDefaultProvider: () => ({ name: "claude", model: "m" }),
}));
vi.mock("@/lib/ai/base-ai-quota", () => ({ checkBaseAIQuota: async () => ({ allowed: true }) }));
vi.mock("@/lib/ai/usage-logger", () => ({ logAIUsage: vi.fn() }));
vi.mock("@/lib/ai/classification-sources", () => ({
  spaceClassifications: async (ids: string[]) => new Map(ids.map((i) => [i, h.level])),
}));

import { POST } from "./route";

const SPACE = "00000065-0000-4000-8000-000000000065";
const req = (body: Record<string, unknown>) =>
  new Request("http://x", { method: "POST", body: JSON.stringify(body) }) as never;
const propose = { mode: "propose", spaceId: SPACE, description: "Suivi de commandes clients" };

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "k";
  h.generateObject.mockClear();
  h.level = "confidential";
});

describe("POST /api/databases/ai-generate et classification", () => {
  it("espace confidentiel + fournisseur cloud : 403, rien n'est envoyé", async () => {
    const res = await POST(req(propose));
    expect(res.status).toBe(403);
    expect(h.generateObject).not.toHaveBeenCalled();
  });

  it("espace interne : le modèle est appelé", async () => {
    h.level = "internal";
    const res = await POST(req(propose));
    expect(res.status).toBe(200);
    expect(h.generateObject).toHaveBeenCalledTimes(1);
  });

  it("espace absent : 400, rien n'est envoyé", async () => {
    const res = await POST(req({ ...propose, spaceId: undefined }));
    expect(res.status).toBe(400);
    expect(h.generateObject).not.toHaveBeenCalled();
  });
});
