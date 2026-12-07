import { describe, it, expect, vi, beforeEach } from "vitest";

const rawSpace = {
  id: "s1", name: "Espace", slug: "s", type: "team", description: null, icon: null,
  classification: "internal", appearancePreset: null,
  createdAt: new Date(), updatedAt: new Date(),
  gitRepoPath: "/data/repos/secret", ownerUserId: "owner", ownerTeamId: null,
  organizationId: "org1", isDemo: false,
};
const rawDoc = {
  id: "d1", spaceId: "s1", parentId: null, title: "T", slug: "t", filePath: "t.md",
  visibility: "private", classification: "internal", isFolder: false, templateId: null,
  createdBy: "u1", lockedBy: null, lockedAt: null, icon: null, position: 0, properties: null,
  createdAt: new Date(), updatedAt: new Date(), contentText: "texte",
};

// Chaîne drizzle factice : tout appel renvoie la chaîne, await donne `state.rows`.
const { chain, state } = vi.hoisted(() => {
  const state = { rows: [] as unknown[] };
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "from", "where", "orderBy", "limit", "update", "set", "innerJoin"]) {
    chain[m] = () => chain;
  }
  chain.returning = () => Promise.resolve(state.rows);
  chain.then = (res: (v: unknown) => unknown) => Promise.resolve(state.rows).then(res);
  return { chain, state };
});

vi.mock("@/lib/db", () => ({ db: chain }));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", globalRole: "admin", name: "n", email: "e" })),
}));
vi.mock("@/lib/org/scoped-space", () => ({ getSpaceBySlugForRequest: vi.fn(async () => rawSpace) }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => "org1") }));
vi.mock("@/lib/auth/check-access", () => ({
  checkSpaceReadAccess: vi.fn(async () => true),
  getSpacePermission: vi.fn(async () => "admin"),
  checkDocumentViewAccess: vi.fn(async () => true),
  checkDocumentEditAccess: vi.fn(async () => true),
  checkDocumentDeclassifyAccess: vi.fn(async () => true),
}));
vi.mock("@/lib/spaces/create-space", () => ({
  assertSpaceQuota: vi.fn(async () => ({ exceeded: false })),
  insertSpace: vi.fn(async () => rawSpace),
  afterSpaceCreated: vi.fn(async () => ({ gitOk: true })),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/storage/filesystem", () => ({ readDocument: vi.fn(async () => "c"), writeDocument: vi.fn() }));
vi.mock("@/lib/git/repository", () => ({ commitFile: vi.fn() }));
vi.mock("@/lib/media/rewrite-document-refs", () => ({ rewriteDocumentRefs: vi.fn() }));
vi.mock("@/lib/media/attachment-key-lookup", () => ({ createOrgKeyLookup: vi.fn() }));
vi.mock("@/lib/graph/links", () => ({ parseWikiLinks: vi.fn(() => []) }));
vi.mock("@/lib/ai/embeddings", () => ({ indexDocument: vi.fn(async () => {}) }));
vi.mock("@/lib/notifications", () => ({ createNotifications: vi.fn() }));
vi.mock("@/lib/logger", () => {
  const l = { warn: vi.fn(), error: vi.fn(), info: vi.fn(), child: () => l };
  return { default: l };
});

import { PATCH as spacePatch } from "@/app/api/spaces/[slug]/route";
import { GET as spaceList, POST as spacePost } from "@/app/api/spaces/route";
import { GET as docGet } from "@/app/api/documents/[id]/route";

const INTERNAL = ["gitRepoPath", "ownerUserId", "organizationId", "isDemo"];
const noInternal = (o: object) => {
  for (const k of INTERNAL) expect(o).not.toHaveProperty(k);
};

describe("projection des réponses d'espace et de document (V8.2.3, item 19, R8)", () => {
  beforeEach(() => { state.rows = []; });

  it("PATCH /api/spaces/[slug] ne renvoie aucun champ interne", async () => {
    state.rows = [rawSpace];
    const res = await spacePatch(
      new Request("http://x", { method: "PATCH", body: JSON.stringify({ name: "N" }) }) as never,
      { params: Promise.resolve({ slug: "s" }) },
    );
    expect(res.status).toBe(200);
    noInternal(await res.json());
  });

  it("GET /api/spaces (liste) ne renvoie aucun champ interne", async () => {
    state.rows = [rawSpace];
    const res = await spaceList();
    const body = await res.json();
    expect(body.length).toBeGreaterThan(0);
    for (const s of body) noInternal(s);
  });

  it("POST /api/spaces ne renvoie aucun champ interne", async () => {
    const res = await spacePost(
      new Request("http://x", { method: "POST", body: JSON.stringify({ name: "E", type: "team" }) }),
    );
    expect(res.status).toBe(201);
    noInternal(await res.json());
  });

  it("GET /api/documents/[id] ne renvoie pas contentText ni de champ interne", async () => {
    state.rows = [rawDoc];
    const res = await docGet(new Request("http://x") as never, { params: Promise.resolve({ id: "d1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe("d1");
    expect(body.content).toBe("c");
    expect(body).not.toHaveProperty("contentText");
  });
});
