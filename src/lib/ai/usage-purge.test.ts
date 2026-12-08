import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  updates: [] as unknown[],
  deletes: 0,
  selects: 0,
  /** Tailles successives des lots rendus par select ; vide = plus rien. */
  batches: [] as number[],
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            h.selects++;
            const n = h.batches.shift() ?? 0;
            return Array.from({ length: n }, (_, i) => ({ id: `id-${h.selects}-${i}` }));
          },
        }),
      }),
    }),
    update: () => ({
      set: (v: unknown) => {
        h.updates.push(v);
        return { where: async () => undefined };
      },
    }),
    delete: () => {
      h.deletes++;
      return { where: async () => undefined };
    },
  },
}));
vi.mock("@/lib/db/schema", () => ({
  aiUsageLogs: { id: "id", createdAt: "createdAt", requestBody: "requestBody", responseBody: "responseBody" },
}));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { purgeAiUsageLogs, retentionDays, AI_USAGE_PURGE_BATCH, AI_USAGE_PURGE_MAX_BATCHES } from "./usage-purge";

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

describe("rétention de ai_usage_logs", () => {
  beforeEach(() => {
    h.updates = [];
    h.deletes = 0;
    h.selects = 0;
    h.batches = [];
  });
  it("défauts, plancher, 0 = illimité, invalide = défaut", () => {
    expect(retentionDays(undefined, 30)).toBe(30);
    expect(retentionDays("90", 30)).toBe(90);
    expect(retentionDays("1", 30)).toBe(7);
    expect(retentionDays("0", 30)).toBeNull();
    expect(retentionDays("x", 30)).toBe(30);
    expect(retentionDays("-2", 30)).toBe(30);
  });
  it("vide les corps puis supprime les lignes, un lot partiel termine la boucle", async () => {
    h.batches = [3, 2];
    const r = await purgeAiUsageLogs(new Date(), env({}));
    expect(r).toEqual({ bodiesCleared: 3, rowsDeleted: 2 });
    expect(h.updates).toEqual([{ requestBody: null, responseBody: null }]);
    expect(h.deletes).toBe(1);
  });
  it("traite par lots de la taille bornée jusqu'à épuisement", async () => {
    h.batches = [AI_USAGE_PURGE_BATCH, AI_USAGE_PURGE_BATCH, 10, 0];
    const r = await purgeAiUsageLogs(new Date(), env({ AI_USAGE_LOG_RETENTION_DAYS: "0" }));
    expect(r.bodiesCleared).toBe(2 * AI_USAGE_PURGE_BATCH + 10);
    expect(h.updates).toHaveLength(3);
  });
  it("borne le nombre de lots par passage", async () => {
    h.batches = Array.from({ length: 200 }, () => AI_USAGE_PURGE_BATCH);
    const r = await purgeAiUsageLogs(new Date(), env({ AI_USAGE_LOG_RETENTION_DAYS: "0" }));
    expect(h.updates).toHaveLength(AI_USAGE_PURGE_MAX_BATCHES);
    expect(r.bodiesCleared).toBe(AI_USAGE_PURGE_MAX_BATCHES * AI_USAGE_PURGE_BATCH);
  });
  it("ne fait rien quand les deux rétentions sont désactivées", async () => {
    const r = await purgeAiUsageLogs(new Date(), env({ AI_USAGE_BODY_RETENTION_DAYS: "0", AI_USAGE_LOG_RETENTION_DAYS: "0" }));
    expect(r).toEqual({ bodiesCleared: 0, rowsDeleted: 0 });
    expect(h.selects).toBe(0);
    expect(h.updates).toHaveLength(0);
    expect(h.deletes).toBe(0);
  });
});
