import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const access = vi.fn();
const dispatch = vi.fn();
const createRow = vi.fn();
const events: string[] = [];
let storedRows: unknown[] = [];
const columns = [
  { id: "cs", name: "Statut", type: "select", config: { options: ["Envoyée", "Refus"] } },
  { id: "cn", name: "Poste", type: "text", config: null },
  { id: "ca", name: "Pièces", type: "attachment", config: null },
];

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));
vi.mock("@/lib/automations/dispatch-row-events", () => ({ dispatchRowEvents: (...a: unknown[]) => dispatch(...a) }));
vi.mock("@/lib/databases/row-writes", () => ({ createDatabaseRow: (...a: unknown[]) => createRow(...a) }));
vi.mock("@/lib/databases/api-rows", async (orig) => {
  const real = await orig<typeof import("@/lib/databases/api-rows")>();
  return {
    ...real,
    loadApiColumns: async () => columns,
    loadRowsForQuery: async () => storedRows,
    withDatabaseLock: async (_id: string, fn: (tx: unknown) => unknown) => {
      events.push("lock");
      return fn({ tx: true });
    },
  };
});

import { GET, POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: ID }) };
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({ user: { id: "u1", orgId: "o1", scopes } });
const post = (body: unknown) => new Request("http://x/r", { method: "POST", body: JSON.stringify(body) });
const get = (qs = "") => new Request(`http://x/r${qs}`);
const d = new Date("2026-01-01");
const row = (id: string, position: number, cells: Record<string, unknown>) => ({ id, position, cells, createdAt: d, updatedAt: d });

beforeEach(() => {
  vi.clearAllMocks();
  events.length = 0;
  authenticate.mockResolvedValue(user());
  access.mockResolvedValue({ database: { id: ID } });
  createRow.mockImplementation(async (_id: string, cells: Record<string, unknown>) => {
    events.push("create");
    return row(`r${events.length}`, 0, cells);
  });
  storedRows = [
    row("a", 0, { cs: "Envoyée", cn: "Dev" }),
    row("b", 1, { cs: "Refus", cn: "Ops" }),
    row("c", 2, { cs: "Envoyée", cn: "Data" }),
  ];
});

describe("GET rows", () => {
  it("scope et accès inter-org", async () => {
    authenticate.mockResolvedValue(user(["databases:write"]));
    expect((await GET(get(), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user());
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await GET(get(), ctx)).status).toBe(404);
    expect(access).toHaveBeenCalledWith(expect.anything(), ID, "viewer");
  });
  it("renvoie cells et fields", async () => {
    const json = await (await GET(get(), ctx)).json();
    expect(json.data).toHaveLength(3);
    expect(json.data[0].cells.cs).toBe("Envoyée");
    expect(json.data[0].fields.Statut).toBe("Envoyée");
  });
  it("where[Statut]", async () => {
    const json = await (await GET(get("?where%5BStatut%5D=Envoy%C3%A9e"), ctx)).json();
    expect(json.data.map((r: { id: string }) => r.id)).toEqual(["a", "c"]);
  });
  it("filter JSON", async () => {
    const f = { type: "group", conjunction: "and", children: [{ type: "condition", columnId: "Poste", operator: "is", value: "Ops" }] };
    const json = await (await GET(get(`?filter=${encodeURIComponent(JSON.stringify(f))}`), ctx)).json();
    expect(json.data.map((r: { id: string }) => r.id)).toEqual(["b"]);
  });
  it("filtre invalide 400", async () => {
    expect((await GET(get("?filter=%7Bnope"), ctx)).status).toBe(400);
    expect((await GET(get("?where%5BInconnue%5D=1"), ctx)).status).toBe(400);
  });
  it("tri desc et colonne non triable 400", async () => {
    const json = await (await GET(get("?sort=Poste:desc"), ctx)).json();
    expect(json.data.map((r: { id: string }) => r.id)).toEqual(["b", "a", "c"]);
    expect((await GET(get("?sort=Pi%C3%A8ces:asc"), ctx)).status).toBe(400);
  });
  it("pagination par curseur, limites", async () => {
    const j1 = await (await GET(get("?limit=2"), ctx)).json();
    expect(j1.data).toHaveLength(2);
    expect(j1.meta.hasMore).toBe(true);
    const j2 = await (await GET(get(`?limit=2&cursor=${j1.meta.cursor}`), ctx)).json();
    expect(j2.data.map((r: { id: string }) => r.id)).toEqual(["c"]);
    expect(j2.meta.cursor).toBeNull();
    expect((await GET(get("?limit=501"), ctx)).status).toBe(400);
    expect((await GET(get("?limit=0"), ctx)).status).toBe(400);
    const bad = await GET(get("?cursor=bad"), ctx);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("Curseur expiré");
  });
  it("plus de 10 000 lignes : 422", async () => {
    storedRows = Array.from({ length: 10_001 }, (_, i) => row(`x${i}`, i, {}));
    expect((await GET(get(), ctx)).status).toBe(422);
  });
});

describe("POST rows", () => {
  it("scope manquant 403, accès refusé 404", async () => {
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await POST(post({ cells: {} }), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user());
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await POST(post({ cells: {} }), ctx)).status).toBe(404);
    expect(createRow).not.toHaveBeenCalled();
  });
  it("crée une ligne par nom de colonne, sous verrou, et dispatche", async () => {
    const res = await POST(post({ fields: { Statut: "Envoyée", Poste: "Dev" } }), ctx);
    expect(res.status).toBe(201);
    expect(events[0]).toBe("lock");
    expect(createRow).toHaveBeenCalledWith(ID, { cs: "Envoyée", cn: "Dev" }, { tx: true }, expect.objectContaining({ actorUserId: "u1" }));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect((await res.json()).data.fields.Statut).toBe("Envoyée");
  });
  it("lot de 100 accepté, dispatch par ligne", async () => {
    const res = await POST(post(Array.from({ length: 100 }, () => ({ cells: { Poste: "x" } }))), ctx);
    expect(res.status).toBe(201);
    expect(createRow).toHaveBeenCalledTimes(100);
    expect(dispatch).toHaveBeenCalledTimes(100);
  });
  it("101 refusées", async () => {
    expect((await POST(post(Array.from({ length: 101 }, () => ({ cells: {} }))), ctx)).status).toBe(400);
    expect(createRow).not.toHaveBeenCalled();
  });
  it("lot partiellement invalide : rien écrit, détail par index", async () => {
    const res = await POST(post([{ cells: { Poste: "ok" } }, { cells: { Statut: "Inconnu" } }, { cells: { Pièces: [] } }]), ctx);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.details.map((x: { index: number }) => x.index)).toEqual([1, 2]);
    expect(createRow).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("propage le message zod (cells et fields), avec l'index en lot", async () => {
    const res = await POST(post({ cells: {}, fields: {} }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("cells ou fields, pas les deux");
    const res2 = await POST(post([{ cells: { Poste: "ok" } }, { cells: {}, fields: {} }]), ctx);
    const j2 = await res2.json();
    expect(j2.details).toEqual([{ index: 1, error: "cells ou fields, pas les deux" }]);
    expect(j2.error).toContain("ligne 1");
  });
  it("inclut le chemin zod dans le message", async () => {
    const res = await POST(post({ cells: "x" }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("cells : ");
  });
});
