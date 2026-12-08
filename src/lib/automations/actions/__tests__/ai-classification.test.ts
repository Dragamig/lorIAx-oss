import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * R6 (V14.2.3) : l'action IA des automatismes n'envoie pas à un fournisseur
 * cloud un contexte dont une source dépasse le plafond.
 */
const generateText = vi.fn();
const resolver = vi.fn();
const classes = { db: "internal", space: "internal", doc: "internal" };
vi.mock("ai", () => ({ generateText: (...a: unknown[]) => generateText(...a) }));
vi.mock("@/lib/ai/provider-resolver", () => ({ getLanguageModelForUsageInOrg: (...a: unknown[]) => resolver(...a) }));
vi.mock("@/lib/ai/org-scope", () => ({ orgIdForAutomation: vi.fn(async () => null) }));
vi.mock("@/lib/ai/usage-logger", () => ({ logAIUsage: vi.fn() }));
vi.mock("@/lib/storage/s3", () => ({ uploadFile: vi.fn() }));
vi.mock("@/lib/automations/external-provenance", () => ({ isExternalContext: vi.fn(async () => false) }));
vi.mock("@/lib/automations/document-generator", () => ({
  generatePdf: vi.fn(),
  generateDocx: vi.fn(),
  buildDocumentKey: vi.fn(),
  DOCUMENT_MIME: {},
}));
vi.mock("@/lib/ai/classification-sources", () => ({
  databaseClassifications: async (ids: string[]) => new Map(ids.map((i) => [i, classes.db])),
  spaceClassifications: async (ids: string[]) => new Map(ids.map((i) => [i, classes.space])),
  documentClassifications: async (ids: string[]) => new Map(ids.map((i) => [i, classes.doc])),
}));

import { aiAction, AUTOMATION_CLASSIFICATION_REFUSAL } from "../ai";

const automation = { id: "a1", name: "A", createdBy: null, databaseId: "db-1", spaceId: null } as never;
const exec = (ctx: Record<string, unknown>, prompt = "Résume {{row.id}}") =>
  aiAction.execute({ prompt }, automation, ctx as never);

beforeEach(() => {
  generateText.mockReset().mockResolvedValue({ text: "ok", usage: {} });
  resolver.mockReset().mockResolvedValue({ languageModel: {}, providerId: "p", model: "m", locality: "cloud" });
  classes.db = classes.space = classes.doc = "internal";
});

describe("action IA : plafond de classification", () => {
  it("cloud + base d'un espace confidentiel : aucun appel au fournisseur", async () => {
    classes.db = "confidential";
    await expect(exec({ databaseId: "db-1", rowId: "r1", cells: { c: "SECRET-CLIENT" } })).rejects.toThrow(
      AUTOMATION_CLASSIFICATION_REFUSAL,
    );
    expect(generateText).not.toHaveBeenCalled();
  });

  it("cloud + document secret du contexte : refusé", async () => {
    classes.doc = "secret";
    await expect(exec({ documentId: "d1", spaceId: "s1" })).rejects.toThrow(AUTOMATION_CLASSIFICATION_REFUSAL);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("cloud + base lue par une étape précédente (find_row) au-dessus du plafond : refusé", async () => {
    classes.db = "confidential";
    await expect(
      aiAction.execute({ prompt: "x {{variables.f.foundRow.id}}" }, { ...(automation as object), databaseId: null } as never, {
        variables: { f: { foundRow: { id: "r" }, databaseId: "db-9" } },
      } as never),
    ).rejects.toThrow(AUTOMATION_CLASSIFICATION_REFUSAL);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("cloud + contexte interne : appel normal", async () => {
    await exec({ databaseId: "db-1", rowId: "r1" });
    expect(generateText).toHaveBeenCalledTimes(1);
  });

  it("local + contexte secret : appel normal", async () => {
    resolver.mockResolvedValue({ languageModel: {}, providerId: "p", model: "m", locality: "local" });
    classes.db = "secret";
    await exec({ databaseId: "db-1", rowId: "r1" });
    expect(generateText).toHaveBeenCalledTimes(1);
  });

  it("fournisseur sans nature déclarée : traité comme cloud", async () => {
    resolver.mockResolvedValue({ languageModel: {}, providerId: "p", model: "m" });
    classes.db = "secret";
    await expect(exec({ databaseId: "db-1", rowId: "r1" })).rejects.toThrow(AUTOMATION_CLASSIFICATION_REFUSAL);
  });

  it("prompt statique sans emprunt au contexte : aucun contenu de l'instance envoyé, pas de refus", async () => {
    classes.db = "secret";
    await exec({ databaseId: "db-1" }, "Écris un poème");
    expect(generateText).toHaveBeenCalledTimes(1);
  });
});
