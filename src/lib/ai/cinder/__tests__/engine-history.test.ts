import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

type FinishOpts = { headers?: Record<string, string>; originalMessages?: unknown[]; onFinish: (e: unknown) => unknown };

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
  rateOk: true,
  quotaOk: true,
  providerConfigured: true,
  getAccessibleSpaceIds: vi.fn(),
  store: {
    getOwnConversation: vi.fn(),
    loadMessages: vi.fn(),
    createConversationWithMessage: vi.fn(),
    appendMessage: vi.fn(),
    linkProposalsToMessage: vi.fn(),
  },
  loggerError: vi.fn(),
  finish: null as null | { headers?: Record<string, string>; originalMessages?: unknown[]; onFinish: (e: unknown) => unknown },
  order: [] as string[],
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
vi.mock("@/lib/ai/provider-resolver", () => ({
  getLanguageModelForUsageInOrg: h.plain,
  getLanguageModelForUsageWithFallbackInOrg: h.withFallback,
  isAnyAIProviderConfigured: vi.fn(async () => h.providerConfigured),
  resolveProviderLocalityInOrg: vi.fn(async () => "local"),
}));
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
      tools: () => ({ report_bug: {} }),
      systemPromptAddendum: () => "",
      unansweredHint: () => "",
    },
  }),
}));

vi.mock("@/lib/ai/cinder/history/store", () => h.store);
vi.mock("@/lib/logger", () => {
  const logger = { error: h.loggerError, info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  return { default: logger, logger };
});
vi.mock("server-only", () => ({}));

import { handleCinderRequest } from "../engine";

const CID = "11111111-1111-4111-8111-111111111111";
const SECRET = "texte-secret-du-message-42";
const make = (body: unknown) =>
  new NextRequest("http://localhost/api/ai/chat", { method: "POST", body: JSON.stringify(body) });
const hist = (extra: Record<string, unknown> = { newConversation: true }, text = SECRET) =>
  make({ ...extra, message: { role: "user", parts: [{ type: "text", text }] } });
const run = (r: NextRequest) => handleCinderRequest(r);
const OK = { complete: { status: "completed" }, aborted: { status: "aborted" }, failed: { status: "failed" } };
const reply = (parts: unknown[]) => ({ id: "x", role: "assistant", parts });

beforeEach(() => {
  h.plain.mockReset().mockResolvedValue({ languageModel: {}, providerId: "p", model: "m" });
  h.withFallback
    .mockReset()
    .mockResolvedValue({ languageModel: {}, providerId: "p", model: "m", usageType: "chat_database_actions" });
  h.finish = null;
  h.order = [];
  h.streamText.mockReset().mockImplementation(() => {
    h.order.push("streamText");
    return {
      toUIMessageStreamResponse: (opts?: FinishOpts) => {
        h.finish = opts ?? null;
        return new Response("ok", { headers: opts?.headers });
      },
    };
  });
  h.createChatTools.mockReset().mockReturnValue({});
  h.searchKb.mockReset().mockResolvedValue([]);
  h.media.mockReset().mockResolvedValue("");
  h.logAIUsage.mockReset();
  h.convert.mockReset().mockResolvedValue([]);
  h.getAccessibleSpaceIds.mockReset().mockResolvedValue(["s1"]);
  h.loggerError.mockReset();
  Object.values(h.store).forEach((f) => f.mockReset());
  h.store.getOwnConversation.mockResolvedValue({ id: CID });
  h.store.loadMessages.mockResolvedValue([]);
  h.store.createConversationWithMessage.mockImplementation(async () => {
    h.order.push("create");
  });
  h.store.appendMessage.mockImplementation(async () => {
    h.order.push("append");
    return true;
  });
  h.orgId = "org-1";
  h.settings = null;
  h.rateOk = true;
  h.quotaOk = true;
  h.providerConfigured = true;
});

const noWrite = () => {
  expect(h.store.createConversationWithMessage).not.toHaveBeenCalled();
  expect(h.store.appendMessage).not.toHaveBeenCalled();
};

describe("mode historique de Cinder", () => {
  it("nouvelle conversation : écrit avant le flux et renvoie x-conversation-id", async () => {
    const res = await run(hist());
    const id = res.headers.get("x-conversation-id");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(h.order).toEqual(["create", "streamText"]);
    const arg = h.store.createConversationWithMessage.mock.calls[0][0];
    expect(arg).toMatchObject({ id, orgId: "org-1", userId: "u1", title: SECRET });
    expect(h.finish?.originalMessages).toEqual([]);
    expect(h.streamText.mock.calls[0][0].tools.report_bug).toBeDefined();
  });

  it("reprise : charge l'historique en base, jamais un tableau client", async () => {
    h.store.loadMessages.mockResolvedValue([
      { id: "a", role: "user", parts: [{ type: "text", text: "avant" }] },
      { id: "b", role: "assistant", parts: [{ type: "text", text: "réponse" }, { type: "data-origin", data: { locality: "cloud" } }] },
    ]);
    const res = await run(
      make({
        conversationId: CID,
        message: { role: "user", parts: [{ type: "text", text: "suite" }] },
      }),
    );
    expect(res.headers.get("x-conversation-id")).toBe(CID);
    expect(h.store.getOwnConversation).toHaveBeenCalledWith({ id: CID, orgId: "org-1", userId: "u1" });
    const sent = h.convert.mock.calls[0][0] as { parts: { text: string }[] }[];
    expect(sent.map((m) => m.parts[0].text)).toEqual(["avant", "réponse", "suite"]);
    expect(h.store.appendMessage.mock.calls[0][0]).toMatchObject({ role: "user", status: "complete", conversationId: CID });
  });

  it("corps avec conversationId et messages : 400, rien d'écrit", async () => {
    const res = await run(make({ conversationId: CID, messages: [{ role: "user", content: "x" }], message: { role: "user", parts: [{ type: "text", text: "y" }] } }));
    expect(res.status).toBe(400);
    noWrite();
  });

  it("conversation autre utilisateur, autre organisation ou inexistante : même 404, aucune écriture", async () => {
    h.store.getOwnConversation.mockResolvedValue(null);
    const a = await run(hist({ conversationId: CID }));
    const b = await run(hist({ conversationId: "22222222-2222-4222-8222-222222222222" }));
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    expect(await a.text()).toBe(await b.text());
    noWrite();
    expect(h.streamText).not.toHaveBeenCalled();
  });

  it("appendMessage renvoie false avant le flux (conversation supprimée) : 404", async () => {
    h.store.appendMessage.mockResolvedValue(false);
    const res = await run(hist({ conversationId: CID }));
    expect(res.status).toBe(404);
    expect(h.streamText).not.toHaveBeenCalled();
  });

  it("quota atteint ou limite de débit : aucune création", async () => {
    h.quotaOk = false;
    expect((await run(hist())).status).toBe(429);
    h.quotaOk = true;
    h.rateOk = false;
    expect((await run(hist())).status).toBe(429);
    noWrite();
  });

  it("modèle indisponible (503) ou conversion en échec (400) : aucune création", async () => {
    h.withFallback.mockRejectedValue(new Error("down"));
    h.plain.mockRejectedValue(new Error("down"));
    expect((await run(hist())).status).toBe(503);
    h.withFallback.mockResolvedValue({ languageModel: {}, providerId: "p", model: "m" });
    h.plain.mockResolvedValue({ languageModel: {}, providerId: "p", model: "m" });
    h.convert.mockRejectedValue(new Error(SECRET));
    const bad = await run(hist());
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toContain(SECRET);
    noWrite();
  });

  it("échec de streamText en mode historique : 500 générique, sans texte d'erreur interne", async () => {
    h.streamText.mockImplementation(() => {
      throw new Error(SECRET);
    });
    const res = await run(hist());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(SECRET);
  });

  it("échec d'écriture du message utilisateur : 500 générique, pas de flux", async () => {
    h.store.createConversationWithMessage.mockRejectedValue(Object.assign(new Error(SECRET), { code: "XX000" }));
    const res = await run(hist());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(SECRET);
    expect(h.streamText).not.toHaveBeenCalled();
  });

  it("sans organisation : 400, aucune écriture", async () => {
    h.orgId = null;
    const res = await run(hist());
    expect(res.status).toBe(400);
    noWrite();
  });

  it("flux terminé : ligne assistant complete, puis liaison des propositions", async () => {
    await run(hist());
    h.store.appendMessage.mockClear();
    await h.finish!.onFinish({
      responseMessage: reply([
        { type: "text", text: "ok" },
        { type: "tool-propose_update_rows", toolCallId: "t", state: "output-available", input: {}, output: { proposalId: "p1" } },
      ]),
      outcome: OK.complete,
    });
    const a = h.store.appendMessage.mock.calls[0][0];
    expect(a).toMatchObject({ role: "assistant", status: "complete", orgId: "org-1", userId: "u1" });
    expect(h.store.linkProposalsToMessage.mock.calls[0][0]).toMatchObject({ proposalIds: ["p1"], messageId: a.id });
  });

  it("flux interrompu : interrupted ; appel d'outil input-available stocké not_executed", async () => {
    await run(hist());
    h.store.appendMessage.mockClear();
    await h.finish!.onFinish({
      responseMessage: reply([{ type: "tool-query_rows", toolCallId: "t", state: "input-available", input: {} }]),
      outcome: OK.aborted,
    });
    const a = h.store.appendMessage.mock.calls[0][0];
    expect(a.status).toBe("interrupted");
    expect(a.parts[0]).toMatchObject({ state: "output-error", errorText: "not_executed" });
  });

  it("annulation du corps (statut unknown du SDK) : interrupted", async () => {
    await run(hist());
    h.store.appendMessage.mockClear();
    await h.finish!.onFinish({ responseMessage: reply([{ type: "text", text: "dé" }]), outcome: { status: "unknown" } });
    expect(h.store.appendMessage.mock.calls[0][0].status).toBe("interrupted");
  });

  it("erreur fournisseur : error", async () => {
    await run(hist());
    h.store.appendMessage.mockClear();
    h.streamText.mock.calls[0][0].onError({ error: new Error(SECRET) });
    await h.finish!.onFinish({ responseMessage: reply([{ type: "text", text: "dé" }]), outcome: OK.complete });
    expect(h.store.appendMessage.mock.calls[0][0].status).toBe("error");
    expect(JSON.stringify(h.loggerError.mock.calls)).not.toContain(SECRET);
  });

  it("surrogate isolé nettoyé avant écriture", async () => {
    await run(hist());
    h.store.appendMessage.mockClear();
    await h.finish!.onFinish({ responseMessage: reply([{ type: "text", text: "a\uD800b" }]), outcome: OK.complete });
    expect((h.store.appendMessage.mock.calls[0][0].parts[0] as { text: string }).text).toBe("a\uFFFDb");
  });

  it("onFinish qui échoue en base : ne lève pas, journal sans contenu", async () => {
    await run(hist());
    h.store.appendMessage.mockRejectedValue(Object.assign(new Error(SECRET), { code: "08006" }));
    await expect(
      h.finish!.onFinish({ responseMessage: reply([{ type: "text", text: SECRET }]), outcome: OK.complete }),
    ).resolves.toBeUndefined();
    expect(h.loggerError).toHaveBeenCalled();
    expect(JSON.stringify(h.loggerError.mock.calls)).not.toContain(SECRET);
  });

  it("conversation supprimée pendant le flux : appendMessage false, aucune liaison", async () => {
    await run(hist());
    h.store.appendMessage.mockResolvedValue(false);
    await h.finish!.onFinish({
      responseMessage: reply([{ type: "tool-x", toolCallId: "t", state: "output-available", input: {}, output: { proposalId: "p" } }]),
      outcome: OK.complete,
    });
    expect(h.store.linkProposalsToMessage).not.toHaveBeenCalled();
  });

  it("outils : conversationId dans le contexte", async () => {
    await run(hist({ conversationId: CID }));
    expect(h.createChatTools.mock.calls[0][0]).toMatchObject({ conversationId: CID, orgId: "org-1" });
  });

  it("mode sans état : aucun appel au magasin, pas d'en-tête", async () => {
    const res = await run(make({ messages: [{ role: "user", content: "q" }] }));
    expect(Object.values(h.store).every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(res.headers.get("x-conversation-id")).toBeNull();
  });

  it("aucun appel du logger d'erreur ne reçoit le texte du message", async () => {
    const spy = h.loggerError;
    spy.mockClear();
    h.convert.mockRejectedValue(new Error("bad"));
    await run(hist());
    expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
  });

  it("R6 : réponse produite en local ou sans marque, jamais rejouée à un fournisseur cloud", async () => {
    const SECRET_REPLY = "CONTENU-CONFIDENTIEL-DE-LA-BASE-CLIENTS";
    h.store.loadMessages.mockResolvedValue([
      { id: "a", role: "user", parts: [{ type: "text", text: "q1" }] },
      { id: "b", role: "assistant", parts: [{ type: "text", text: SECRET_REPLY }, { type: "data-origin", data: { locality: "local" } }] },
      { id: "c", role: "user", parts: [{ type: "text", text: "q2" }] },
      { id: "d", role: "assistant", parts: [{ type: "text", text: SECRET_REPLY + " ancien" }] },
    ]);
    await run(make({ conversationId: CID, message: { role: "user", parts: [{ type: "text", text: "suite" }] } }));
    expect(JSON.stringify(h.convert.mock.calls[0][0])).not.toContain("CONTENU-CONFIDENTIEL");
  });

  it("R6 : fournisseur local, l'historique est rejoué en entier", async () => {
    h.plain.mockResolvedValue({ languageModel: {}, providerId: "l", model: "m", locality: "local" });
    h.withFallback.mockResolvedValue({ languageModel: {}, providerId: "l", model: "m", usageType: "chat_database_actions", locality: "local" });
    h.store.loadMessages.mockResolvedValue([
      { id: "a", role: "user", parts: [{ type: "text", text: "q1" }] },
      { id: "b", role: "assistant", parts: [{ type: "text", text: "reponse-locale" }, { type: "data-origin", data: { locality: "local" } }] },
    ]);
    await run(make({ conversationId: CID, message: { role: "user", parts: [{ type: "text", text: "suite" }] } }));
    expect(JSON.stringify(h.convert.mock.calls[0][0])).toContain("reponse-locale");
  });

  it("R6 : la réponse enregistrée porte la nature du fournisseur qui l'a produite", async () => {
    await run(hist({ newConversation: true }, "bonjour"));
    await h.finish!.onFinish({
      responseMessage: reply([{ type: "text", text: "salut" }]),
      outcome: OK.complete,
    });
    const stored = h.store.appendMessage.mock.calls.map((c) => c[0]).find((a) => a.role === "assistant");
    expect(stored.parts).toContainEqual({ type: "data-origin", data: { locality: "cloud" } });
  });
});
