import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const access = vi.fn();
const updateSet = vi.fn();
const updateReturning = vi.fn();

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));
vi.mock("@/lib/db", () => {
  const chain = (rows: unknown[]) => {
    const c: Record<string, unknown> = {};
    for (const k of ["from", "where", "orderBy", "limit"]) c[k] = () => c;
    c.then = (r: (x: unknown) => void) => r(rows);
    return c;
  };
  let n = 0;
  return {
    db: {
      select: () => chain(n++ % 2 === 0 ? [{ id: "c1", name: "Poste", type: "text", config: {}, position: 0 }] : [{ n: 4 }]),
      update: () => ({
        set: (v: unknown) => {
          updateSet(v);
          return { where: () => ({ returning: () => updateReturning(), then: (r: (x: unknown) => void) => r(undefined) }) };
        },
      }),
    },
  };
});

import { GET, PATCH, DELETE } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const dbRow = {
  id: ID,
  spaceId: "s1",
  name: "Candidatures",
  description: null,
  icon: null,
  createdBy: "u1",
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({
  user: { id: "u1", orgId: "org1", scopes },
});
const ctx = (id = ID) => ({ params: Promise.resolve({ id }) });
const patch = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api/v1/databases/" + ID, {
    method: "PATCH",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers,
  });
const req = (m = "GET") => new Request("http://x/api/v1/databases/" + ID, { method: m });

beforeEach(() => {
  vi.clearAllMocks();
  authenticate.mockResolvedValue(user());
  access.mockResolvedValue({ database: dbRow });
  updateReturning.mockResolvedValue([{ ...dbRow, name: "Nouveau" }]);
});

describe("/api/v1/databases/{id}", () => {
  it("401 sans clé", async () => {
    authenticate.mockResolvedValue({ error: apiError("Non authentifié", 401) });
    expect((await GET(req(), ctx())).status).toBe(401);
  });

  it("403 sans scope : lecture et écritures", async () => {
    authenticate.mockResolvedValue(user(["databases:write"]));
    expect((await GET(req(), ctx())).status).toBe(403);
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await PATCH(patch({ name: "x" }), ctx())).status).toBe(403);
    expect((await DELETE(req("DELETE"), ctx())).status).toBe(403);
    expect(updateSet).not.toHaveBeenCalled();
  });

  it("404 hors organisation (ou absente, archivée) sur chaque méthode", async () => {
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await GET(req(), ctx())).status).toBe(404);
    expect((await PATCH(patch({ name: "x" }), ctx())).status).toBe(404);
    expect((await DELETE(req("DELETE"), ctx())).status).toBe(404);
    expect(updateSet).not.toHaveBeenCalled();
  });

  it("PATCH rogne le nom et refuse un nom d'espaces seuls", async () => {
    expect((await PATCH(patch({ name: "  Nouveau  " }), ctx())).status).toBe(200);
    expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({ name: "Nouveau" }));
    expect((await PATCH(patch({ name: "   " }), ctx())).status).toBe(400);
  });

  it("404 pour un id qui n'est pas un uuid", async () => {
    expect((await GET(req(), ctx("nope"))).status).toBe(404);
    expect(access).not.toHaveBeenCalled();
  });

  it("GET renvoie la base, ses colonnes et le nombre de lignes", async () => {
    const res = await GET(req(), ctx());
    expect(res.status).toBe(200);
    const d = (await res.json()).data;
    expect(d.name).toBe("Candidatures");
    expect(d.columns).toHaveLength(1);
    expect(d.rowCount).toBe(4);
    expect(access).toHaveBeenCalledWith(expect.anything(), ID, "viewer");
  });

  it("PATCH modifie avec droit editor", async () => {
    const res = await PATCH(patch({ name: "Nouveau" }), ctx());
    expect(res.status).toBe(200);
    expect((await res.json()).data.name).toBe("Nouveau");
    expect(access).toHaveBeenCalledWith(expect.anything(), ID, "editor");
  });

  it("PATCH 400 sur corps invalide ou vide", async () => {
    expect((await PATCH(patch({ name: "" }), ctx())).status).toBe(400);
    expect((await PATCH(patch({}), ctx())).status).toBe(400);
    expect((await PATCH(patch("pas json"), ctx())).status).toBe(400);
  });

  it("PATCH 413 au-delà de 1 Mo", async () => {
    expect((await PATCH(patch("x", { "content-length": String(2 * 1024 * 1024) }), ctx())).status).toBe(413);
  });

  it("DELETE archive (archivedAt) et ne supprime pas", async () => {
    const res = await DELETE(req("DELETE"), ctx());
    expect(res.status).toBe(200);
    expect(updateSet).toHaveBeenCalledTimes(1);
    expect(updateSet.mock.calls[0][0].archivedAt).toBeInstanceOf(Date);
    expect((await res.json()).data).toEqual({ id: ID, archived: true });
  });
});
