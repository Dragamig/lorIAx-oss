import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const authenticate = vi.fn();
const access = vi.fn();
const selects: unknown[][] = [];
const updates: { table: string; set: Record<string, unknown> }[] = [];
const deleteWithPair = vi.fn();
let executes = 0;

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: (...a: unknown[]) => authenticate(...a),
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("@/lib/databases/api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));
vi.mock("@/lib/databases/relation-columns", async (orig) => ({
  ...(await orig<object>()),
  deleteColumnWithPair: (...a: unknown[]) => deleteWithPair(...a),
}));
vi.mock("@/lib/databases/row-change-context", () => ({ setRowChangeContext: async () => undefined, SKIP_ROW_HISTORY: {} }));
vi.mock("@/lib/db", () => {
  const chain = () => {
    const rows = selects.shift() ?? [];
    const c: Record<string, unknown> = {};
    for (const k of ["from", "where", "orderBy", "limit"]) c[k] = () => c;
    c.then = (r: (x: unknown) => void) => r(rows);
    return c;
  };
  const tx = {
    execute: async () => void executes++,
    select: chain,
    update: (t: { cells?: unknown }) => ({
      set: (set: Record<string, unknown>) => {
        updates.push({ table: t && "cells" in (t as object) ? "rows" : "columns", set });
        return { where: () => ({ returning: async () => [{ id: "c1", name: "Statut", type: "select", position: 0, ...set }], then: (r: (x: unknown) => void) => r(undefined) }) };
      },
    }),
  };
  return { db: { transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import { PATCH, DELETE } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const COL = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id: ID, columnId: COL }) };
const user = (scopes: string[] | null = ["databases:read", "databases:write"]) => ({ user: { id: "u1", orgId: "org1", scopes } });
const patch = (body: unknown) => new Request("http://x", { method: "PATCH", body: JSON.stringify(body) });
const del = () => new Request("http://x", { method: "DELETE" });
const statut = { id: COL, databaseId: ID, name: "Statut", type: "select", position: 0, config: { options: ["A", "B", "C"], color: "x" } };
const other = { id: "o", databaseId: ID, name: "Poste", type: "text", position: 1, config: {} };

beforeEach(() => {
  vi.clearAllMocks();
  selects.length = 0;
  updates.length = 0;
  executes = 0;
  authenticate.mockResolvedValue(user());
  access.mockResolvedValue({ database: { id: ID } });
});

describe("accès", () => {
  it("403 sans scope write, 404 autre org, 404 ids non uuid", async () => {
    authenticate.mockResolvedValue(user(["databases:read"]));
    expect((await PATCH(patch({ name: "X" }), ctx)).status).toBe(403);
    expect((await DELETE(del(), ctx)).status).toBe(403);
    authenticate.mockResolvedValue(user());
    access.mockResolvedValue({ error: apiError("Base de données introuvable", 404) });
    expect((await PATCH(patch({ name: "X" }), ctx)).status).toBe(404);
    expect((await DELETE(del(), ctx)).status).toBe(404);
    expect(access).toHaveBeenLastCalledWith(expect.anything(), ID, "editor");
    expect((await DELETE(del(), { params: Promise.resolve({ id: ID, columnId: "x" }) })).status).toBe(404);
  });
});

describe("PATCH column", () => {
  it("404 colonne d'une autre base ; 400 corps vide", async () => {
    selects.push([other]);
    expect((await PATCH(patch({ name: "X" }), ctx)).status).toBe(404);
    expect((await PATCH(patch({}), ctx)).status).toBe(400);
  });

  it("403 sur une colonne formula, 400 vers un type non écrivable", async () => {
    selects.push([{ ...statut, type: "formula" }]);
    expect((await PATCH(patch({ name: "X" }), ctx)).status).toBe(403);
    selects.push([statut]);
    expect((await PATCH(patch({ type: "formula" }), ctx)).status).toBe(400);
  });

  it("renomme, refuse un doublon (casse) et un nom réservé", async () => {
    selects.push([statut, other]);
    expect((await PATCH(patch({ name: "Étape" }), ctx)).status).toBe(200);
    expect(updates[0].set).toMatchObject({ name: "Étape" });
    selects.push([statut, other]);
    expect((await PATCH(patch({ name: "poste" }), ctx)).status).toBe(400);
    selects.push([statut, other]);
    expect((await PATCH(patch({ name: "constructor" }), ctx)).status).toBe(400);
  });

  it("ajoute une option, garde les clés existantes", async () => {
    selects.push([statut], [{ id: "r1", cells: { [COL]: "A" } }]);
    const res = await PATCH(patch({ config: { options: ["A", "B", "C", "D"] } }), ctx);
    expect(res.status).toBe(200);
    expect(updates[0].set.config).toEqual({ options: ["A", "B", "C", "D"], color: "x" });
  });

  it("renomme une option et répercute sur les lignes (valeur simple et multiple)", async () => {
    selects.push(
      [{ ...statut, config: { options: ["A", "B"], multiple: true } }],
      [{ id: "r1", cells: { [COL]: ["A", "B"] } }, { id: "r2", cells: { [COL]: ["B"] } }],
    );
    const res = await PATCH(patch({ config: { options: ["Z", "B"] }, renamedOptions: { A: "Z" } }), ctx);
    expect(res.status).toBe(200);
    const rowUpdates = updates.filter((u) => u.table === "rows");
    expect(rowUpdates).toHaveLength(1);
    expect(rowUpdates[0].set.cells).toEqual({ [COL]: ["Z", "B"] });
  });

  it("refuse en 409 de retirer une option utilisée par une ligne, sans rien écrire", async () => {
    selects.push([statut], [{ id: "r1", cells: { [COL]: "C" } }]);
    const res = await PATCH(patch({ config: { options: ["A", "B"] } }), ctx);
    expect(res.status).toBe(409);
    expect(updates).toHaveLength(0);
  });

  describe("options stockées en objets { label, color }", () => {
    const objStatut = {
      ...statut,
      config: { options: [{ label: "A", color: "red" }, { label: "B", color: "blue" }, { label: "C", color: "green" }] },
    };

    it("refuse en 409 de retirer une option utilisée (comparaison sur les libellés)", async () => {
      selects.push([objStatut], [{ id: "r1", cells: { [COL]: "C" } }]);
      const res = await PATCH(patch({ config: { options: ["A", "B"] } }), ctx);
      expect(res.status).toBe(409);
      expect((await res.json()).error).toContain("C");
      expect(updates).toHaveLength(0);
    });

    it("retire une option inutilisée et garde les couleurs des options conservées", async () => {
      selects.push([objStatut], [{ id: "r1", cells: { [COL]: "A" } }]);
      expect((await PATCH(patch({ config: { options: ["A", "B", "D"] } }), ctx)).status).toBe(200);
      expect(updates[0].set.config).toEqual({
        options: [{ label: "A", color: "red" }, { label: "B", color: "blue" }, { label: "D" }],
      });
    });

    it("renomme en gardant la couleur et répercute sur les lignes", async () => {
      selects.push([objStatut], [{ id: "r1", cells: { [COL]: "A" } }]);
      const res = await PATCH(patch({ config: { options: ["Z", "B", "C"] }, renamedOptions: { A: "Z" } }), ctx);
      expect(res.status).toBe(200);
      expect((updates.find((u) => u.table === "columns")!.set.config as { options: unknown[] }).options[0]).toEqual({ label: "Z", color: "red" });
      expect(updates.find((u) => u.table === "rows")!.set.cells).toEqual({ [COL]: "Z" });
    });
  });

  it("retire une option inutilisée", async () => {
    selects.push([statut], [{ id: "r1", cells: { [COL]: "A" } }]);
    expect((await PATCH(patch({ config: { options: ["A", "B"] } }), ctx)).status).toBe(200);
  });

  it("400 sur renamedOptions incohérent ou config invalide", async () => {
    selects.push([statut]);
    expect((await PATCH(patch({ config: { options: ["A", "B", "C"] }, renamedOptions: { Q: "A" } }), ctx)).status).toBe(400);
    selects.push([statut]);
    expect((await PATCH(patch({ config: { options: ["A", "A"] } }), ctx)).status).toBe(400);
  });

  it("renommer A en C déjà présent sur un multiple ne produit pas de doublon", async () => {
    selects.push(
      [{ ...statut, config: { options: ["A", "C"], multiple: true } }],
      [{ id: "r1", cells: { [COL]: ["A", "C"] } }],
    );
    const res = await PATCH(patch({ config: { options: ["C"] }, renamedOptions: { A: "C" } }), ctx);
    expect(res.status).toBe(200);
    expect(updates.filter((u) => u.table === "rows")[0].set.cells).toEqual({ [COL]: ["C"] });
  });

  it("changement de type compatible : cellules vides ou valides acceptées", async () => {
    selects.push(
      [{ ...statut, type: "text", config: {} }],
      [{ id: "r1", cells: { [COL]: 12 } }, { id: "r2", cells: { [COL]: null } }, { id: "r3", cells: {} }],
    );
    expect((await PATCH(patch({ type: "number" }), ctx)).status).toBe(200);
    expect(updates).toHaveLength(1);
  });

  it("changement de type incompatible : 409 avec le nombre de lignes, rien d'écrit", async () => {
    selects.push(
      [{ ...statut, type: "text", config: {} }],
      [{ id: "r1", cells: { [COL]: "abc" } }, { id: "r2", cells: { [COL]: 5 } }, { id: "r3", cells: { [COL]: "" } }, { id: "r4", cells: { [COL]: "x" } }],
    );
    const res = await PATCH(patch({ type: "number" }), ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("2 ligne(s)");
    expect(updates).toHaveLength(0);
  });

  it("select multiple vers text : 409 ; select simple vers text : 200", async () => {
    selects.push([{ ...statut, config: { options: ["A"], multiple: true } }], [{ id: "r1", cells: { [COL]: ["A"] } }]);
    expect((await PATCH(patch({ type: "text" }), ctx)).status).toBe(409);
    selects.push([statut], [{ id: "r1", cells: { [COL]: "A" } }]);
    expect((await PATCH(patch({ type: "text" }), ctx)).status).toBe(200);
  });

  it("changement de type : config repartie de zéro", async () => {
    selects.push([statut]);
    const res = await PATCH(patch({ type: "text" }), ctx);
    expect(res.status).toBe(200);
    expect(updates[0].set).toMatchObject({ type: "text", config: {} });
  });
});

describe("DELETE column", () => {
  it("supprime via deleteColumnWithPair sans la jumelle", async () => {
    selects.push([statut]);
    const res = await DELETE(del(), ctx);
    expect(res.status).toBe(200);
    expect(deleteWithPair).toHaveBeenCalledWith(expect.anything(), { databaseId: ID, columnId: COL, alsoDeleteInverse: false });
  });
  it("404 colonne absente, 403 colonne formula ou relation", async () => {
    selects.push([]);
    expect((await DELETE(del(), ctx)).status).toBe(404);
    selects.push([{ ...statut, type: "relation" }]);
    expect((await DELETE(del(), ctx)).status).toBe(403);
    expect(deleteWithPair).not.toHaveBeenCalled();
  });
});

describe("vues groupées par la colonne", () => {
  it("DELETE retire groupByColumnId des vues (verrou + nettoyage)", async () => {
    selects.push([statut]);
    expect((await DELETE(del(), ctx)).status).toBe(200);
    expect(executes).toBe(2);
  });

  it("PATCH select vers text retire groupByColumnId (verrou + nettoyage)", async () => {
    selects.push([statut, other], []);
    expect((await PATCH(patch({ type: "text" }), ctx)).status).toBe(200);
    expect(executes).toBe(2);
  });
});
