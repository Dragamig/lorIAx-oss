import { describe, it, expect, vi, beforeEach } from "vitest";

const SPACE = "11111111-1111-4111-8111-111111111111";
const OTHER_SPACE = "99999999-9999-4999-8999-999999999999";
const PARENT = "22222222-2222-4222-8222-222222222222";

const inserted: Array<Record<string, unknown>> = [];
// Résultats successifs des select().limit() : espace, puis parent.
let selectResults: unknown[][] = [];

vi.mock("@/lib/db", () => {
  const db: Record<string, unknown> = {
    select: vi.fn(() => {
      const b = {
        from: vi.fn(() => b),
        where: vi.fn(() => b),
        limit: vi.fn(async () => selectResults.shift() ?? []),
      };
      return b;
    }),
    insert: vi.fn(() => ({
      values: vi.fn((v: Record<string, unknown>) => {
        inserted.push(v);
        return { returning: vi.fn(async () => [{ ...v }]) };
      }),
    })),
    delete: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
  };
  db.transaction = async (cb: (tx: unknown) => unknown) => cb(db);
  return { db };
});
vi.mock("@/lib/storage/filesystem", () => ({ writeDocument: vi.fn(), deleteDocument: vi.fn() }));
vi.mock("@/lib/git/repository", () => ({ commitFile: vi.fn() }));
vi.mock("@/lib/collab/seed-state", () => ({
  seedCollabState: vi.fn(),
  seedCollabStateFromJson: vi.fn(),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { createDocument, ParentNotFoundError } from "../create-document";

const base = {
  spaceId: SPACE,
  title: "Mon doc",
  createdBy: "user-1",
  authorName: "A",
  authorEmail: "a@b.c",
  parentId: PARENT,
};
const space = { id: SPACE, gitRepoPath: "/repo", classification: "internal" };

beforeEach(() => {
  inserted.length = 0;
  selectResults = [];
});

describe("createDocument, contrôle du parentId", () => {
  it("refuse un parent d'un autre espace (donc possiblement d'une autre organisation)", async () => {
    selectResults = [[space], [{ spaceId: OTHER_SPACE, isFolder: true }]];
    await expect(createDocument(base)).rejects.toBeInstanceOf(ParentNotFoundError);
    expect(inserted).toHaveLength(0);
  });

  it("refuse un parent inexistant", async () => {
    selectResults = [[space], []];
    await expect(createDocument(base)).rejects.toBeInstanceOf(ParentNotFoundError);
    expect(inserted).toHaveLength(0);
  });

  it("refuse un parent qui n'est pas un dossier", async () => {
    selectResults = [[space], [{ spaceId: SPACE, isFolder: false }]];
    await expect(createDocument(base)).rejects.toBeInstanceOf(ParentNotFoundError);
    expect(inserted).toHaveLength(0);
  });

  it("accepte un dossier du même espace", async () => {
    selectResults = [[space], [{ spaceId: SPACE, isFolder: true }]];
    await createDocument(base);
    expect(inserted[0].parentId).toBe(PARENT);
  });

  it("sans parentId, ne consulte aucun parent", async () => {
    selectResults = [[space]];
    await createDocument({ ...base, parentId: null });
    expect(inserted[0].parentId).toBeNull();
  });
});
