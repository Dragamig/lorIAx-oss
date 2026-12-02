import { describe, it, expect, vi, beforeEach } from "vitest";

const execute = vi.fn();
const isEmbeddingConfiguredAsync = vi.fn();
const generateEmbedding = vi.fn();
const rerankCandidatesScored = vi.fn();

vi.mock("@/lib/db", () => ({ db: { execute: (...a: unknown[]) => execute(...a) } }));
vi.mock("@/lib/ai/embeddings", () => ({
  isEmbeddingConfiguredAsync: () => isEmbeddingConfiguredAsync(),
  generateEmbedding: (...a: unknown[]) => generateEmbedding(...a),
}));
vi.mock("@/lib/ai/embedding-dimensions", () => ({
  getActiveEmbeddingDimension: vi.fn().mockResolvedValue(1024),
}));
vi.mock("@/lib/ai/rerank", () => ({
  fetchLimitForRerank: (limit: number) => Math.max(limit, Math.min(limit * 4, 40)),
  rerankCandidatesScored: (...a: unknown[]) => rerankCandidatesScored(...a),
}));
vi.mock("@/lib/ai/provider-resolver", () => ({
  instanceProviderScope: vi.fn().mockResolvedValue("instance"),
}));
vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { searchKb } from "./kb";

const vecRows = [0.8, 0.6, 0.4, 0.2].map((score, i) => ({
  source: `s${i}`,
  title: `t${i}`,
  chunk_text: `texte ${i}`,
  score,
}));

beforeEach(() => {
  vi.clearAllMocks();
  isEmbeddingConfiguredAsync.mockResolvedValue(true);
  generateEmbedding.mockResolvedValue([0.1, 0.2]);
});

describe("searchKb", () => {
  it("joint rerankScore et candidateMeanScore", async () => {
    execute.mockResolvedValue({ rows: vecRows });
    rerankCandidatesScored.mockImplementation(async (_q, items) => ({
      items: [
        { item: items[2], score: 0.99 },
        { item: items[0], score: 0.01 },
      ],
      reranked: true,
    }));
    const hits = await searchKb("q", 2);
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => h.rerankScore)).toEqual([0.99, 0.01]);
    expect(hits[0].candidateMeanScore).toBeCloseTo(0.5);
    expect(hits[1].candidateMeanScore).toBeCloseTo(0.5);
    expect(hits[0].score).toBe(0.4);
  });

  it("reranker inactif : rerankScore null", async () => {
    execute.mockResolvedValue({ rows: vecRows });
    rerankCandidatesScored.mockImplementation(async (_q, items) => ({
      items: items.slice(0, 2).map((item: unknown) => ({ item, score: null })),
      reranked: false,
    }));
    const hits = await searchKb("q", 2);
    expect(hits.map((h) => h.rerankScore)).toEqual([null, null]);
    expect(hits[0].candidateMeanScore).toBeCloseTo(0.5);
  });

  it("chemin ILIKE : score 0, candidateMeanScore null", async () => {
    isEmbeddingConfiguredAsync.mockResolvedValue(false);
    execute.mockResolvedValue({
      rows: [{ source: "a", title: null, chunk_text: "x" }],
    });
    rerankCandidatesScored.mockImplementation(async (_q, items) => ({
      items: items.map((item: unknown) => ({ item, score: null })),
      reranked: false,
    }));
    const hits = await searchKb("q", 2);
    expect(hits).toHaveLength(1);
    expect(hits[0].score).toBe(0);
    expect(hits[0].candidateMeanScore).toBeNull();
    expect(hits[0].rerankScore).toBeNull();
  });
});
