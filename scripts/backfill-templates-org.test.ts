import { describe, expect, it, vi } from "vitest";
import { backfillTemplatesOrg } from "./backfill-templates-org";

function runner(counts: Array<{ rowCount: number | null; rows?: Array<Record<string, unknown>> }>) {
  const sqls: string[] = [];
  const query = vi.fn(async (sql: string) => {
    sqls.push(sql);
    return counts.shift() ?? { rowCount: 0 };
  });
  return { query, sqls };
}

describe("backfillTemplatesOrg", () => {
  it("rattache via l'espace puis via le créateur, et rapporte les restes", async () => {
    const r = runner([{ rowCount: 3 }, { rowCount: 2 }, { rowCount: 1, rows: [{ n: 4 }] }]);
    const st = await backfillTemplatesOrg(r);
    expect(st).toEqual({ fromSpace: 3, fromCreator: 2, remainingNull: 4 });
  });

  it("ne touche que les lignes NULL, jamais les modèles système, et lit joined_at", async () => {
    const r = runner([{ rowCount: 0 }, { rowCount: 0 }, { rowCount: 1, rows: [{ n: 0 }] }]);
    await backfillTemplatesOrg(r);
    for (const sql of r.sqls.slice(0, 2)) {
      expect(sql).toContain("t.organization_id IS NULL");
      expect(sql).toContain("NOT t.is_system");
    }
    expect(r.sqls[1]).toContain("joined_at");
    expect(r.sqls[1]).not.toContain("created_at");
  });

  it("propage une erreur SQL au lieu de l'avaler", async () => {
    const r = { query: vi.fn().mockRejectedValue(new Error('column "x" does not exist')) };
    await expect(backfillTemplatesOrg(r)).rejects.toThrow(/does not exist/);
  });
});
