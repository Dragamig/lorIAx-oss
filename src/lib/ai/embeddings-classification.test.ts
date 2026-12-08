import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  doc: { id: "d1", contentText: "texte", classification: "confidential" } as Record<string, unknown>,
  kind: "mistral" as "mistral" | "ollama",
  baseUrl: null as string | null,
  locality: "cloud" as "local" | "cloud",
  deleted: 0,
  fetch: vi.fn(),
}));

vi.mock("@/lib/security/outbound-fetch", () => ({
  safeExternalFetch: (url: string, opts: { init?: RequestInit }) => fetch(url, opts.init),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [h.doc] }) }) }),
    delete: () => ({ where: async () => { h.deleted++; } }),
    insert: () => ({ values: () => ({ returning: async () => [{ id: "e1" }] }) }),
    execute: async () => undefined,
  },
}));
vi.mock("@/lib/ai/provider-resolver", () => ({
  instanceProviderScope: async () => null,
  resolveEmbeddingProviderInOrg: async () => ({
    kind: h.kind, apiKey: "k", baseUrl: h.baseUrl, model: "m", providerId: "p", locality: h.locality,
  }),
}));
vi.mock("@/lib/ai/embedding-dimensions", () => ({
  getActiveEmbeddingDimension: async () => 3,
  resolveActiveEmbeddingModel: async () => "m",
  requestedEmbeddingDimensions: () => null,
}));
vi.mock("@/lib/ai/rerank", () => ({ rerankCandidates: vi.fn(), fetchLimitForRerank: () => 5 }));
vi.mock("@/lib/ai/usage-logger", () => ({ logAIUsage: vi.fn() }));

import { indexDocument } from "./embeddings";

beforeEach(() => {
  h.fetch.mockReset();
  h.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: [{ embedding: [1, 2, 3] }], embedding: [1, 2, 3] }) });
  vi.stubGlobal("fetch", h.fetch);
  h.deleted = 0;
  h.doc.classification = "confidential";
  h.kind = "mistral";
  h.baseUrl = null;
  h.locality = "cloud";
});

describe("indexDocument et classification", () => {
  it("confidentiel + embeddings cloud : non indexé, anciens vecteurs purgés, aucun appel réseau", async () => {
    await indexDocument("d1");
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.deleted).toBe(1);
  });
  it("confidentiel + embeddings locaux : indexé", async () => {
    h.kind = "ollama";
    h.baseUrl = "http://localhost:11434";
    h.locality = "local";
    await indexDocument("d1");
    expect(h.fetch).toHaveBeenCalled();
  });
  it("interne + cloud : indexé", async () => {
    h.doc.classification = "internal";
    await indexDocument("d1");
    expect(h.fetch).toHaveBeenCalled();
  });
});
