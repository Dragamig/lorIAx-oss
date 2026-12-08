import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const access = vi.fn();
const dispatch = vi.fn();
const merge = vi.fn();
const del = vi.fn();
const events: string[] = [];
let selected: unknown[] = [];
const columns = [
  { id: "cs", name: "Statut", type: "select", config: { options: ["Envoyée", "Refus"] } },
  { id: "ca", name: "Pièces", type: "attachment", config: null },
];

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));
vi.mock("@/lib/automations/dispatch-row-events", () => ({ dispatchRowEvents: (...a: unknown[]) => dispatch(...a) }));
vi.mock("@/lib/databases/row-writes", () => ({ mergeDatabaseRowCells: (...a: unknown[]) => merge(...a) }));
vi.mock("@/lib/databases/row-batch", () => ({
  deleteDatabaseRows: (...a: unknown[]) => del(...a),
  RowBatchError: class RowBatchError extends Error {
    constructor(public code: string, m: string) {
      super(m);
    }
  },
}));
vi.mock("@/lib/db", () => {
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const k of ["from", "where", "limit"]) c[k] = () => c;
    c.then = (r: (x: unknown) => void) => r(selected);
    return c;
  };
  return { db: { select: chain } };
});
vi.mock("@/lib/databases/api-rows", async (orig) => {
  const real = await orig<typeof import("@/lib/databases/api-rows")>();
  return {
    ...real,
    loadApiColumns: async () => columns,
    withDatabaseLock: async (_id: string, fn: (tx: unknown) => unknown) => {
      events.push("lock");
      return fn({ select: () => ({ from: () => ({ where: () => ({ limit: async () => selected }) }) }) });
    },
  };
});

import { GET, PATCH, DELETE } from "./route";
import { RowBatchError } from "@/lib/databases/row-batch";

const ID = "11111111-1111-4111-8111-111111111111";
const RID = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id: ID, rowId: RID }) };
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({ user: { id: "u1", orgId: "o1", scopes } });
const patch = (body: unknown) => new Request("http://x", { method: "PATCH", body: JSON.stringify(body) });
const d = new Date("2026-01-01");

beforeEach(() => {
  vi.clearAllMocks();
  events.length = 0;
  authenticate.mockResolvedValue(user());
  access.mockResolvedValue({ database: { id: ID } });
  selected = [{ id: RID, position: 0, cells: { cs: "Envoyée" }, createdAt: d, updatedAt: d }];
  merge.mockImplementation(async () => ({ id: RID, position: 0, cells: { cs: "Refus" }, createdAt: d, updatedAt: d }));
  del.mockResolvedValue([{ id: RID, cells: { cs: "Envoyée" }, position: 0, tracking: [] }]);
});

describe("GET row", () => {
  it("lit la ligne, 404 si absente ou accès refusé", async () => {
    const ok = await GET(new Request("http://x"), ctx);
    expect((await ok.json()).data.fields.Statut).toBe("Envoyée");
    selected = [];
    expect((await GET(new Request("http://x"), ctx)).status).toBe(404);
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await GET(new Request("http://x"), ctx)).status).toBe(404);
  });
  it("scope read requis", async () => {
    authenticate.mockResolvedValue(user(["databases:write"]));
    expect((await GET(new Request("http://x"), ctx)).status).toBe(403);
  });
});

describe("PATCH row", () => {
  it("scope write requis, accès editor", async () => {
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await PATCH(patch({ cells: {} }), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user());
    await PATCH(patch({ fields: { Statut: "Refus" } }), ctx);
    expect(access).toHaveBeenCalledWith(expect.anything(), ID, "editor");
  });
  it("merge sous verrou, valide dans la transaction, dispatch avant/après", async () => {
    const res = await PATCH(patch({ fields: { Statut: "Refus" } }), ctx);
    expect(res.status).toBe(200);
    expect(events).toEqual(["lock"]);
    expect(merge).toHaveBeenCalledWith(ID, RID, { cs: "Refus" }, {}, expect.anything(), expect.objectContaining({ actorUserId: "u1" }));
    expect(dispatch).toHaveBeenCalledWith({ databaseId: ID, rowId: RID, before: { cs: "Envoyée" }, after: { cs: "Refus" } });
  });
  it("propage le message zod", async () => {
    const res = await PATCH(patch({ cells: {}, fields: {} }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("cells ou fields, pas les deux");
  });
  it("inclut le chemin zod dans le message", async () => {
    const res = await PATCH(patch({ cells: "x" }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^cells : /);
  });
  it("null vide une cellule", async () => {
    await PATCH(patch({ cells: { cs: null } }), ctx);
    expect(merge.mock.calls[0][2]).toEqual({ cs: null });
  });
  it("option inconnue ou colonne en lecture seule : 400, rien écrit", async () => {
    expect((await PATCH(patch({ cells: { Statut: "Zzz" } }), ctx)).status).toBe(400);
    expect((await PATCH(patch({ cells: { Pièces: [] } }), ctx)).status).toBe(400);
    expect((await PATCH(patch({}), ctx)).status).toBe(400);
    expect(merge).not.toHaveBeenCalled();
  });
  it("ligne absente : 404", async () => {
    selected = [];
    expect((await PATCH(patch({ cells: { cs: "Refus" } }), ctx)).status).toBe(404);
  });
});

describe("DELETE row", () => {
  it("supprime sous verrou et dispatche", async () => {
    const res = await DELETE(new Request("http://x", { method: "DELETE" }), ctx);
    expect(res.status).toBe(200);
    expect(events).toEqual(["lock"]);
    expect(dispatch).toHaveBeenCalledWith({ databaseId: ID, rowId: RID, before: { cs: "Envoyée" }, after: null });
  });
  it("not_found 404, scope write requis", async () => {
    del.mockRejectedValue(new RowBatchError("not_found", "Introuvable"));
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx)).status).toBe(404);
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx)).status).toBe(403);
  });
});
