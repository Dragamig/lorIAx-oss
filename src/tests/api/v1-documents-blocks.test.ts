/**
 * POST /api/v1/documents : dossiers (`isFolder`), blocs riches (`contentJson`),
 * parent contrôlé, corps non JSON, collision de titre.
 *
 * Comportement figé pour deux titres de même slug dans un espace : l'index
 * unique (space_id, file_path) faisait lever l'insertion (500, et pour un
 * document le fichier git existant était écrasé puis supprimé au rollback).
 * La route répond désormais 409 avant toute écriture.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateContentJson } from "@/lib/editor/validate-content-json";
import fixture from "../../../tests/fixtures/api-v1-exemple-document.json";

const h = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  requireScope: vi.fn(),
  select: vi.fn(),
  checkSpaceWriteAccess: vi.fn(),
  checkDocumentViewAccess: vi.fn(),
  createDocument: vi.fn(),
  createFolder: vi.fn(),
}));

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: h.authenticateApiRequest,
  requireScope: h.requireScope,
}));
vi.mock("@/lib/db", () => ({ db: { select: h.select } }));
vi.mock("@/lib/auth/check-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/check-access")>()),
  checkSpaceWriteAccess: h.checkSpaceWriteAccess,
  checkDocumentViewAccess: h.checkDocumentViewAccess,
}));
vi.mock("@/lib/documents/create-document", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/documents/create-document")>()),
  createDocument: h.createDocument,
}));
vi.mock("@/lib/documents/create-folder", () => ({ createFolder: h.createFolder }));

const SPACE = "11111111-1111-4111-8111-111111111111";
const PARENT = "22222222-2222-4222-8222-222222222222";
const AUTH = {
  user: {
    id: "user-bob",
    orgId: "org-acme",
    email: "bob@acme.tld",
    name: "Bob",
    globalRole: "user",
    capabilities: [],
    scopes: ["documents:read", "documents:write"],
  },
};

function selectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(rows).then(resolve, reject),
  };
  return chain;
}

const req = (body: unknown, raw = false) =>
  new Request("http://acme.example.com/api/v1/documents", {
    method: "POST",
    body: raw ? (body as string) : JSON.stringify(body),
  });

async function post(body: unknown, raw = false) {
  const { POST } = await import("@/app/api/v1/documents/route");
  return POST(req(body, raw));
}

/** Espace, puis (si parent) parent, puis collision de chemin. */
function queue(...rows: unknown[][]) {
  h.select.mockReset();
  for (const r of rows) h.select.mockReturnValueOnce(selectChain(r));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.select.mockReset();
  h.authenticateApiRequest.mockResolvedValue(AUTH);
  h.requireScope.mockReturnValue(null);
  h.checkSpaceWriteAccess.mockResolvedValue(true);
  h.checkDocumentViewAccess.mockResolvedValue(true);
  h.createDocument.mockResolvedValue({ id: "doc-1", title: "Note", isFolder: false, parentId: null });
  h.createFolder.mockResolvedValue({ id: "dir-1", title: "Dossier", isFolder: true, filePath: "dossier/" });
});

describe("POST /api/v1/documents : dossiers et blocs riches", () => {
  it("isFolder crée un dossier (201, isFolder true, filePath finit par /)", async () => {
    queue([{ id: SPACE }], []);
    const res = await post({ spaceId: SPACE, title: "Dossier", isFolder: true });
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.isFolder).toBe(true);
    expect(json.data.filePath.endsWith("/")).toBe(true);
    expect(h.createFolder).toHaveBeenCalledTimes(1);
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("isFolder avec content ou contentJson : 400, rien créé", async () => {
    queue([{ id: SPACE }]);
    expect((await post({ spaceId: SPACE, title: "D", isFolder: true, content: "x" })).status).toBe(400);
    expect((await post({ spaceId: SPACE, title: "D", isFolder: true, contentJson: fixture })).status).toBe(400);
    expect(h.createFolder).not.toHaveBeenCalled();
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("parentId dossier du même espace : 201", async () => {
    queue([{ id: SPACE }], [{ id: PARENT, spaceId: SPACE, isFolder: true }], []);
    const res = await post({ spaceId: SPACE, title: "Note", parentId: PARENT });
    expect(res.status).toBe(201);
    expect(h.createDocument).toHaveBeenCalledWith(expect.objectContaining({ parentId: PARENT }));
  });

  it("parentId qui n'est pas un dossier : 400, rien créé", async () => {
    queue([{ id: SPACE }], [{ id: PARENT, spaceId: SPACE, isFolder: false }]);
    const res = await post({ spaceId: SPACE, title: "Note", parentId: PARENT });
    expect(res.status).toBe(400);
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("parentId d'un autre espace : 404, rien créé", async () => {
    queue([{ id: SPACE }], []);
    const res = await post({ spaceId: SPACE, title: "Note", parentId: PARENT });
    expect(res.status).toBe(404);
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("content et contentJson ensemble : 400", async () => {
    queue([{ id: SPACE }]);
    const res = await post({ spaceId: SPACE, title: "N", content: "x", contentJson: fixture });
    expect(res.status).toBe(400);
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("contentJson valide (fixture partagée) : 201 et transmis à createDocument", async () => {
    queue([{ id: SPACE }], []);
    const res = await post({ spaceId: SPACE, title: "Exemple", contentJson: fixture });
    expect(res.status).toBe(201);
    const arg = h.createDocument.mock.calls[0][0];
    // Le validateur assainit les attrs (assignee des taskItem, target/rel/class des liens)
    expect(arg.contentJson).toEqual(validateContentJson(structuredClone(fixture)));
    expect(arg.contentJson).not.toEqual(fixture);
    expect(arg.content).toBeUndefined();
  });

  it("contentJson avec databaseBlock sans databaseId : 400 explicite avec chemin", async () => {
    queue([{ id: SPACE }]);
    const res = await post({
      spaceId: SPACE,
      title: "N",
      contentJson: { type: "doc", content: [{ type: "databaseBlock" }] },
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(JSON.stringify(json)).toContain("databaseId doit être un UUID");
    expect(JSON.stringify(json)).toContain("content.0.attrs.databaseId");
    expect(json.success).toBe(false);
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("contentJson avec un nœud inconnu : 400 explicite avec chemin", async () => {
    queue([{ id: SPACE }]);
    const res = await post({
      spaceId: SPACE,
      title: "N",
      contentJson: { type: "doc", content: [{ type: "nodeInconnu" }] },
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(JSON.stringify(json)).toContain("Nœud inconnu");
    expect(JSON.stringify(json)).toContain("content.0.type");
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("échec du seed Yjs : 500 propre, sans fuite du détail", async () => {
    queue([{ id: SPACE }], []);
    h.createDocument.mockRejectedValue(new Error("yjs boom interne"));
    const res = await post({ spaceId: SPACE, title: "N", contentJson: fixture });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("boom");
  });

  it("corps non JSON ou vide : 400 au format commun, pas 500", async () => {
    const r1 = await post("pas du json", true);
    expect(r1.status).toBe(400);
    expect((await r1.json()).success).toBe(false);
    expect((await post("", true)).status).toBe(400);
    expect(h.select).not.toHaveBeenCalled();
  });

  it("Content-Length > 1 Mo : 413 avant lecture du corps", async () => {
    const { POST } = await import("@/app/api/v1/documents/route");
    const r = new Request("http://acme.example.com/api/v1/documents", {
      method: "POST",
      headers: { "content-length": String(1024 * 1024 + 1) },
      body: "{}",
    });
    const res = await POST(r);
    expect(res.status).toBe(413);
    expect((await res.json()).success).toBe(false);
    expect(h.select).not.toHaveBeenCalled();
  });

  it("corps > 1 Mo sans Content-Length fiable : 413", async () => {
    const big = JSON.stringify({ spaceId: SPACE, title: "x", content: "a".repeat(1024 * 1024 + 10) });
    const { POST } = await import("@/app/api/v1/documents/route");
    const res = await POST(new Request("http://acme.example.com/api/v1/documents", { method: "POST", body: big }));
    expect(res.status).toBe(413);
  });

  it("scope documents:read seul : 403", async () => {
    const { apiError } = await import("@/lib/api/response");
    h.requireScope.mockReturnValue(apiError("Scope manquant", 403));
    const res = await post({ spaceId: SPACE, title: "N" });
    expect(res.status).toBe(403);
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("espace d'une autre organisation : 404", async () => {
    queue([]);
    const res = await post({ spaceId: SPACE, title: "N" });
    expect(res.status).toBe(404);
    expect(h.checkSpaceWriteAccess).not.toHaveBeenCalled();
  });

  it("droit d'écriture refusé : 403 avant le contrôle du parent", async () => {
    queue([{ id: SPACE }]);
    h.checkSpaceWriteAccess.mockResolvedValue(false);
    const res = await post({ spaceId: SPACE, title: "N", parentId: PARENT });
    expect(res.status).toBe(403);
    expect(h.select).toHaveBeenCalledTimes(1);
  });

  it("deux dossiers de même titre : 409, pas de 500, rien créé", async () => {
    queue([{ id: SPACE }], [{ id: "existant" }]);
    const res = await post({ spaceId: SPACE, title: "Dossier", isFolder: true });
    expect(res.status).toBe(409);
    expect(h.createFolder).not.toHaveBeenCalled();
  });

  it("deux documents de même titre : 409, fichier existant préservé", async () => {
    queue([{ id: SPACE }], [{ id: "existant" }]);
    const res = await post({ spaceId: SPACE, title: "Note", content: "x" });
    expect(res.status).toBe(409);
    expect(h.createDocument).not.toHaveBeenCalled();
  });

  it("collision détectée par l'index unique en course : 409", async () => {
    queue([{ id: SPACE }], []);
    h.createFolder.mockRejectedValue(Object.assign(new Error("dup"), { code: "23505" }));
    const res = await post({ spaceId: SPACE, title: "Dossier", isFolder: true });
    expect(res.status).toBe(409);
  });

  it("erreur pg enveloppée par drizzle (cause.code) : 409", async () => {
    queue([{ id: SPACE }], []);
    h.createFolder.mockRejectedValue(
      Object.assign(new Error("Failed query"), { cause: { code: "23505" } }),
    );
    const res = await post({ spaceId: SPACE, title: "Dossier", isFolder: true });
    expect(res.status).toBe(409);
  });
});
