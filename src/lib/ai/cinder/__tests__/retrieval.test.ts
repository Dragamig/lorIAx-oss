import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  searchKb: vi.fn(),
  kbEmbed: vi.fn(),
  searchSemantic: vi.fn(),
  embedding: vi.fn(),
  moduleActive: vi.fn(),
  media: vi.fn(),
  dbDocs: [] as { id: string; classification: string }[],
  locality: "local" as "local" | "cloud",
}));

vi.mock("@/lib/kb/kb", () => ({
  searchKb: h.searchKb,
  isKbEmbeddingConfigured: () => h.kbEmbed(),
}));
vi.mock("@/lib/ai/embeddings", () => ({
  searchSemantic: h.searchSemantic,
  isEmbeddingConfiguredAsync: h.embedding,
}));
vi.mock("@/lib/ai/rerank", () => ({
  rerankCandidates: vi.fn(async () => []),
  fetchLimitForRerank: vi.fn(() => 5),
}));
vi.mock("@/lib/ai/sanitize-content", () => ({ sanitizeRagContent: (s: string) => s }));
vi.mock("@/lib/modules/enablement", () => ({ isModuleActive: h.moduleActive }));
vi.mock("@/lib/media/ai/content-search", () => ({ buildMediaChatContext: h.media }));
vi.mock("@/lib/db", () => ({
  db: { select: () => ({ from: () => ({ where: async () => h.dbDocs }) }) },
}));

import {
  buildDocumentContext,
  buildMediaContext,
  buildProductDocs,
} from "../retrieval";

const USER = { id: "u1", email: "a@b.c", name: "A", role: "user" } as never;

beforeEach(() => {
  Object.values(h).forEach((v) => typeof v === "function" && "mockReset" in v && v.mockReset());
  h.dbDocs = [];
  h.locality = "local";
  h.kbEmbed.mockResolvedValue(true);
});

describe("buildProductDocs", () => {
  const hit = (chunkText: string, score: number, rerankScore: number | null, candidateMeanScore: number | null = null) => ({
    chunkText,
    title: null,
    score,
    rerankScore,
    candidateMeanScore,
  });
  const defaults = { signal: null, bestRerankScore: null, missingTools: [] as string[] };

  it("kanban : joint les extraits pertinents (rerank) et expose la confiance", async () => {
    h.searchKb.mockResolvedValue([hit("a", 0.8, 0.99), hit("b", 0.5, 0.6)]);
    const r = await buildProductDocs("kanban", "u1");
    expect(r).toEqual({
      text: "a\n\n---\n\nb",
      confident: true,
      bestScore: 0.8,
      mode: "vector",
      signal: "rerank",
      bestRerankScore: 0.99,
      missingTools: [],
    });
    expect(h.searchKb).toHaveBeenCalledWith("kanban", 3, "u1");
  });
  it("Salesforce : rerank très bas, texte vide, non confiant", async () => {
    h.searchKb.mockResolvedValue([hit("a", 0.4, 0.03), hit("b", 0.3, 0.001)]);
    const r = await buildProductDocs("salesforce", "u1");
    expect(r.text).toBe("");
    expect(r.confident).toBe(false);
    expect(r.signal).toBe("rerank");
  });
  it("Slack : rerank élevé mais outil absent des hits, non confiant", async () => {
    h.searchKb.mockResolvedValue([hit("notifications internes", 0.7, 0.998)]);
    const r = await buildProductDocs("intégration slack", "u1");
    expect(r.text).toBe("");
    expect(r.confident).toBe(false);
    expect(r.missingTools).toEqual(["slack"]);
  });
  it("reranker éteint, écart cosinus suffisant : signal cosine-gap, confiant", async () => {
    h.searchKb.mockResolvedValue([hit("a", 0.8, null, 0.5), hit("b", 0.4, null, 0.5)]);
    const r = await buildProductDocs("kanban", "u1");
    expect(r.signal).toBe("cosine-gap");
    expect(r.confident).toBe(true);
    expect(r.text).toBe("a\n\n---\n\nb");
  });
  it("ILIKE (score 0) : signal lexical, pertinent", async () => {
    h.searchKb.mockResolvedValue([hit("x", 0, null)]);
    const r = await buildProductDocs("kanban", "u1");
    expect(r).toEqual({
      text: "x",
      confident: true,
      bestScore: 0,
      mode: "vector",
      signal: "lexical",
      bestRerankScore: null,
      missingTools: [],
    });
  });
  it("sans embeddings : mode lexical", async () => {
    h.kbEmbed.mockResolvedValue(false);
    h.searchKb.mockResolvedValue([hit("x", 0, null)]);
    const r = await buildProductDocs("kanban", "u1");
    expect(r.mode).toBe("lexical");
    expect(r.signal).toBe("lexical");
    expect(r.confident).toBe(true);
  });
  it("aucun hit : vide, bestScore null", async () => {
    h.searchKb.mockResolvedValue([]);
    expect(await buildProductDocs("kanban", "u1")).toEqual({
      text: "",
      confident: false,
      bestScore: null,
      mode: "vector",
      ...defaults,
    });
  });
  it("searchKb échoue : texte vide, confident false", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.searchKb.mockRejectedValue(new Error("x"));
    expect(await buildProductDocs("kanban", "u1")).toEqual({
      text: "",
      confident: false,
      bestScore: null,
      mode: "vector",
      ...defaults,
    });
  });
  it("requête courte : confident false, aucun appel", async () => {
    expect(await buildProductDocs("abc", "u1")).toEqual({
      text: "",
      confident: false,
      bestScore: null,
      mode: "vector",
      ...defaults,
    });
    expect(h.searchKb).not.toHaveBeenCalled();
  });
});

describe("buildDocumentContext", () => {
  const base = { query: "préavis de résiliation", user: USER, orgId: "o1", get locality() { return h.locality; } };
  it("sans espace : vide, sans embedding", async () => {
    expect(await buildDocumentContext({ ...base, spaceIds: [], admin: false })).toBe("");
    expect(h.embedding).not.toHaveBeenCalled();
  });
  it("non-admin : retire les documents secret", async () => {
    h.embedding.mockResolvedValue(true);
    h.searchSemantic.mockResolvedValue([
      { documentId: "d1", chunkText: "public" },
      { documentId: "d2", chunkText: "confidentiel" },
    ]);
    h.dbDocs = [
      { id: "d1", classification: "public" },
      { id: "d2", classification: "secret" },
    ];
    const out = await buildDocumentContext({ ...base, spaceIds: ["s1"], admin: false });
    expect(out).toBe("public");
  });
  it("fournisseur cloud : exclut confidentiel et secret, garde le reste, même pour un admin", async () => {
    h.locality = "cloud";
    h.embedding.mockResolvedValue(true);
    h.searchSemantic.mockResolvedValue([
      { documentId: "d1", chunkText: "interne" },
      { documentId: "d2", chunkText: "confidentiel" },
      { documentId: "d3", chunkText: "secret" },
    ]);
    h.dbDocs = [
      { id: "d1", classification: "internal" },
      { id: "d2", classification: "confidential" },
      { id: "d3", classification: "secret" },
    ];
    for (const admin of [false, true]) {
      const out = await buildDocumentContext({ ...base, spaceIds: ["s1"], admin });
      expect(out).toBe("interne");
    }
  });
  it("fournisseur local : le confidentiel reste injecté", async () => {
    h.embedding.mockResolvedValue(true);
    h.searchSemantic.mockResolvedValue([{ documentId: "d2", chunkText: "confidentiel" }]);
    h.dbDocs = [{ id: "d2", classification: "confidential" }];
    const out = await buildDocumentContext({ ...base, spaceIds: ["s1"], admin: false });
    expect(out).toBe("confidentiel");
  });
  it("admin : conserve tout", async () => {
    h.embedding.mockResolvedValue(true);
    h.searchSemantic.mockResolvedValue([
      { documentId: "d1", chunkText: "public" },
      { documentId: "d2", chunkText: "confidentiel" },
    ]);
    const out = await buildDocumentContext({ ...base, spaceIds: ["s1"], admin: true });
    expect(out).toBe("public\n\n---\n\nconfidentiel");
  });
});

describe("buildMediaContext", () => {
  it("module library inactif : vide", async () => {
    h.moduleActive.mockResolvedValue(false);
    expect(await buildMediaContext({ query: "quel préavis", user: USER, orgId: "o1", locality: "cloud" })).toBe("");
    expect(h.media).not.toHaveBeenCalled();
  });
  it("orgId null : vide", async () => {
    expect(await buildMediaContext({ query: "quel préavis", user: USER, orgId: null, locality: "cloud" })).toBe("");
    expect(h.moduleActive).not.toHaveBeenCalled();
  });
  it("module actif : délègue", async () => {
    h.moduleActive.mockResolvedValue(true);
    h.media.mockResolvedValue("<m/>");
    expect(await buildMediaContext({ query: "quel préavis", user: USER, orgId: "o1", locality: "cloud" })).toBe("<m/>");
    expect(h.media).toHaveBeenCalledWith(USER, "o1", "quel préavis", "cloud");
  });
});
