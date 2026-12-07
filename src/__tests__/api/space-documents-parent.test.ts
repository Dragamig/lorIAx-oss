/** Item 18 : POST /api/spaces/[slug]/documents valide parentId. */
import { describe, it, expect, vi } from "vitest";

const { insertMock, writeDocument, validateParentInSpace } = vi.hoisted(() => ({
  insertMock: vi.fn(),
  writeDocument: vi.fn(async () => {}),
  validateParentInSpace: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { insert: insertMock } }));
vi.mock("@/lib/db/schema", () => ({
  documents: {}, templates: {}, documentLabels: {}, labels: {},
  documentCollabStates: {}, userDatabases: {}, userDatabaseColumns: {},
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(), isNull: vi.fn(), and: vi.fn(), asc: vi.fn(), desc: vi.fn(), inArray: vi.fn(),
}));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", name: "N", email: "n@x.y", globalRole: "user" })),
}));
vi.mock("@/lib/org/scoped-space", () => ({
  getSpaceBySlugForRequest: vi.fn(async () => ({
    id: "s1", gitRepoPath: "repo", type: "team", classification: "internal",
  })),
}));
vi.mock("@/lib/auth/check-access", () => ({ getSpacePermission: vi.fn(async () => "editor") }));
vi.mock("@/lib/storage/filesystem", () => ({ writeDocument }));
vi.mock("@/lib/git/repository", () => ({ commitFile: vi.fn(async () => {}) }));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/templates/builtin", () => ({ getBuiltinTemplateById: vi.fn() }));
vi.mock("@/lib/editor/template-to-yjs", () => ({ templateContentToYjsState: vi.fn() }));
vi.mock("@/lib/onboarding/progress", () => ({ recordIfRealSpace: vi.fn(async () => {}) }));
vi.mock("@/lib/logger", () => {
  const l = { warn: vi.fn(), error: vi.fn(), info: vi.fn(), child: () => l };
  return { default: l };
});
vi.mock("@/lib/documents/parent-guard", () => ({ validateParentInSpace }));

import { POST } from "@/app/api/spaces/[slug]/documents/route";

const PARENT = "11111111-1111-4111-8111-111111111111";
const call = () =>
  POST(
    new Request("http://x/api", {
      method: "POST",
      body: JSON.stringify({ title: "Doc", parentId: PARENT }),
    }),
    { params: Promise.resolve({ slug: "s" }) }
  );

describe("POST documents : parentId", () => {
  it("refuse un parent d'un autre espace (cas inter-organisations) sans rien écrire", async () => {
    validateParentInSpace.mockResolvedValue({ ok: false, status: 404, error: "Dossier parent introuvable" });
    const res = await call();
    expect(res.status).toBe(404);
    expect(validateParentInSpace).toHaveBeenCalledWith(expect.objectContaining({ id: "u1" }), PARENT, "s1");
    expect(writeDocument).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
  });
});
