import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ searchKb: vi.fn() }));
vi.mock("@/lib/kb/kb", () => ({ searchKb: h.searchKb }));
vi.mock("@/lib/ai/sanitize-content", () => ({
  sanitizeRagContent: (s: string) => `[${s}]`,
}));

import { createSearchHelpTool } from "../search-help-tool";

type Exec = (i: { query: string }, o: unknown) => Promise<unknown>;

beforeEach(() => {
  h.searchKb.mockReset();
});

const mk = (i: number, rerankScore: number | null, extra: Record<string, unknown> = {}) => ({
  source: `s${i}`,
  title: `t${i}`,
  chunkText: `c${i}`,
  score: 0.8,
  rerankScore,
  candidateMeanScore: null,
  ...extra,
});

describe("createSearchHelpTool", () => {
  it("appelle searchKb(query, 5, userId) et assainit le texte", async () => {
    h.searchKb.mockResolvedValue(Array.from({ length: 7 }, (_, i) => mk(i, 0.9)));
    const t = createSearchHelpTool("u1");
    const out = (await (t.execute as unknown as Exec)({ query: "kanban" }, {})) as {
      results: { title: string | null; source: string; text: string }[];
    };
    expect(h.searchKb).toHaveBeenCalledWith("kanban", 5, "u1");
    expect(out.results).toHaveLength(5);
    expect(out.results[0]).toEqual({ title: "t0", source: "s0", text: "[c0]" });
  });
  it("Salesforce : rerank très bas, results vide et note explicite", async () => {
    h.searchKb.mockResolvedValue([mk(0, 0.03), mk(1, 0.001)]);
    const out = (await (createSearchHelpTool("u1").execute as unknown as Exec)({ query: "salesforce" }, {})) as {
      results: unknown[];
      note?: string;
    };
    expect(out.results).toEqual([]);
    expect(out.note).toContain("Aucune documentation pertinente");
  });
  it("Slack faux positif : outil absent des hits, results vide et note", async () => {
    h.searchKb.mockResolvedValue([mk(0, 0.998)]);
    const out = (await (createSearchHelpTool("u1").execute as unknown as Exec)({ query: "intégration slack" }, {})) as {
      results: unknown[];
      note?: string;
    };
    expect(out.results).toEqual([]);
    expect(out.note).toContain("Aucune documentation pertinente");
  });
  it("ne garde que les hits au rerankScore >= 0.5, ordre conservé", async () => {
    h.searchKb.mockResolvedValue([mk(0, 0.9), mk(1, 0.1), mk(2, 0.5)]);
    const out = (await (createSearchHelpTool("u1").execute as unknown as Exec)({ query: "kanban" }, {})) as {
      results: { source: string }[];
      note?: string;
    };
    expect(out.results.map((r) => r.source)).toEqual(["s0", "s2"]);
    expect(out.note).toBeUndefined();
  });
  it("erreur : résultats vides et message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.searchKb.mockImplementation(async () => {
      throw new Error("x");
    });
    const t = createSearchHelpTool("u1");
    const out = await (t.execute as unknown as Exec)({ query: "kanban" }, {});
    expect(out).toEqual({
      results: [],
      error: "Recherche indisponible",
    });
  });
  it("schéma : refuse 2 et 301 caractères", () => {
    const schema = createSearchHelpTool("u1").inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ query: "ab" }).success).toBe(false);
    expect(schema.safeParse({ query: "a".repeat(301) }).success).toBe(false);
    expect(schema.safeParse({ query: "abc" }).success).toBe(true);
  });
});
