import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/documents/create-spreadsheet-document", () => ({
  createSpreadsheetDocument: vi.fn(),
  ParentDocumentNotFoundError: class extends Error {},
}));
vi.mock("@/lib/crm/demand-lines-ai", () => ({ extractDemandLinesFromBody: vi.fn() }));
vi.mock("@/lib/documents/create-document", () => ({ createDocument: vi.fn() }));
vi.mock("@/lib/templates/instantiate", () => ({ instantiateTemplate: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/automations/target-space", () => ({
  resolveTargetSpaceId: vi.fn(async () => "space-1"),
}));

import { createDocumentAction } from "../create-document";
import { createDocument } from "@/lib/documents/create-document";
import type { AutomationRow, ExecutionContext } from "../types";

const automation: AutomationRow = {
  id: "a1", databaseId: null, spaceId: "space-1", name: "T", triggerType: "manual",
  triggerConfig: null, actionType: "create_document", actionConfig: null, enabled: true,
  lastRunAt: null, createdBy: "user-1",
};
const ctx = { event: "manual" } as ExecutionContext;
const cfg = { title: "Nouveau document" };
const dup = () => Object.assign(new Error("dup"), { code: "23505" });

// Simule l'index unique (space_id, slug) : un titre déjà pris lève 23505.
function simulateUniqueIndex() {
  const taken = new Set<string>();
  vi.mocked(createDocument).mockImplementation((async (input: { title: string }) => {
    if (taken.has(input.title)) throw dup();
    taken.add(input.title);
    return { id: `id-${taken.size}`, title: input.title };
  }) as never);
}

beforeEach(() => vi.clearAllMocks());

describe("create_document : homonymes", () => {
  it("deux créations dans le même espace : suffixe -2 puis -3", async () => {
    simulateUniqueIndex();
    const titles: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = (await createDocumentAction.execute(cfg, automation, ctx)) as { createdDocument: { title: string } };
      titles.push(res.createdDocument.title);
    }
    expect(titles).toEqual(["Nouveau document", "Nouveau document 2", "Nouveau document 3"]);
  });

  it("une autre erreur que l'unicité remonte sans nouvelle tentative", async () => {
    vi.mocked(createDocument).mockRejectedValue(new Error("boom"));
    await expect(createDocumentAction.execute(cfg, automation, ctx)).rejects.toThrow("boom");
    expect(createDocument).toHaveBeenCalledTimes(1);
  });
});
