import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  locality: "cloud" as string | undefined,
  levels: new Map<string, string>(),
  generateText: vi.fn(),
}));

vi.mock("ai", () => ({ generateText: (...a: unknown[]) => h.generateText(...a) }));
vi.mock("@/lib/ai/provider-resolver", () => ({
  getLanguageModelForUsageInOrg: async () => ({
    languageModel: {},
    providerId: "p1",
    model: "m",
    providerName: "Fournisseur",
    locality: h.locality,
  }),
}));
vi.mock("@/lib/ai/classification-sources", () => ({
  spaceClassifications: async (ids: string[]) =>
    new Map(ids.map((id) => [id, h.levels.get(id) ?? "secret"])),
}));
vi.mock("@/lib/ai/prompt-resolver", () => ({
  getSystemPrompt: async () => ({ prompt: "système", versionId: "v1" }),
}));
vi.mock("@/lib/ai/usage-logger", () => ({ logAIUsage: vi.fn() }));

import { summarizeMeeting, MEETING_SUMMARY_CLASSIFICATION_MESSAGE } from "./summarize";

beforeEach(() => {
  h.locality = "cloud";
  h.levels = new Map([["s-internal", "internal"], ["s-conf", "confidential"]]);
  h.generateText.mockReset().mockResolvedValue({ text: "Résumé", usage: {} });
});

describe("summarizeMeeting : plafond de classification (R6)", () => {
  it("espace interne, fournisseur cloud : le transcript est envoyé", async () => {
    expect(await summarizeMeeting("texte", "Titre", null, "s-internal")).toBe("Résumé");
    expect(h.generateText).toHaveBeenCalledTimes(1);
  });

  it("espace confidentiel, fournisseur cloud : rien n'est envoyé, message de refus", async () => {
    expect(await summarizeMeeting("texte", "Titre", null, "s-conf")).toBe(MEETING_SUMMARY_CLASSIFICATION_MESSAGE);
    expect(h.generateText).not.toHaveBeenCalled();
  });

  it("espace confidentiel, fournisseur local : le transcript est envoyé", async () => {
    h.locality = "local";
    expect(await summarizeMeeting("texte", "Titre", null, "s-conf")).toBe("Résumé");
  });

  it("fournisseur sans nature déclarée vaut cloud", async () => {
    h.locality = undefined;
    expect(await summarizeMeeting("texte", "Titre", null, "s-conf")).toBe(MEETING_SUMMARY_CLASSIFICATION_MESSAGE);
  });

  it("espace absent ou introuvable vaut secret : refusé en cloud", async () => {
    expect(await summarizeMeeting("texte", "Titre", null, null)).toBe(MEETING_SUMMARY_CLASSIFICATION_MESSAGE);
    expect(await summarizeMeeting("texte", "Titre", null, "inconnu")).toBe(MEETING_SUMMARY_CLASSIFICATION_MESSAGE);
    expect(h.generateText).not.toHaveBeenCalled();
  });
});
