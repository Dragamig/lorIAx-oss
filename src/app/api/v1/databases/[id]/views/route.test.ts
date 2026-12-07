import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const access = vi.fn();
const selects: unknown[][] = [];
const inserted: Record<string, unknown>[] = [];
const updates: Record<string, unknown>[] = [];
let insertError: unknown = null;

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));
vi.mock("@/lib/databases/view-access", () => ({ lockDatabaseViews: async () => undefined }));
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
    update: () => ({ set: (s: Record<string, unknown>) => ({ where: async () => void updates.push(s) }) }),
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        returning: async () => {
          if (insertError) throw insertError;
          inserted.push(v);
          return [{ id: "v1", createdAt: new Date(0), updatedAt: new Date(0), ...v }];
        },
      }),
    }),
  };
  return { db: { select: chain, transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import { GET, POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: ID }) };
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({ user: { id: "u1", orgId: "org1", scopes } });
const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const get = () => new Request("http://x");
const cols = [
  { id: "c-statut", name: "Statut", type: "select" },
  { id: "c-poste", name: "Poste", type: "text" },
];

beforeEach(() => {
  vi.clearAllMocks();
  selects.length = 0;
  inserted.length = 0;
  updates.length = 0;
  insertError = null;
  authenticate.mockResolvedValue(user());
  access.mockResolvedValue({ database: { id: ID } });
});

describe("accès", () => {
  it("403 sans scope, 404 autre org, 404 id non uuid", async () => {
    authenticate.mockResolvedValue(user(["databases:write"]));
    expect((await GET(get(), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await POST(post({ name: "V", type: "table" }), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user());
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await GET(get(), ctx)).status).toBe(404);
    expect((await POST(post({ name: "V", type: "table" }), ctx)).status).toBe(404);
    expect((await GET(get(), { params: Promise.resolve({ id: "x" }) })).status).toBe(404);
  });
});

describe("GET views", () => {
  it("expose grid sous le nom table et kanban, sans isPublic ni publicToken", async () => {
    selects.push([
      { id: "a", name: "Tableau", type: "grid", config: {}, isDefault: true, position: 0, isPublic: true, publicToken: "secret", createdAt: new Date(0), updatedAt: new Date(0) },
      { id: "b", name: "Kanban", type: "kanban", config: { groupByColumnId: "c-statut" }, isDefault: false, position: 1, createdAt: new Date(0), updatedAt: new Date(0) },
    ]);
    const res = await GET(get(), ctx);
    const json = await res.json();
    expect(json.data.map((v: { type: string }) => v.type)).toEqual(["table", "kanban"]);
    expect(json.data[1].groupByColumnId).toBe("c-statut");
    expect(JSON.stringify(json)).not.toMatch(/secret|publicToken|isPublic/);
    expect(json.meta.total).toBe(2);
  });
});

describe("POST views", () => {
  it("crée un kanban groupé par nom de colonne select, stocke l'id, scope shared", async () => {
    selects.push(cols, [{ max: 1 }]);
    const res = await POST(post({ name: "Suivi", type: "kanban", groupByColumnId: "Statut" }), ctx);
    expect(res.status).toBe(201);
    expect(inserted[0]).toMatchObject({ type: "kanban", scope: "shared", position: 2, createdBy: "u1" });
    expect((inserted[0].config as Record<string, unknown>).groupByColumnId).toBe("c-statut");
    expect((await res.json()).data.type).toBe("kanban");
  });

  it("accepte groupByColumnId par id", async () => {
    selects.push(cols, [{ max: -1 }]);
    expect((await POST(post({ name: "K", type: "kanban", groupByColumnId: "c-statut" }), ctx)).status).toBe(201);
  });

  it("refuse groupByColumnId non select, inconnu, ou sur une table (400)", async () => {
    selects.push(cols);
    expect((await POST(post({ name: "K", type: "kanban", groupByColumnId: "Poste" }), ctx)).status).toBe(400);
    selects.push(cols);
    expect((await POST(post({ name: "K", type: "kanban", groupByColumnId: "Nope" }), ctx)).status).toBe(400);
    expect((await POST(post({ name: "T", type: "table", groupByColumnId: "Statut" }), ctx)).status).toBe(400);
    expect(inserted).toHaveLength(0);
  });

  it("table : type grid stocké ; types non exposés et champs publics refusés", async () => {
    selects.push([{ max: 0 }]);
    expect((await POST(post({ name: "T", type: "table" }), ctx)).status).toBe(201);
    expect(inserted[0]).toMatchObject({ type: "grid" });
    expect((await POST(post({ name: "G", type: "gallery" }), ctx)).status).toBe(400);
    expect((await POST(post({ name: "T2", type: "table", isPublic: true }), ctx)).status).toBe(400);
    expect((await POST(post({ name: "T2", type: "table", scope: "personal" }), ctx)).status).toBe(400);
  });

  it("isDefault démarque les autres défauts ; nom en double : 409", async () => {
    selects.push([{ max: 0 }]);
    await POST(post({ name: "D", type: "table", isDefault: true }), ctx);
    expect(updates[0]).toEqual({ isDefault: false });
    selects.push([{ max: 0 }]);
    insertError = { code: "23505" };
    expect((await POST(post({ name: "D", type: "table" }), ctx)).status).toBe(409);
  });
});
