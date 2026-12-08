import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const listDbs = vi.fn();
const readAccess = vi.fn();
const writeAccess = vi.fn();
const accessibleSpaces = vi.fn();
const spacePerm = vi.fn();
const spaceRows = vi.fn();
const insertCalls: unknown[] = [];

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/list-databases", () => ({ listAccessibleDatabases: (...a: unknown[]) => listDbs(...a) }));
vi.mock("@/lib/auth/check-access", () => ({
  checkSpaceReadAccess: (...a: unknown[]) => readAccess(...a),
  checkSpaceWriteAccess: (...a: unknown[]) => writeAccess(...a),
  getAccessibleSpaceIds: (...a: unknown[]) => accessibleSpaces(...a),
  getSpacePermission: (...a: unknown[]) => spacePerm(...a),
}));
vi.mock("@/lib/db", () => {
  const tx = {
    insert: () => ({
      values: (v: unknown) => {
        insertCalls.push(v);
        const arr = Array.isArray(v) ? v : [v];
        const rows = arr.map((x, i) => ({ id: `id-${insertCalls.length}-${i}`, createdAt: new Date(0), updatedAt: new Date(0), ...x }));
        return { returning: async () => rows, then: (r: (x: unknown) => void) => r(undefined) };
      },
    }),
  };
  return {
    db: {
      select: () => ({ from: () => ({ where: () => ({ limit: () => spaceRows() }) }) }),
      transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});

import { GET, POST } from "./route";

const SPACE = "11111111-1111-4111-8111-111111111111";
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({
  user: { id: "u1", orgId: "org1", scopes },
});
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api/v1/databases", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers,
  });

beforeEach(() => {
  vi.clearAllMocks();
  insertCalls.length = 0;
  authenticate.mockResolvedValue(user());
  readAccess.mockResolvedValue(true);
  writeAccess.mockResolvedValue(true);
  accessibleSpaces.mockResolvedValue([SPACE]);
  spacePerm.mockResolvedValue("viewer");
  spaceRows.mockResolvedValue([{ id: SPACE }]);
  listDbs.mockResolvedValue([{ id: "d1", name: "Candidatures", spaceId: SPACE, spaceName: "S", rowCount: 2 }]);
});

describe("GET /api/v1/databases", () => {
  it("401 sans clé", async () => {
    authenticate.mockResolvedValue({ error: apiError("Non authentifié", 401) });
    expect((await GET(new Request("http://x/api/v1/databases"))).status).toBe(401);
  });

  it("403 sans scope databases:read", async () => {
    authenticate.mockResolvedValue(user(["databases:write"]));
    expect((await GET(new Request("http://x/api/v1/databases"))).status).toBe(403);
  });

  it("filtre par spaceId (les archivées sont exclues par listAccessibleDatabases)", async () => {
    const res = await GET(new Request(`http://x/api/v1/databases?spaceId=${SPACE}`));
    expect(res.status).toBe(200);
    expect(listDbs).toHaveBeenCalledWith({ orgId: "org1", spaceIds: [SPACE] });
    expect((await res.json()).data).toHaveLength(1);
  });

  it("sans spaceId : tous les espaces accessibles", async () => {
    await GET(new Request("http://x/api/v1/databases"));
    expect(listDbs).toHaveBeenCalledWith({ orgId: "org1", spaceIds: [SPACE] });
  });

  it("admin sans ligne d'appartenance : liste vide (getSpacePermission refuse)", async () => {
    accessibleSpaces.mockResolvedValue([SPACE, "44444444-4444-4444-8444-444444444444"]);
    spacePerm.mockResolvedValue(null);
    const res = await GET(new Request("http://x/api/v1/databases"));
    expect(res.status).toBe(200);
    expect(listDbs).toHaveBeenCalledWith({ orgId: "org1", spaceIds: [] });
  });

  it("ne garde que les espaces où l'utilisateur a au moins viewer", async () => {
    const other = "44444444-4444-4444-8444-444444444444";
    accessibleSpaces.mockResolvedValue([SPACE, other]);
    spacePerm.mockImplementation(async (_u: string, sid: string) => (sid === SPACE ? "viewer" : null));
    await GET(new Request("http://x/api/v1/databases"));
    expect(listDbs).toHaveBeenCalledWith({ orgId: "org1", spaceIds: [SPACE] });
  });

  it("404 pour un espace hors organisation", async () => {
    readAccess.mockResolvedValue(false);
    expect((await GET(new Request(`http://x/api/v1/databases?spaceId=${SPACE}`))).status).toBe(404);
    expect(listDbs).not.toHaveBeenCalled();
  });

  it("400 pour un spaceId invalide", async () => {
    expect((await GET(new Request("http://x/api/v1/databases?spaceId=nope"))).status).toBe(400);
  });
});

describe("POST /api/v1/databases", () => {
  it("403 sans scope databases:write", async () => {
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await POST(post({ spaceId: SPACE, name: "B" }))).status).toBe(403);
  });

  it("400 sur corps invalide", async () => {
    expect((await POST(post({ spaceId: "x" }))).status).toBe(400);
    expect((await POST(post("pas du json"))).status).toBe(400);
    expect((await POST(post({ spaceId: SPACE, name: "B", columns: [{ name: "R", type: "relation" }] }))).status).toBe(400);
  });

  it("413 au-delà de 1 Mo", async () => {
    const res = await POST(post("x", { "content-length": String(2 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    const big = JSON.stringify({ spaceId: SPACE, name: "a".repeat(1024 * 1024 + 1) });
    expect((await POST(post(big))).status).toBe(413);
  });

  it("404 si l'espace est d'une autre organisation", async () => {
    spaceRows.mockResolvedValue([]);
    expect((await POST(post({ spaceId: SPACE, name: "B" }))).status).toBe(404);
  });

  it("403 sans droit d'écriture sur l'espace", async () => {
    writeAccess.mockResolvedValue(false);
    expect((await POST(post({ spaceId: SPACE, name: "B" }))).status).toBe(403);
  });

  it("crée avec colonnes fournies et vue par défaut", async () => {
    const res = await POST(
      post({
        spaceId: SPACE,
        name: "Candidatures",
        columns: [
          { name: "Poste", type: "text" },
          { name: "Etat", type: "select", config: { options: ["a", "b"] } },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const data = (await res.json()).data;
    expect(data.name).toBe("Candidatures");
    expect(data.columns.map((c: { name: string }) => c.name)).toEqual(["Poste", "Etat"]);
    expect(insertCalls).toHaveLength(3); // base, colonnes, vue
    expect(insertCalls[0]).toMatchObject({ createdBy: "u1", spaceId: SPACE });
    expect(insertCalls[2]).toMatchObject({ isDefault: true, type: "grid", scope: "shared" });
  });

  it("rogne les noms de base et de colonnes, refuse un nom d'espaces seuls", async () => {
    const res = await POST(post({ spaceId: SPACE, name: "  Base  ", columns: [{ name: "  Poste ", type: "text" }] }));
    expect(res.status).toBe(201);
    expect(insertCalls[0]).toMatchObject({ name: "Base" });
    expect((await res.json()).data.columns[0].name).toBe("Poste");
    expect((await POST(post({ spaceId: SPACE, name: "   " }))).status).toBe(400);
  });

  it("colonnes par défaut sans columns", async () => {
    const res = await POST(post({ spaceId: SPACE, name: "B" }));
    expect(res.status).toBe(201);
    expect((await res.json()).data.columns).toHaveLength(3);
  });

  it("400 sur noms de colonnes en double (insensible à la casse), réservés ou config invalide", async () => {
    const cols = (columns: unknown) => post({ spaceId: SPACE, name: "B", columns });
    expect((await POST(cols([{ name: "A", type: "text" }, { name: "a", type: "text" }]))).status).toBe(400);
    expect((await POST(cols([{ name: "__proto__", type: "text" }]))).status).toBe(400);
    expect((await POST(cols([{ name: "S", type: "select", config: { options: ["x", "x"] } }]))).status).toBe(400);
    expect(insertCalls).toHaveLength(0);
  });

  it("nettoie la config des colonnes (inverseColumnId, targetDatabaseId, clés inconnues)", async () => {
    const res = await POST(
      post({
        spaceId: SPACE,
        name: "B",
        columns: [{ name: "S", type: "select", config: { options: ["a"], inverseColumnId: "z", targetDatabaseId: "t", foo: 1 } }],
      }),
    );
    expect(res.status).toBe(201);
    expect((await res.json()).data.columns[0].config).toEqual({ options: ["a"] });
  });
});
