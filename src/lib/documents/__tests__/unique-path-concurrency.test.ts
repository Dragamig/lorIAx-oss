import { describe, it, expect, vi, beforeEach } from "vitest";

const paths = new Set<string>();
const writes: string[] = [];
const deletedFiles: string[] = [];
let failCommitFor: string | null = null;

vi.mock("@/lib/db", () => {
  const db: Record<string, unknown> = {
    select: vi.fn(() => {
      const b = {
        from: vi.fn(() => b),
        where: vi.fn(() => b),
        limit: vi.fn(async () => [{ id: "s1", gitRepoPath: "/repo", classification: "internal" }]),
      };
      return b;
    }),
    insert: vi.fn(() => ({
      values: vi.fn((v: { filePath: string }) => ({
        returning: vi.fn(async () => {
          // Simule l'index unique (space_id, file_path), avec un tour d'événement.
          await new Promise((r) => setTimeout(r, 0));
          if (paths.has(v.filePath)) throw Object.assign(new Error("dup"), { code: "23505" });
          paths.add(v.filePath);
          return [{ ...v }];
        }),
      })),
    })),
    delete: vi.fn(() => ({ where: vi.fn(async () => {}) })),
  };
  db.transaction = async (cb: (tx: unknown) => unknown) => cb(db);
  return { db };
});
vi.mock("@/lib/storage/filesystem", () => ({
  writeDocument: async (_r: string, p: string) => { writes.push(p); },
  deleteDocument: async (_r: string, p: string) => { deletedFiles.push(p); },
}));
vi.mock("@/lib/git/repository", () => ({
  commitFile: async (_r: string, p: string) => {
    if (failCommitFor === "*" || (failCommitFor && p === failCommitFor)) throw new Error("git KO");
  },
}));
vi.mock("@/lib/collab/seed-state", () => ({
  seedCollabState: vi.fn(async () => {}),
  seedCollabStateFromJson: vi.fn(async () => {}),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), child: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }) },
}));

import { createDocument } from "../create-document";

const base = {
  spaceId: "11111111-1111-4111-8111-111111111111",
  title: "Rapport",
  content: "# x",
  createdBy: "user-1",
  authorName: "A",
  authorEmail: "a@b.c",
};

beforeEach(() => {
  paths.clear();
  writes.length = 0;
  deletedFiles.length = 0;
  failCommitFor = null;
});

describe("createDocument : collision de chemin", () => {
  it("deux créations simultanées de même titre réussissent sans écraser ni supprimer", async () => {
    const [a, b] = await Promise.all([createDocument(base), createDocument(base)]);
    expect(a.filePath).not.toBe(b.filePath);
    expect(new Set(writes).size).toBe(2);
    expect(deletedFiles).toEqual([]);
  });

  it("un échec git ne supprime que le chemin créé par l'opération", async () => {
    await createDocument(base); // occupe rapport.md
    failCommitFor = "*";
    await expect(createDocument(base)).rejects.toThrow("git KO");
    expect(deletedFiles).toHaveLength(1);
    expect(deletedFiles).not.toContain("rapport.md");
  });
});
