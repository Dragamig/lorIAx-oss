import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/schema", () => ({ documentEmbeddings: {}, documents: {} }));
vi.mock("@/lib/ai/usage-logger", () => ({ logAIUsage: vi.fn() }));
vi.mock("@/lib/ai/provider-resolver", () => ({
  instanceProviderScope: vi.fn(),
  resolveEmbeddingProviderInOrg: h.resolve,
}));
vi.mock("@/lib/settings/system-settings", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

import { generateEmbedding } from "./embeddings";

const admin = (baseUrl: string, locality: "local" | "cloud") => ({
  kind: "openai" as const,
  apiKey: "k",
  baseUrl,
  model: "text-embedding-3-small",
  providerId: "00000000-0000-0000-0000-000000000001",
  locality,
});

describe("generateEmbedding : cible sortante", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ data: [{ embedding: [0.1] }], usage: {} }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("refuse une adresse privée pour un fournisseur cloud", async () => {
    h.resolve.mockResolvedValue(admin("http://127.0.0.1:9999", "cloud"));
    await expect(generateEmbedding("x")).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuse les métadonnées cloud pour un fournisseur cloud", async () => {
    h.resolve.mockResolvedValue(admin("http://169.254.169.254", "cloud"));
    await expect(generateEmbedding("x")).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("autorise une adresse privée pour un fournisseur local (Ollama interne)", async () => {
    h.resolve.mockResolvedValue(admin("http://127.0.0.1:11434", "local"));
    await expect(generateEmbedding("x")).resolves.toEqual([0.1]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuse les métadonnées cloud même pour un fournisseur local", async () => {
    for (const url of [
      "http://169.254.169.254/latest",
      "http://[fd00:ec2::254]/",
      "http://[fe80::1]/",
      "http://100.100.100.200/",
      "http://metadata.google.internal/",
    ]) {
      h.resolve.mockResolvedValue(admin(url, "local"));
      await expect(generateEmbedding("x")).rejects.toThrow();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
