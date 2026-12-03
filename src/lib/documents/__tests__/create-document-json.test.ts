import { describe, it, expect, vi, beforeEach } from "vitest";

const inserted: Array<Record<string, unknown>> = [];
const deletedDb: unknown[] = [];
const writeDocument = vi.fn();
const deleteDocument = vi.fn();
const commitFile = vi.fn();
const seedCollabState = vi.fn();
const seedCollabStateFromJson = vi.fn();
const order: string[] = [];
let insertError: unknown = null;
let deleteDbError: unknown = null;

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
      values: vi.fn((v: Record<string, unknown>) => {
        order.push("insert");
        if (insertError) return { returning: vi.fn(async () => { throw insertError; }) };
        inserted.push(v);
        return { returning: vi.fn(async () => [{ ...v }]) };
      }),
    })),
    delete: vi.fn(() => ({
      where: vi.fn(async (c: unknown) => {
        if (deleteDbError) throw deleteDbError;
        deletedDb.push(c);
      }),
    })),
  };
  db.transaction = async (cb: (tx: unknown) => unknown) => cb(db);
  return { db };
});
vi.mock("@/lib/storage/filesystem", () => ({
  writeDocument: (...a: unknown[]) => { order.push("write"); return writeDocument(...a); },
  deleteDocument: (...a: unknown[]) => deleteDocument(...a),
}));
vi.mock("@/lib/git/repository", () => ({ commitFile: (...a: unknown[]) => commitFile(...a) }));
vi.mock("@/lib/collab/seed-state", () => ({
  seedCollabState: (...a: unknown[]) => seedCollabState(...a),
  seedCollabStateFromJson: (...a: unknown[]) => seedCollabStateFromJson(...a),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), child: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }) },
}));

import { createDocument } from "../create-document";

const base = {
  spaceId: "11111111-1111-4111-8111-111111111111",
  title: "Mon doc",
  createdBy: "user-1",
  authorName: "A",
  authorEmail: "a@b.c",
};
const JSON_DOC = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Titre" }] },
    { type: "paragraph", content: [{ type: "text", text: "Corps" }] },
  ],
};

beforeEach(() => {
  inserted.length = 0;
  deletedDb.length = 0;
  order.length = 0;
  insertError = null;
  deleteDbError = null;
  for (const m of [writeDocument, deleteDocument, commitFile, seedCollabState, seedCollabStateFromJson]) {
    m.mockReset();
    m.mockResolvedValue(undefined);
  }
});

describe("createDocument avec contentJson", () => {
  it("écrit le markdown dérivé au chemin .md et contentText en texte brut", async () => {
    await createDocument({ ...base, contentJson: JSON_DOC });
    const [repo, path, md] = writeDocument.mock.calls[0];
    expect([repo, path]).toEqual(["/repo", "mon-doc.md"]);
    expect(md).toMatch(/^# Titre\n+Corps/);
    expect(inserted[0].contentText).toBe("Titre\nCorps");
    expect(seedCollabStateFromJson).toHaveBeenCalledWith(expect.any(String), JSON_DOC, expect.anything());
    expect(seedCollabState).not.toHaveBeenCalled();
  });

  it("contentJson et content ensemble lèvent une erreur", async () => {
    await expect(createDocument({ ...base, content: "x", contentJson: JSON_DOC })).rejects.toThrow();
    expect(inserted).toHaveLength(0);
    expect(writeDocument).not.toHaveBeenCalled();
  });

  it("si le seed Yjs échoue, la transaction remonte l'erreur et aucun fichier n'est écrit", async () => {
    seedCollabStateFromJson.mockRejectedValue(new Error("seed KO"));
    await expect(createDocument({ ...base, contentJson: JSON_DOC })).rejects.toThrow("seed KO");
    expect(writeDocument).not.toHaveBeenCalled();
    expect(deleteDocument).not.toHaveBeenCalled();
  });

  it("réserve la ligne avant d'écrire le fichier git", async () => {
    await createDocument({ ...base, contentJson: JSON_DOC });
    expect(order).toEqual(["insert", "write"]);
  });

  it("homonyme (23505) : n'écrit ni ne supprime aucun fichier", async () => {
    insertError = Object.assign(new Error("dup"), { code: "23505" });
    await expect(createDocument({ ...base, contentJson: JSON_DOC })).rejects.toMatchObject({ code: "23505" });
    expect(writeDocument).not.toHaveBeenCalled();
    expect(deleteDocument).not.toHaveBeenCalled();
  });

  it("si l'écriture git échoue, la ligne est supprimée et l'erreur remonte", async () => {
    writeDocument.mockRejectedValue(new Error("git KO"));
    await expect(createDocument({ ...base, contentJson: JSON_DOC })).rejects.toThrow("git KO");
    expect(deletedDb).toHaveLength(1);
  });

  it("si la suppression de la ligne échoue aussi, l'erreur d'origine remonte", async () => {
    writeDocument.mockRejectedValue(new Error("git KO"));
    deleteDbError = new Error("del KO");
    await expect(createDocument({ ...base, contentJson: JSON_DOC })).rejects.toThrow("git KO");
  });

  it("sans contentJson, le chemin markdown reste inchangé", async () => {
    await createDocument({ ...base, content: "# Salut" });
    expect(writeDocument).toHaveBeenCalledWith("/repo", "mon-doc.md", "# Salut");
    expect(seedCollabState).toHaveBeenCalledWith(expect.any(String), "# Salut");
    expect(seedCollabStateFromJson).not.toHaveBeenCalled();
    expect(inserted[0].contentText).toBe("# Salut");
  });
});
