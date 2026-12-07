import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const access = vi.fn();
const selects: unknown[][] = [];
const inserted: unknown[] = [];

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));
vi.mock("@/lib/db", () => {
  const chain = () => {
    const rows = selects.shift() ?? [];
    const c: Record<string, unknown> = {};
    for (const k of ["from", "where", "orderBy", "limit"]) c[k] = () => c;
    c.then = (r: (x: unknown) => void) => r(rows);
    return c;
  };
  const tx = {
    execute: async () => undefined,
    select: chain,
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        inserted.push(v);
        return { returning: async () => [{ id: "new", ...v }] };
      },
    }),
  };
  return { db: { select: chain, transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import { GET, POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: ID }) };
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({ user: { id: "u1", orgId: "org1", scopes } });
const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  selects.length = 0;
  inserted.length = 0;
  authenticate.mockResolvedValue(user());
  access.mockResolvedValue({ database: { id: ID } });
});

describe("GET columns", () => {
  it("401 sans clé, 403 sans scope read", async () => {
    authenticate.mockResolvedValue({ error: apiError("Non authentifié", 401) });
    expect((await GET(new Request("http://x"), ctx)).status).toBe(401);
    authenticate.mockResolvedValue(user(["databases:write"]));
    expect((await GET(new Request("http://x"), ctx)).status).toBe(403);
  });
  it("404 si accès refusé (autre org) et jamais de lecture", async () => {
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await GET(new Request("http://x"), ctx)).status).toBe(404);
    expect(access).toHaveBeenCalledWith(expect.anything(), ID, "viewer");
  });
  it("liste les colonnes", async () => {
    selects.push([{ id: "c1", name: "Statut", type: "select", config: { options: ["A"] }, position: 0 }]);
    const res = await GET(new Request("http://x"), ctx);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toHaveLength(1);
    expect(json.meta.total).toBe(1);
  });
});

describe("POST columns", () => {
  it("403 sans scope write, 404 id non uuid, 404 autre org (editor demandé)", async () => {
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await POST(post({ name: "A", type: "text" }), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user());
    expect((await POST(post({ name: "A", type: "text" }), { params: Promise.resolve({ id: "x" }) })).status).toBe(404);
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await POST(post({ name: "A", type: "text" }), ctx)).status).toBe(404);
    expect(access).toHaveBeenLastCalledWith(expect.anything(), ID, "editor");
  });

  it.each(["text", "number", "date", "select", "checkbox", "url", "email"])("crée une colonne %s", async (type) => {
    selects.push([{ name: "Existante", position: 2 }]);
    const res = await POST(post({ name: "Nouvelle", type, config: type === "select" ? { options: ["A", "B"] } : {} }), ctx);
    expect(res.status).toBe(201);
    expect(inserted[0]).toMatchObject({ databaseId: ID, name: "Nouvelle", type, position: 3 });
  });

  it("refuse formula, relation et types inconnus en 400", async () => {
    for (const type of ["formula", "relation", "attachment", "nimportequoi"]) {
      expect((await POST(post({ name: "X", type }), ctx)).status).toBe(400);
    }
    expect(inserted).toHaveLength(0);
  });

  it("400 sur nom en double (casse), nom réservé, config invalide", async () => {
    selects.push([{ name: "Statut", position: 0 }]);
    expect((await POST(post({ name: "statut", type: "text" }), ctx)).status).toBe(400);
    expect((await POST(post({ name: "__proto__", type: "text" }), ctx)).status).toBe(400);
    expect((await POST(post({ name: "S", type: "select", config: { options: ["a", "a"] } }), ctx)).status).toBe(400);
    expect(inserted).toHaveLength(0);
  });

  it("ne retient pas inverseColumnId ni targetDatabaseId", async () => {
    selects.push([]);
    await POST(post({ name: "S", type: "select", config: { options: ["a"], inverseColumnId: "z", targetDatabaseId: "t" } }), ctx);
    expect(inserted[0]).toMatchObject({ config: { options: ["a"] } });
  });
});
