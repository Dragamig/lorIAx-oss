/** Schémas stricts : conversations IA, embeddings, chat, CRM, bases, designs, favoris, aperçu de lien (ASVS V2.2.1, V15.3.3). */
import "@/lib/db/schema";
import { describe, it, expect, vi } from "vitest";
import { req, UID, UID2 } from "./helpers-schema-tranche2";

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: UID2, name: "u", globalRole: "admin" })),
}));
vi.mock("@/lib/db", async () => {
  const { dbMock } = await import("./helpers-schema-tranche2");
  return {
    db: dbMock([
      { id: "x", spaceId: "s", authorId: "44444444-4444-4444-8444-444444444444", channelId: "c", content: "c", cells: {}, createdAt: new Date(), editedAt: null, deletedAt: null },
    ]),
  };
});
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => "org-a") }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: vi.fn(async () => []) }));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimitAsync: vi.fn(async () => ({ success: true, remaining: 9, resetAt: Date.now() + 1000 })),
}));
vi.mock("@/lib/ai/proposals/route-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/proposals/route-utils")>()),
  sessionScope: vi.fn(async () => ({ user: { id: UID2 }, orgId: "org-a" })),
}));
vi.mock("@/lib/ai/cinder/history/store", () => ({
  getOwnConversation: vi.fn(async () => ({ id: "c" })),
  loadMessages: vi.fn(async () => []),
  renameConversation: vi.fn(async () => true),
  deleteConversation: vi.fn(async () => true),
}));
vi.mock("@/lib/auth/check-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/check-access")>()),
  checkDocumentEditAccess: vi.fn(async () => true),
  checkDocumentViewAccess: vi.fn(async () => true),
  checkSpaceReadAccess: vi.fn(async () => true),
}));
vi.mock("@/lib/ai/embeddings", () => ({
  indexDocument: vi.fn(async () => {}),
  isEmbeddingConfiguredAsync: vi.fn(async () => true),
}));
vi.mock("@/lib/crm/access", () => ({
  requireCrm: vi.fn(async () => ({ ok: true, orgId: "org-a", user: { id: UID2 } })),
}));
vi.mock("@/lib/crm/context", () => ({ loadCrmContext: vi.fn(async () => ({})) }));
vi.mock("@/lib/crm/deals", () => ({ listDealInteractions: vi.fn(async () => []) }));
vi.mock("@/lib/crm/interaction-write", () => ({
  createInteraction: vi.fn(async () => ({ status: "ok", interaction: {} })),
}));
vi.mock("@/lib/crm/relance-write", () => ({
  writeRelance: vi.fn(async () => ({ status: "ok", relance: {} })),
}));
vi.mock("@/lib/databases/row-request-context", () => ({ rowContextFromRequest: vi.fn(() => ({})) }));
vi.mock("@/lib/auth/require-org-scoped", () => ({
  requireOrgScoped: vi.fn(async () => ({ orgId: "org-a", user: { id: "44444444-4444-4444-8444-444444444444" } })),
  OrgScopeError: class OrgScopeError extends Error {},
}));
vi.mock("@/lib/ai/provider", () => ({
  getDefaultProvider: () => ({ name: "claude" }),
  getLanguageModel: vi.fn(async () => ({})),
}));
vi.mock("@/lib/ai/base-ai-quota", () => ({ checkBaseAIQuota: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/ai/usage-logger", () => ({ logAIUsage: vi.fn() }));
vi.mock("ai", () => ({ generateObject: vi.fn(async () => ({ object: { formula: "1", explanation: "e" }, usage: {} })) }));
vi.mock("@/lib/settings/system-settings", () => ({ getSetting: vi.fn(async () => null) }));
vi.mock("@/lib/automations/executor", () => ({ executeAutomation: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/storage/s3", () => ({
  s3Client: { send: vi.fn(async () => ({})) },
  BUCKET: "b",
  uploadFile: vi.fn(async () => {}),
}));
vi.mock("@/lib/auth/canvas-access", () => ({
  checkCanvasViewAccess: vi.fn(async () => ({ ok: true, documentId: "d" })),
  checkCanvasEditAccess: vi.fn(async () => ({ ok: true, documentId: "d" })),
  getRequestedDocumentId: vi.fn(() => "d"),
}));

process.env.ANTHROPIC_API_KEY = "k";
const idCtx = { params: Promise.resolve({ id: UID }) };

describe("/api/ai/conversations/[id] PATCH", () => {
  it("refuse un champ inconnu", async () => {
    const { PATCH } = await import("@/app/api/ai/conversations/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { title: "Titre", pinned: true }), idCtx)).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { PATCH } = await import("@/app/api/ai/conversations/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { title: "Titre" }), idCtx)).status).toBe(200);
  });
});

describe("/api/ai/embed POST", () => {
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/ai/embed/route");
    expect((await POST(req("/x", "POST", { documentId: UID, content: "x" }))).status).toBe(400);
  });
  it("refuse un type faux", async () => {
    const { POST } = await import("@/app/api/ai/embed/route");
    expect((await POST(req("/x", "POST", { documentId: 12 }))).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/ai/embed/route");
    expect((await POST(req("/x", "POST", { documentId: UID }))).status).not.toBe(400);
  });
});

describe("/api/chat/channels/direct POST", () => {
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/chat/channels/direct/route");
    expect((await POST(req("/x", "POST", { targetUserId: UID, name: "x" }))).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/chat/channels/direct/route");
    expect((await POST(req("/x", "POST", { targetUserId: UID }))).status).not.toBe(400);
  });
});

describe("/api/chat/messages/[id]", () => {
  it("PATCH refuse un champ inconnu", async () => {
    const { PATCH } = await import("@/app/api/chat/messages/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { content: "c", authorId: UID }), idCtx)).status).toBe(400);
  });
  it("PATCH refuse un type faux", async () => {
    const { PATCH } = await import("@/app/api/chat/messages/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { content: { a: 1 } }), idCtx)).status).toBe(400);
  });
  it("PATCH accepte le corps du front", async () => {
    const { PATCH } = await import("@/app/api/chat/messages/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { content: "c" }), idCtx)).status).not.toBe(400);
  });
  it("pour refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/chat/messages/[id]/pour/route");
    expect((await POST(req("/x", "POST", { documentId: UID, mode: "x" }), idCtx)).status).toBe(400);
  });
  it("pour accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/chat/messages/[id]/pour/route");
    expect((await POST(req("/x", "POST", { documentId: UID }), idCtx)).status).not.toBe(400);
  });
});

describe("/api/crm/deals/[rowId]", () => {
  const rowCtx = { params: Promise.resolve({ rowId: UID }) };
  it("interactions refuse un corps qui n'est pas un objet", async () => {
    const { POST } = await import("@/app/api/crm/deals/[rowId]/interactions/route");
    expect((await POST(req("/x", "POST", [1]), rowCtx)).status).toBe(400);
  });
  it("interactions accepte un objet", async () => {
    const { POST } = await import("@/app/api/crm/deals/[rowId]/interactions/route");
    expect((await POST(req("/x", "POST", { type: "call" }), rowCtx)).status).toBe(201);
  });
  it("relance refuse un corps qui n'est pas un objet", async () => {
    const { POST } = await import("@/app/api/crm/deals/[rowId]/relance/route");
    expect((await POST(req("/x", "POST", "texte"), rowCtx)).status).toBe(400);
  });
  it("relance accepte un objet", async () => {
    const { POST } = await import("@/app/api/crm/deals/[rowId]/relance/route");
    expect((await POST(req("/x", "POST", { done: true }), rowCtx)).status).toBe(200);
  });
});

describe("/api/databases/ai-formula POST", () => {
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/databases/ai-formula/route");
    expect((await POST(req("/x", "POST", { databaseId: UID, prompt: "somme des prix", model: "x" }))).status).toBe(400);
  });
  it("refuse un type faux", async () => {
    const { POST } = await import("@/app/api/databases/ai-formula/route");
    expect((await POST(req("/x", "POST", { databaseId: UID, prompt: 42 }))).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/databases/ai-formula/route");
    expect((await POST(req("/x", "POST", { databaseId: UID, prompt: "somme des prix" }))).status).not.toBe(400);
  });
});

describe("/api/databases/[databaseId]/automations/[automationId]/trigger POST", () => {
  const tctx = { params: Promise.resolve({ databaseId: UID, automationId: UID2 }) };
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/databases/[databaseId]/automations/[automationId]/trigger/route");
    expect((await POST(req("/x", "POST", { rowId: UID, cells: {} }), tctx)).status).toBe(400);
  });
  it("accepte le corps du front et le corps vide", async () => {
    const { POST } = await import("@/app/api/databases/[databaseId]/automations/[automationId]/trigger/route");
    expect((await POST(req("/x", "POST", { rowId: UID }), tctx)).status).not.toBe(400);
    const vide = new Request("http://localhost/x", { method: "POST" });
    expect((await POST(vide, tctx)).status).not.toBe(400);
  });
});

describe("/api/designs/[id] PUT", () => {
  it("refuse un corps qui n'est pas un objet", async () => {
    const { PUT } = await import("@/app/api/designs/[id]/route");
    expect((await PUT(req("/x", "PUT", [1, 2]), idCtx)).status).toBe(400);
  });
  it("accepte un document de design", async () => {
    const { PUT } = await import("@/app/api/designs/[id]/route");
    expect((await PUT(req("/x", "PUT", { version: "7", objects: [] }), idCtx)).status).toBe(200);
  });
});

describe("/api/favorites", () => {
  it("POST refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/favorites/route");
    expect((await POST(req("/x", "POST", { entityType: "database", entityId: UID, position: 0 }))).status).toBe(400);
  });
  it("POST accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/favorites/route");
    expect((await POST(req("/x", "POST", { entityType: "database", entityId: UID }))).status).not.toBe(400);
  });
  it("reorder refuse un champ inconnu", async () => {
    const { PATCH } = await import("@/app/api/favorites/reorder/route");
    expect((await PATCH(req("/x", "PATCH", { orderedIds: [UID], userId: UID2 }))).status).toBe(400);
  });
  it("reorder refuse des identifiants qui ne sont pas des UUID", async () => {
    const { PATCH } = await import("@/app/api/favorites/reorder/route");
    expect((await PATCH(req("/x", "PATCH", { orderedIds: ["a'; drop"] }))).status).toBe(400);
  });
});

describe("/api/link-preview POST", () => {
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/link-preview/route");
    expect((await POST(req("/x", "POST", { url: "https://example.org", headers: {} }))).status).toBe(400);
  });
  it("refuse un type faux", async () => {
    const { POST } = await import("@/app/api/link-preview/route");
    expect((await POST(req("/x", "POST", { url: 12 }))).status).toBe(400);
  });
});
