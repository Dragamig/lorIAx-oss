/**
 * Item 18 (V8.2.1, V8.4.1) : v1/search, documents/recent et le journal d'activité
 * d'espace n'exposent que les documents lisibles (classification + droit document).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  visibleIds: new Set<string>(),
  filter: vi.fn(),
  perm: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const chain: Record<string, unknown> = {};
  for (const k of ["select", "from", "innerJoin", "leftJoin", "where", "orderBy", "offset"]) {
    chain[k] = vi.fn(() => chain);
  }
  chain.limit = vi.fn(() => chain);
  chain.then = (res: (v: unknown) => void) => Promise.resolve(h.rows).then(res);
  chain.execute = vi.fn(async () => ({ rows: h.rows }));
  return { db: chain };
});
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", globalRole: "user" })),
}));
vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: vi.fn(async () => ({ user: { id: "u1", globalRole: "user" } })),
  requireScope: vi.fn(() => null),
}));
vi.mock("@/lib/org/scoped-space", () => ({
  getSpaceBySlugForRequest: vi.fn(async () => ({ id: "s1", slug: "s" })),
}));
vi.mock("@/lib/auth/check-access", () => ({
  getAccessibleSpaceIds: vi.fn(async () => ["s1"]),
  getSpacePermission: h.perm,
}));
vi.mock("@/lib/auth/document-visibility", () => ({ filterViewableDocuments: h.filter }));

const doc = (id: string, extra = {}) => ({
  id, spaceId: "s1", classification: "secret", createdBy: "autre", title: id, ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.visibleIds = new Set(["ok"]);
  h.filter.mockImplementation(async (_u: unknown, rows: { id: string }[]) =>
    rows.filter((r) => h.visibleIds.has(r.id))
  );
  h.perm.mockResolvedValue("viewer");
});

describe("GET /api/v1/search", () => {
  it("écarte les documents non lisibles et n'expose pas classification/auteur", async () => {
    h.rows = [doc("ok"), doc("cache")];
    const { GET } = await import("@/app/api/v1/search/route");
    const res = await GET(new Request("http://x/api/v1/search?q=budget"));
    const body = await res.json();
    const data = body.data ?? body;
    expect(h.filter).toHaveBeenCalled();
    expect(data.map((r: { id: string }) => r.id)).toEqual(["ok"]);
    expect(data[0]).not.toHaveProperty("classification");
    expect(data[0]).not.toHaveProperty("createdBy");
  });
});

describe("GET /api/documents/recent", () => {
  it("écarte les documents non lisibles", async () => {
    h.rows = [doc("ok"), doc("cache")];
    const { GET } = await import("@/app/api/documents/recent/route");
    const res = await GET(new NextRequest("http://x/api/documents/recent"));
    const data = await res.json();
    expect(data.map((r: { id: string }) => r.id)).toEqual(["ok"]);
    expect(data[0]).not.toHaveProperty("classification");
  });
});

describe("GET /api/spaces/[slug]/activity", () => {
  const ctx = { params: Promise.resolve({ slug: "s" }) };
  const act = (id: string, docId: string | null) => ({
    id, entityType: "document", entityId: docId ?? "gone", action: "update",
    docId, docSpaceId: docId ? "s1" : null, docClassification: docId ? "secret" : null,
    docCreatedBy: "autre", userEmail: "x@y.z",
  });

  it("écarte les activités sur des documents non lisibles", async () => {
    h.rows = [act("1", "ok"), act("2", "cache")];
    const { GET } = await import("@/app/api/spaces/[slug]/activity/route");
    const res = await GET(new NextRequest("http://x/api/spaces/s/activity"), ctx);
    const data = await res.json();
    expect(data.map((r: { id: string }) => r.id)).toEqual(["1"]);
    expect(data[0]).not.toHaveProperty("docClassification");
  });

  it("document disparu : conservé pour un admin d'espace, retiré sinon", async () => {
    h.rows = [act("3", null)];
    const { GET } = await import("@/app/api/spaces/[slug]/activity/route");
    h.perm.mockResolvedValue("viewer");
    let data = await (await GET(new NextRequest("http://x/api/spaces/s/activity"), ctx)).json();
    expect(data).toEqual([]);
    h.perm.mockResolvedValue("admin");
    data = await (await GET(new NextRequest("http://x/api/spaces/s/activity"), ctx)).json();
    expect(data).toHaveLength(1);
  });
});
