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
beforeEach(() => vi.clearAllMocks());

describe("create_document : homonymes", () => {
  it("le titre est conservé, l'unicité du chemin relève de createDocument", async () => {
    vi.mocked(createDocument).mockImplementation((async (input: { title: string }) => ({
      id: "id-1",
      title: input.title,
    })) as never);
    const res = (await createDocumentAction.execute(cfg, automation, ctx)) as { createdDocument: { title: string } };
    expect(res.createdDocument.title).toBe("Nouveau document");
    expect(createDocument).toHaveBeenCalledTimes(1);
  });

  it("une erreur remonte sans nouvelle tentative", async () => {
    vi.mocked(createDocument).mockRejectedValue(new Error("boom"));
    await expect(createDocumentAction.execute(cfg, automation, ctx)).rejects.toThrow("boom");
    expect(createDocument).toHaveBeenCalledTimes(1);
  });
});
