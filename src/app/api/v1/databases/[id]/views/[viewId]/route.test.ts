import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const access = vi.fn();
const decideUpdate = vi.fn();
const decideDelete = vi.fn();
const selects: unknown[][] = [];
const updates: Record<string, unknown>[] = [];
const deletes: number[] = [];

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));
vi.mock("@/lib/databases/view-access", () => ({
  lockDatabaseViews: async () => undefined,
  decideViewUpdate: (...a: unknown[]) => decideUpdate(...a),
  decideViewDelete: (...a: unknown[]) => decideDelete(...a),
}));
vi.mock("@/lib/db", () => {
  const chain = () => {
    const rows = selects.shift() ?? [];
    const c: Record<string, unknown> = {};
    for (const k of ["from", "where", "orderBy", "limit"]) c[k] = () => c;
    c.then = (r: (x: unknown) => void) => r(rows);
    return c;
  };
  const tx = {
    select: chain,
    delete: () => ({ where: async () => void deletes.push(1) }),
    update: () => ({
      set: (s: Record<string, unknown>) => {
        updates.push(s);
        return { where: () => ({ returning: async () => [{ ...view, ...s }], then: (r: (x: unknown) => void) => r(undefined) }) };
      },
    }),
  };
  return { db: { select: chain, transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import { GET, PATCH, DELETE } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const VID = "33333333-3333-4333-8333-333333333333";
const ctx = { params: Promise.resolve({ id: ID, viewId: VID }) };
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({ user: { id: "u1", orgId: "org1", scopes } });
const req = (method: string, body?: unknown) => new Request("http://x", { method, body: body === undefined ? undefined : JSON.stringify(body) });
const base = { databaseId: ID, scope: "shared", isDefault: false, position: 0, createdAt: new Date(0), updatedAt: new Date(0) };
const view = { ...base, id: VID, name: "Suivi", type: "kanban", config: { version: "v1", groupByColumnId: "old" } };
const gridView = { ...view, type: "grid", config: {} };
const cols = [{ id: "c-statut", name: "Statut", type: "select" }, { id: "c-poste", name: "Poste", type: "text" }];

beforeEach(() => {
  vi.clearAllMocks();
  selects.length = 0;
  updates.length = 0;
  deletes.length = 0;
  authenticate.mockResolvedValue(user());
  access.mockResolvedValue({ database: { id: ID } });
  decideUpdate.mockImplementation(async (_tx, a: { view: unknown; patch: { isDefault?: boolean } }) => ({
    ok: true, revokePublicToken: false, unsetDefaultOthers: a.patch.isDefault === true, view: a.view,
  }));
  decideDelete.mockResolvedValue({ ok: true, promoteDefault: false });
});

describe("accès et visibilité", () => {
  it("403 sans scope, 404 autre org, 404 id non uuid", async () => {
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await PATCH(req("PATCH", { name: "X" }), ctx)).status).toBe(403);
    expect((await DELETE(req("DELETE"), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user(["databases:write"]));
    expect((await GET(req("GET"), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user());
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await GET(req("GET"), ctx)).status).toBe(404);
    expect((await DELETE(req("DELETE"), ctx)).status).toBe(404);
    expect((await GET(req("GET"), { params: Promise.resolve({ id: ID, viewId: "x" }) })).status).toBe(404);
  });

  it("vue personnelle, publique ou d'un autre type : introuvable (filtre de lecture vide) sur GET, PATCH, DELETE", async () => {
    selects.push([], [], []);
    expect((await GET(req("GET"), ctx)).status).toBe(404);
    expect((await PATCH(req("PATCH", { name: "X" }), ctx)).status).toBe(404);
    expect((await DELETE(req("DELETE"), ctx)).status).toBe(404);
    expect(updates).toHaveLength(0);
  });
});

describe("GET view", () => {
  it("renvoie la vue, type table pour grid", async () => {
    selects.push([gridView]);
    const json = await (await GET(req("GET"), ctx)).json();
    expect(json.data).toMatchObject({ id: VID, type: "table" });
  });
});

describe("PATCH view", () => {
  it("change groupByColumnId par nom, stocke l'id et garde le reste de la config", async () => {
    selects.push([view], cols);
    const res = await PATCH(req("PATCH", { groupByColumnId: "Statut" }), ctx);
    expect(res.status).toBe(200);
    expect(updates[0].config).toEqual({ version: "v1", groupByColumnId: "c-statut" });
  });

  it("groupByColumnId null le retire ; non select 400 ; table 400", async () => {
    selects.push([view]);
    expect((await PATCH(req("PATCH", { groupByColumnId: null }), ctx)).status).toBe(200);
    expect(updates[0].config).toEqual({ version: "v1" });
    selects.push([view], cols);
    expect((await PATCH(req("PATCH", { groupByColumnId: "Poste" }), ctx)).status).toBe(400);
    selects.push([gridView]);
    expect((await PATCH(req("PATCH", { groupByColumnId: "Statut" }), ctx)).status).toBe(400);
  });

  it("config.groupByColumnId non chaîne (nombre, objet) refusé 400", async () => {
    selects.push([view]);
    expect((await PATCH(req("PATCH", { config: { groupByColumnId: 42 } }), ctx)).status).toBe(400);
    expect((await PATCH(req("PATCH", { config: { groupByColumnId: { a: 1 } } }), ctx)).status).toBe(400);
  });

  it("renomme, refuse isPublic, scope, type et corps vide (400)", async () => {
    selects.push([view]);
    expect((await PATCH(req("PATCH", { name: "Autre" }), ctx)).status).toBe(200);
    expect(updates[0]).toMatchObject({ name: "Autre" });
    expect((await PATCH(req("PATCH", { isPublic: true }), ctx)).status).toBe(400);
    expect((await PATCH(req("PATCH", { scope: "personal" }), ctx)).status).toBe(400);
    expect((await PATCH(req("PATCH", { type: "grid" }), ctx)).status).toBe(400);
    expect((await PATCH(req("PATCH", {}), ctx)).status).toBe(400);
  });

  it("isDefault true démarque les autres", async () => {
    selects.push([view]);
    await PATCH(req("PATCH", { isDefault: true }), ctx);
    expect(updates[0]).toEqual({ isDefault: false });
    expect(updates[1]).toMatchObject({ isDefault: true });
  });
});

describe("DELETE view", () => {
  it("supprime", async () => {
    selects.push([view]);
    const res = await DELETE(req("DELETE"), ctx);
    expect(res.status).toBe(200);
    expect(deletes).toHaveLength(1);
    expect((await res.json()).data).toEqual({ id: VID, deleted: true });
  });

  it("dernière vue partagée : 409, rien supprimé", async () => {
    selects.push([view]);
    decideDelete.mockResolvedValue({ ok: false, status: 400, error: "Impossible de supprimer la dernière vue partagée d'une base" });
    expect((await DELETE(req("DELETE"), ctx)).status).toBe(409);
    expect(deletes).toHaveLength(0);
  });

  it("vue par défaut : promeut la première partagée restante", async () => {
    selects.push([{ ...view, isDefault: true }], [{ id: "next" }]);
    decideDelete.mockResolvedValue({ ok: true, promoteDefault: true });
    await DELETE(req("DELETE"), ctx);
    expect(updates[0]).toEqual({ isDefault: true });
  });
});
