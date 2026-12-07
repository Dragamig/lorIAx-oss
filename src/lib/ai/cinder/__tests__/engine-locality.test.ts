import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  streamText: vi.fn(),
  createChatTools: vi.fn(),
  orgId: "org-1" as string | null,
  settings: null as unknown,
  withFallback: vi.fn(),
  plain: vi.fn(),
  searchKb: vi.fn(),
  media: vi.fn(),
  logAIUsage: vi.fn(),
  convert: vi.fn(),
  helpEnabled: true,
  neutralHooks: false,
  rateOk: true,
  quotaOk: true,
  providerConfigured: true,
  getAccessibleSpaceIds: vi.fn(),
  buildDoc: vi.fn(),
}));

const USER = { id: "u1", email: "a@b.c", name: "A", role: "user" };

vi.mock("ai", () => ({
  streamText: h.streamText,
  convertToModelMessages: (...a: unknown[]) => h.convert(...a),
  stepCountIs: vi.fn((n: number) => ({ stepCount: n })),
}));
vi.mock("@/lib/ai/chat-tools", () => ({ createChatTools: h.createChatTools }));
vi.mock("@/lib/ai/cinder/search-help-tool", () => ({ createSearchHelpTool: () => ({}) }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: vi.fn(async () => USER) }));
vi.mock("../retrieval", () => ({
  buildDocumentContext: h.buildDoc,
  buildMediaContext: vi.fn(async () => ""),
  buildProductDocs: vi.fn(async () => ""),
}));
vi.mock("@/lib/ai/provider-resolver", () => ({
  getLanguageModelForUsageInOrg: h.plain,
  getLanguageModelForUsageWithFallbackInOrg: h.withFallback,
  isAnyAIProviderConfigured: vi.fn(async () => h.providerConfigured),
  resolveProviderLocalityInOrg: vi.fn(async () => "local"),
}));
// Filet du test « help_assistant_enabled coupé » : échouerait si le moteur réintroduisait le contrôle.
vi.mock("@/lib/help/settings", () => ({ isHelpAssistantEnabled: vi.fn(async () => h.helpEnabled) }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => h.orgId) }));
vi.mock("@/lib/ai/quota-checker", () => ({
  checkQuota: vi.fn(async () => (h.quotaOk ? { allowed: true } : { allowed: false, reason: "Quota atteint" })),
}));
vi.mock("@/lib/ai/usage-logger", () => ({ logAIUsage: h.logAIUsage }));
vi.mock("@/lib/ai/prompt-resolver", () => ({
  getSystemPrompt: vi.fn(async () => ({ prompt: "base {{contexte_rag}} {{contexte_additionnel}}", versionId: "v" })),
  interpolatePrompt: vi.fn((p: string, v: Record<string, string>) =>
    p.replace("{{contexte_rag}}", v.contexte_rag ?? "").replace("{{contexte_additionnel}}", v.contexte_additionnel ?? ""),
  ),
}));
vi.mock("@/lib/ai/embeddings", () => ({
  searchSemantic: vi.fn(),
  isEmbeddingConfiguredAsync: vi.fn(async () => false),
}));
vi.mock("@/lib/ai/rerank", () => ({ rerankCandidates: vi.fn(async () => []), fetchLimitForRerank: vi.fn(() => 5) }));
vi.mock("@/lib/settings/system-settings", () => ({
  getSetting: vi.fn(async () => h.settings),
  setSetting: vi.fn(),
}));
vi.mock("@/lib/kb/kb", () => ({ searchKb: (...a: unknown[]) => h.searchKb(...a) }));
vi.mock("@/lib/db", () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [] }) }) }) }) },
}));
vi.mock("@/lib/auth/check-access", () => ({
  getAccessibleSpaceIds: (...a: unknown[]) => h.getAccessibleSpaceIds(...a),
  isGlobalAdmin: vi.fn(() => false),
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimitAsync: vi.fn(async () => ({ success: h.rateOk })),
  RATE_LIMITS: { ai: {} },
}));
vi.mock("@/lib/onboarding/progress", () => ({ recordOnboardingEvent: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/sanitize-content", () => ({ sanitizeRagContent: (s: string) => s }));
vi.mock("@/lib/modules/enablement", () => ({ isModuleActive: vi.fn(async () => true) }));
vi.mock("@/lib/media/ai/content-search", () => ({ buildMediaChatContext: h.media }));
vi.mock("@/lib/modules/hooks", () => ({
  getHooks: () => ({
    help: {
      tools: () => (h.neutralHooks ? {} : { hook_tool: {}, report_bug: {} }),
      systemPromptAddendum: () => "",
      unansweredHint: () => "",
    },
  }),
}));

import { handleCinderRequest } from "../engine";

const make = () =>
  new NextRequest("http://localhost/api/ai/chat", {
    method: "POST",
    body: JSON.stringify({ messages: [{ role: "user", content: "quelle est la politique de congés ?" }] }),
  });

beforeEach(() => {
  h.buildDoc.mockReset().mockResolvedValue("");
  h.streamText.mockReset().mockReturnValue({ toUIMessageStreamResponse: () => new Response("ok") });
  h.createChatTools.mockReset().mockReturnValue({});
  h.searchKb.mockReset().mockResolvedValue([]);
  h.convert.mockReset().mockResolvedValue([]);
  h.getAccessibleSpaceIds.mockReset().mockResolvedValue(["s1"]);
  h.settings = { actionsEnabled: true, readDatabases: true };
});

describe("B1 : plafond de classification sur le modèle réellement appelé", () => {
  it("chat local + chat_database_actions cloud : le RAG est filtré en cloud", async () => {
    h.plain.mockReset().mockResolvedValue({ languageModel: {}, providerId: "l", model: "m", locality: "local" });
    h.withFallback
      .mockReset()
      .mockResolvedValue({ languageModel: {}, providerId: "c", model: "m", usageType: "chat_database_actions", locality: "cloud" });
    await handleCinderRequest(make());
    expect(h.buildDoc).toHaveBeenCalledTimes(1);
    expect(h.buildDoc.mock.calls[0][0].locality).toBe("cloud");
  });
  it("sans outils : nature du modèle chat", async () => {
    h.orgId = null;
    h.plain.mockReset().mockResolvedValue({ languageModel: {}, providerId: "l", model: "m", locality: "local" });
    await handleCinderRequest(make());
    expect(h.buildDoc.mock.calls[0][0].locality).toBe("local");
  });
  it("R6 : les outils sur les bases reçoivent la nature du fournisseur de chat_database_actions", async () => {
    h.orgId = "org-1";
    h.plain.mockReset().mockResolvedValue({ languageModel: {}, providerId: "l", model: "m", locality: "local" });
    h.withFallback
      .mockReset()
      .mockResolvedValue({ languageModel: {}, providerId: "c", model: "m", usageType: "chat_database_actions", locality: "cloud" });
    await handleCinderRequest(make());
    expect(h.createChatTools).toHaveBeenCalledTimes(1);
    expect(h.createChatTools.mock.calls[0][0].locality).toBe("cloud");
  });
});
