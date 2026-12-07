import { describe, it, expect, vi } from "vitest";

const paths = new Set<string>(["doc.md"]);
const deletedFiles: string[] = [];
const dbDeletes: unknown[] = [];
vi.mock("@/lib/db", () => ({
  db: {
    insert: vi.fn(() => ({
      values: vi.fn((v: { filePath: string }) => ({
        returning: vi.fn(async () => {
          if (paths.has(v.filePath)) throw Object.assign(new Error("dup"), { code: "23505" });
          paths.add(v.filePath);
          return [{ id: "d1", ...v }];
        }),
      })),
    })),
    delete: vi.fn(() => ({ where: vi.fn(async (c: unknown) => { dbDeletes.push(c); }) })),
  },
}));
vi.mock("@/lib/db/schema", () => ({
  documents: {}, templates: {}, documentLabels: {}, labels: {},
  documentCollabStates: {}, userDatabases: {}, userDatabaseColumns: {},
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(), isNull: vi.fn(), and: vi.fn(), asc: vi.fn(), desc: vi.fn(), inArray: vi.fn(),
}));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", name: "N", email: "n@x.y" })),
}));
vi.mock("@/lib/org/scoped-space", () => ({
  getSpaceBySlugForRequest: vi.fn(async () => ({
    id: "s1", gitRepoPath: "repo", type: "team", classification: "internal",
  })),
}));
vi.mock("@/lib/auth/check-access", () => ({ getSpacePermission: vi.fn(async () => "editor") }));
vi.mock("@/lib/storage/filesystem", () => ({
  writeDocument: vi.fn(async () => {}),
  deleteDocument: vi.fn(async (_r: string, p: string) => { deletedFiles.push(p); }),
}));
vi.mock("@/lib/git/repository", () => ({
  commitFile: vi.fn(async () => {
    throw new TypeError("Cannot read properties of null (reading 'startsWith')");
  }),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/templates/builtin", () => ({ getBuiltinTemplateById: vi.fn() }));
vi.mock("@/lib/editor/template-to-yjs", () => ({ templateContentToYjsState: vi.fn() }));
vi.mock("@/lib/onboarding/progress", () => ({ recordIfRealSpace: vi.fn(async () => {}) }));
vi.mock("@/lib/logger", () => {
  const l = { warn: vi.fn(), error: vi.fn(), info: vi.fn(), child: () => l };
  return { default: l };
});

import { POST } from "@/app/api/spaces/[slug]/documents/route";

describe("POST /api/spaces/[slug]/documents", () => {
  it("returns a readable JSON error when the git commit throws", async () => {
    const req = new Request("http://x/api", {
      method: "POST",
      body: JSON.stringify({ title: "Doc" }),
    });
    const res = await POST(req, { params: Promise.resolve({ slug: "s" }) });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(typeof body.error).toBe("string");
    expect(body.error.length).toBeGreaterThan(0);
  });

  it("homonyme existant : échec git ne supprime que le chemin de l'opération, jamais celui du propriétaire", async () => {
    deletedFiles.length = 0;
    dbDeletes.length = 0;
    const req = new Request("http://x/api", {
      method: "POST",
      body: JSON.stringify({ title: "Doc" }),
    });
    const res = await POST(req, { params: Promise.resolve({ slug: "s" }) });
    expect(res.status).toBe(500);
    expect(deletedFiles).toHaveLength(1);
    expect(deletedFiles[0]).not.toBe("doc.md");
    expect(dbDeletes).toHaveLength(1);
  });
});
