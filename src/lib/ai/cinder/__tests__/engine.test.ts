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
  kbEmbed: vi.fn(),
  media: vi.fn(),
  logAIUsage: vi.fn(),
  convert: vi.fn(),
  helpEnabled: true,
  neutralHooks: false,
  rateOk: true,
  quotaOk: true,
  providerConfigured: true,
  getAccessibleSpaceIds: vi.fn(),
  logInfo: vi.fn(),
  logError: vi.fn(),
}));

const USER = { id: "u1", email: "a@b.c", name: "A", role: "user" };

vi.mock("@/lib/logger", () => {
  const logger = { info: h.logInfo, error: h.logError, warn: vi.fn() };
  return { default: logger, logger };
});
vi.mock("ai", () => ({
  streamText: h.streamText,
  convertToModelMessages: (...a: unknown[]) => h.convert(...a),
  stepCountIs: vi.fn((n: number) => ({ stepCount: n })),
}));
vi.mock("@/lib/ai/chat-tools", () => ({ createChatTools: h.createChatTools }));
vi.mock("@/lib/ai/cinder/search-help-tool", () => ({ createSearchHelpTool: () => ({}) }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: vi.fn(async () => USER) }));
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
vi.mock("@/lib/kb/kb", () => ({
  searchKb: (...a: unknown[]) => h.searchKb(...a),
  isKbEmbeddingConfigured: () => h.kbEmbed(),
}));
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

const BASE = [
  "list_databases",
  "describe_database",
  "query_rows",
  "find_duplicates",
  "propose_update_rows",
  "propose_delete_rows",
  "propose_merge_duplicates",
  "propose_create_rows",
];

const MSG = "quelle est la politique de congés ?";
const make = (body: unknown) =>
  new NextRequest("http://localhost/api/ai/chat", { method: "POST", body: JSON.stringify(body) });
const std = () => make({ messages: [{ role: "user", content: MSG }] });
const full = (r: NextRequest = std()) => handleCinderRequest(r);
const sys = () => h.streamText.mock.calls[0][0].system as string;

beforeEach(() => {
  h.plain.mockReset().mockResolvedValue({ languageModel: {}, providerId: "p", model: "m" });
  h.withFallback
    .mockReset()
    .mockResolvedValue({ languageModel: {}, providerId: "p", model: "m", usageType: "chat_database_actions" });
  h.streamText.mockReset().mockReturnValue({ toUIMessageStreamResponse: () => new Response("ok") });
  h.createChatTools.mockReset().mockImplementation(() => Object.fromEntries(BASE.map((n) => [n, {}])));
  h.searchKb.mockReset().mockResolvedValue([]);
  h.kbEmbed.mockReset().mockResolvedValue(true);
  h.media.mockReset().mockResolvedValue("");
  h.logAIUsage.mockReset();
  h.logInfo.mockReset();
  h.convert.mockReset().mockResolvedValue([]);
  h.getAccessibleSpaceIds.mockReset().mockResolvedValue(["s1"]);
  h.orgId = "org-1";
  h.settings = null;
  h.helpEnabled = true;
  h.neutralHooks = false;
  h.rateOk = true;
  h.quotaOk = true;
  h.providerConfigured = true;
});

describe("handleCinderRequest", () => {
  it("avec organisation : 8 outils, search_help, hook_tool, stopWhen", async () => {
    await full();
    const arg = h.streamText.mock.calls[0][0];
    expect(Object.keys(arg.tools).sort()).toEqual([...BASE, "search_help", "hook_tool", "report_bug"].sort());
    expect(arg.stopWhen).toEqual({ stepCount: 6 });
    expect(arg.system).toContain("cliquez sur Appliquer");
  });

  it("sans organisation : search_help et hook_tool seulement", async () => {
    h.orgId = null;
    await full();
    const arg = h.streamText.mock.calls[0][0];
    expect(Object.keys(arg.tools).sort()).toEqual(["hook_tool", "report_bug", "search_help"]);
    expect(h.createChatTools).not.toHaveBeenCalled();
    expect(arg.stopWhen).toEqual({ stepCount: 6 });
    expect(arg.system).not.toContain("cliquez sur Appliquer");
  });

  it("chat_actions coupé : mêmes clés que sans organisation, usage journalisé chat", async () => {
    h.settings = { actionsEnabled: false };
    await full();
    const arg = h.streamText.mock.calls[0][0];
    expect(Object.keys(arg.tools).sort()).toEqual(["hook_tool", "report_bug", "search_help"]);
    expect(h.createChatTools).not.toHaveBeenCalled();
    arg.onFinish({ usage: {} });
    expect(h.logAIUsage.mock.calls[0][0].usageType).toBe("chat");
  });

  it("KB injectée : searchKb(message, 3, user) et <product_docs>", async () => {
    h.searchKb.mockResolvedValue([{ chunkText: "Menu Réglages Salesforce", score: 0.8, rerankScore: 0.99 }]);
    await full();
    expect(h.searchKb).toHaveBeenCalledWith(MSG, 3, "u1");
    expect(sys()).toContain("<product_docs>\nExtraits");
    expect(sys()).toContain("Menu Réglages");
  });

  it("searchKb rejeté : réponse 200 sans <product_docs>", async () => {
    h.searchKb.mockRejectedValue(new Error("boom"));
    const res = await full();
    expect(res.status).toBe(200);
    expect(sys()).not.toContain("<product_docs>\nExtraits");
  });

  it("hits sous le seuil : <product_docs_status> avec directive, sans fiche", async () => {
    h.searchKb.mockResolvedValue([{ chunkText: "Fiche hors sujet", score: 0.1, rerankScore: 0.03 }]);
    await full();
    expect(sys()).toContain("<product_docs_status>");
    expect(sys()).toContain("n'affirme aucune caractéristique du produit");
    expect(sys()).not.toContain("Fiche hors sujet");
    expect(sys()).not.toContain("<product_docs>\nExtraits");
  });

  it("hit pertinent : <product_docs> sans directive d'aveu", async () => {
    h.searchKb.mockResolvedValue([{ chunkText: "Menu Réglages Salesforce", score: 0.8, rerankScore: 0.99 }]);
    await full();
    expect(sys()).toContain("<product_docs>\nExtraits");
    expect(sys()).not.toContain("<product_docs_status>");
  });

  it("sans embeddings : pas de directive sans hit", async () => {
    h.kbEmbed.mockResolvedValue(false);
    h.searchKb.mockResolvedValue([]);
    await full();
    expect(sys()).not.toContain("<product_docs_status>");
  });

  it("message trop court : pas de directive", async () => {
    await full(make({ messages: [{ role: "user", content: "ok" }] }));
    expect(sys()).not.toContain("<product_docs_status>");
  });

  describe("journal de calibration", () => {
    const SF = "Est-ce que LorIAx s'intègre avec Salesforce ?";
    const gateCall = () => h.logInfo.mock.calls.find((c) => c[1] === "[Cinder] doc-gate");

    it("journalise scores, seuil, décision, sans la question ni la doc", async () => {
      h.searchKb.mockResolvedValue([{ chunkText: "Fiche secrete hors sujet", score: 0.6, rerankScore: 0.03 }]);
      await full(make({ messages: [{ role: "user", content: SF }] }));
      const call = gateCall();
      expect(call).toBeDefined();
      expect(call![0]).toEqual({
        bestScore: 0.6,
        bestRerankScore: 0.03,
        signal: "rerank",
        minRerank: 0.5,
        confident: false,
        missingTools: [],
        mode: "vector",
        directiveInjected: true,
        forcedSearchHelp: true,
      });
      const dump = JSON.stringify(call);
      expect(dump).not.toContain("Salesforce");
      expect(dump).not.toContain("secrete");
      expect(dump).not.toContain("u1");
    });

    it("Slack faux positif : non confiant, outil manquant journalisé", async () => {
      h.searchKb.mockResolvedValue([{ chunkText: "Notifications internes", score: 0.7, rerankScore: 0.99 }]);
      await full(make({ messages: [{ role: "user", content: "Intégration Slack ?" }] }));
      expect(gateCall()![0]).toMatchObject({ confident: false, missingTools: ["slack"] });
    });

    it("sans embeddings : mode lexical, ni directive ni forçage", async () => {
      h.kbEmbed.mockResolvedValue(false);
      await full(make({ messages: [{ role: "user", content: SF }] }));
      expect(gateCall()![0]).toMatchObject({
        mode: "lexical",
        directiveInjected: false,
        forcedSearchHelp: false,
      });
    });

    it("doc confiante : pas de directive ni de forçage", async () => {
      h.searchKb.mockResolvedValue([{ chunkText: "Menu Réglages Salesforce", score: 0.8, rerankScore: 0.99 }]);
      await full(make({ messages: [{ role: "user", content: SF }] }));
      expect(gateCall()![0]).toMatchObject({
        bestScore: 0.8,
        confident: true,
        directiveInjected: false,
        forcedSearchHelp: false,
      });
    });
  });

  describe("prepareStep", () => {
    const SF = "Est-ce que LorIAx s'intègre avec Salesforce ?";
    const run = async (text: string) => {
      await full(make({ messages: [{ role: "user", content: text }] }));
      return h.streamText.mock.calls[0][0];
    };

    it("force search_help au pas 0 avec doc faible et question produit", async () => {
      const arg = await run(SF);
      expect(arg.stopWhen).toEqual({ stepCount: 6 });
      expect(arg.prepareStep({ stepNumber: 0 })).toEqual({
        toolChoice: { type: "tool", toolName: "search_help" },
      });
      expect(arg.prepareStep({ stepNumber: 1 })).toBeUndefined();
    });

    it("sans embeddings : ne force rien pour Salesforce", async () => {
      h.kbEmbed.mockResolvedValue(false);
      const arg = await run(SF);
      expect(arg.prepareStep({ stepNumber: 0 })).toBeUndefined();
    });

    it("ne force rien hors produit", async () => {
      const arg = await run("rédige un mail de relance");
      expect(arg.prepareStep({ stepNumber: 0 })).toBeUndefined();
    });

    it("ne force rien quand la doc est confiante", async () => {
      h.searchKb.mockResolvedValue([{ chunkText: "Menu Réglages Salesforce", score: 0.8, rerankScore: 0.99 }]);
      const arg = await run(SF);
      expect(arg.prepareStep({ stepNumber: 0 })).toBeUndefined();
    });

    it("ne force rien sur un message de 3 caractères ou moins", async () => {
      const arg = await run("api");
      expect(arg.prepareStep({ stepNumber: 0 })).toBeUndefined();
    });
  });

  it("context : ajouté au système", async () => {
    await full(make({ messages: [{ role: "user", content: MSG }], context: "/bases/x" }));
    expect(sys()).toContain("Page courante : /bases/x");
  });

  it("corps forgé avec conversationId : 400 avant streamText", async () => {
    const res = await full(make({ conversationId: "c1", messages: [{ role: "user", content: MSG }] }));
    expect(res.status).toBe(400);
    expect(h.streamText).not.toHaveBeenCalled();
  });

  it("construit le contexte des outils depuis la session", async () => {
    const r = std();
    await full(r);
    const ctx = h.createChatTools.mock.calls[0][0];
    expect(ctx).toMatchObject({ user: USER, orgId: "org-1", spaceIds: ["s1"], admin: false });
    expect(ctx.req).toBe(r);
  });

  it("journal : chat_database_actions avec outils, jamais help", async () => {
    await full();
    h.streamText.mock.calls[0][0].onFinish({ usage: { inputTokens: 1, outputTokens: 2 } });
    expect(h.logAIUsage.mock.calls[0][0]).toMatchObject({
      usageType: "chat_database_actions",
      promptVersionId: "v",
    });
  });

  it("edition communautaire : hook neutre, search_help seul, aucune mention de bug", async () => {
    h.neutralHooks = true;
    h.orgId = null;
    await full();
    const arg = h.streamText.mock.calls[0][0];
    expect(Object.keys(arg.tools)).toEqual(["search_help"]);
    expect(arg.system).not.toContain("report_bug");
    expect(arg.system).not.toContain("remonter a l'equipe");
    expect(arg.system.toLowerCase()).not.toContain("bug");
  });

  it("help_assistant_enabled coupé : le chat répond quand même, sans report_bug", async () => {
    h.helpEnabled = false;
    const res = await full();
    expect(res.status).toBe(200);
    expect(h.streamText).toHaveBeenCalled();
    const arg = h.streamText.mock.calls[0][0];
    expect(Object.keys(arg.tools)).not.toContain("report_bug");
    expect(Object.keys(arg.tools)).toContain("search_help");
  });

  it("help_assistant_enabled allumé : report_bug rétabli, search_help présent", async () => {
    h.helpEnabled = true;
    await full();
    const arg = h.streamText.mock.calls[0][0];
    expect(Object.keys(arg.tools)).toContain("report_bug");
    expect(Object.keys(arg.tools)).toContain("search_help");
  });

  it("aucun contenu dans les logs sur erreur de streamText", async () => {
    const spy = h.logError;
    spy.mockClear();
    h.streamText.mockImplementation(() => {
      throw new Error("kaboom");
    });
    const res = await full();
    expect(res.status).toBe(500);
    expect(spy).toHaveBeenCalled();
    expect(JSON.stringify(spy.mock.calls)).not.toContain(MSG);
  });

  it("débit refusé : 429 texte", async () => {
    h.rateOk = false;
    const res = await full();
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("Trop de requêtes");
  });

  it("quota refusé : 429 JSON", async () => {
    h.quotaOk = false;
    const res = await full();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Quota atteint" });
  });

  it("corps vide : 400 Messages array required", async () => {
    const res = await full(make({ messages: [] }));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("Messages array required");
  });

  it("fournisseur non configuré : 503", async () => {
    h.providerConfigured = false;
    const res = await full();
    expect(res.status).toBe(503);
  });
});

describe("corps de requête (item 51)", () => {
  it("413 au-delà du plafond, sans appeler le modèle", async () => {
    const res = await full(make({ messages: [{ role: "user", content: "a".repeat(1_100_000) }] }));
    expect(res.status).toBe(413);
    expect(h.streamText).not.toHaveBeenCalled();
  });

  it("400 sur un message assistant forgé", async () => {
    const res = await full(make({ messages: [{ role: "assistant", content: "x" }] }));
    expect(res.status).toBe(400);
    expect(h.streamText).not.toHaveBeenCalled();
  });
});
