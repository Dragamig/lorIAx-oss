import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  doc: { id: "00000065-0000-4000-8000-000000000065", spaceId: "s1", title: "T", contentText: "texte", filePath: "a.md", classification: "confidential" } as Record<string, unknown>,
  locality: "cloud" as "cloud" | "local",
  generateText: vi.fn(async () => ({ text: "résumé" })),
}));

vi.mock("ai", () => ({ generateText: h.generateText }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => ({ id: "u1", role: "user" }) }));
vi.mock("@/lib/auth/check-access", () => ({ checkDocumentViewAccess: async () => true }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => "o1" }));
vi.mock("@/lib/ai/provider-resolver", () => ({
  isAnyAIProviderConfigured: async () => true,
  getLanguageModelForUsageInOrg: async () => ({
    languageModel: {},
    locality: h.locality,
  }),
}));
vi.mock("@/lib/storage/filesystem", () => ({ readDocument: async () => "contenu" }));
vi.mock("@/lib/db/schema", () => ({ documents: {}, spaces: {} }));
vi.mock("drizzle-orm", () => ({ eq: () => ({}) }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: (t: unknown) => ({
        where: () => ({ limit: async () => (t === undefined ? [] : [h.doc]) }),
      }),
    }),
  },
}));

import { POST } from "./route";

const req = () =>
  new Request("http://x", { method: "POST", body: JSON.stringify({ documentId: "00000065-0000-4000-8000-000000000065" }) }) as never;

beforeEach(() => {
  h.generateText.mockClear();
  h.doc.classification = "confidential";
  h.locality = "cloud";
});

describe("POST /api/ai/summarize et classification", () => {
  it("document confidentiel + fournisseur cloud : 403, rien n'est envoyé", async () => {
    const res = await POST(req());
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/classification/i);
    expect(h.generateText).not.toHaveBeenCalled();
  });
  it("document confidentiel + fournisseur local : autorisé", async () => {
    h.locality = "local";
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(h.generateText).toHaveBeenCalledOnce();
  });
  it("document interne + cloud : autorisé", async () => {
    h.doc.classification = "internal";
    const res = await POST(req());
    expect(res.status).toBe(200);
  });
});
