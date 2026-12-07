import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

/**
 * R6 (V14.2.3) : une base dont l'espace dépasse le plafond du fournisseur ne
 * doit atteindre le modèle par aucun outil du chat quand ce fournisseur est cloud.
 */
const requireOrgScoped = vi.fn();
const state = { classification: "internal" as string, rows: [{ id: "r1", cells: { c1: "CONTENU-SENSIBLE" }, position: 0 }] };

vi.mock("@/lib/auth/require-org-scoped", () => {
  class OrgScopeError extends Error {}
  return { requireOrgScoped: (...a: unknown[]) => requireOrgScoped(...a), OrgScopeError };
});
vi.mock("@/lib/db", () => {
  // Chaîne drizzle minimale : la forme de la requête décide de la réponse.
  const chain = (kind: string) => {
    const node: Record<string, unknown> = {};
    const result = () =>
      kind === "class"
        ? [{ id: "11111111-1111-4111-8111-111111111111", classification: state.classification }]
        : kind === "rows"
          ? state.rows
          : [{ id: "d1" }];
    node.innerJoin = () => chain("class");
    node.where = () => {
      const w: Record<string, unknown> = {
        limit: async () => result(),
        orderBy: () => ({ limit: async () => state.rows }),
        then: (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res),
      };
      return w;
    };
    return node;
  };
  return {
    db: {
      insert: () => ({ values: async () => undefined }),
      select: () => ({ from: () => chain("plain") }),
    },
  };
});
vi.mock("@/lib/db/schema-ai-proposals", () => ({ aiToolCalls: {} }));
const listAccessibleDatabases = vi.fn();
vi.mock("@/lib/databases/list-databases", () => ({
  listAccessibleDatabases: (...a: unknown[]) => listAccessibleDatabases(...a),
  getDatabaseColumns: vi.fn().mockResolvedValue([{ id: "c1", name: "Notes", type: "text" }]),
  getDatabaseSummary: vi.fn().mockResolvedValue({ id: "d1", name: "Base", rowCount: 1 }),
}));
vi.mock("@/lib/databases/attachment-cell-guard", () => ({
  neutralizeUnreadableMediaCells: async (_t: unknown, rows: unknown[]) => rows,
}));

import { buildReadTools } from "../read-tools";
import type { ChatToolContext } from "../context";

const base = { user: { id: "u1" }, orgId: "org1", spaceIds: ["s1"], admin: true, req: {} as NextRequest };
const cloud = { ...base, locality: "cloud" } as unknown as ChatToolContext;
const local = { ...base, locality: "local" } as unknown as ChatToolContext;
const opts = { toolCallId: "t", messages: [] } as never;
const DB = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  state.classification = "internal";
  requireOrgScoped.mockResolvedValue({ orgId: "org1", spaceId: "s1", permission: "admin" });
  listAccessibleDatabases.mockResolvedValue([]);
});

describe("outils du chat sur les bases : plafond de classification", () => {
  for (const level of ["confidential", "secret"]) {
    it(`fournisseur cloud : query_rows sur un espace ${level} ne renvoie aucune ligne`, async () => {
      state.classification = level;
      const r = await buildReadTools(cloud).query_rows.execute!({ databaseId: DB }, opts);
      expect(JSON.stringify(r)).not.toContain("CONTENU-SENSIBLE");
      expect(r).toHaveProperty("error");
    });

    it(`fournisseur cloud : describe_database et find_duplicates refusés (${level})`, async () => {
      state.classification = level;
      const t = buildReadTools(cloud);
      const d = await t.describe_database.execute!({ databaseId: DB }, opts);
      const f = await t.find_duplicates.execute!({ databaseId: DB, keyColumnIds: ["c1"] }, opts);
      expect(d).toHaveProperty("error");
      expect(f).toHaveProperty("error");
      expect(JSON.stringify([d, f])).not.toContain("CONTENU-SENSIBLE");
    });
  }

  it("fournisseur cloud : un espace interne reste lisible", async () => {
    const r = (await buildReadTools(cloud).query_rows.execute!({ databaseId: DB }, opts)) as { rows?: unknown[] };
    expect(r.rows).toHaveLength(1);
  });

  it("fournisseur local : un espace secret reste lisible", async () => {
    state.classification = "secret";
    const r = (await buildReadTools(local).query_rows.execute!({ databaseId: DB }, opts)) as { rows?: unknown[] };
    expect(r.rows).toHaveLength(1);
  });

  it("contexte sans nature de fournisseur : traité comme cloud (fail-closed)", async () => {
    state.classification = "confidential";
    const ctx = { ...base } as unknown as ChatToolContext;
    const r = await buildReadTools(ctx).query_rows.execute!({ databaseId: DB }, opts);
    expect(r).toHaveProperty("error");
  });

  it("list_databases transmet la nature du fournisseur à la liste", async () => {
    await buildReadTools(cloud).list_databases.execute!({}, opts);
    expect(listAccessibleDatabases).toHaveBeenCalledWith(expect.objectContaining({ locality: "cloud" }));
    await buildReadTools(local).list_databases.execute!({}, opts);
    expect(listAccessibleDatabases).toHaveBeenLastCalledWith(expect.objectContaining({ locality: "local" }));
  });
});
