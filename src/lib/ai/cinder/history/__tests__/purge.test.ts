import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  purge: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  retention: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: { transaction: async (fn: (tx: unknown) => unknown) => fn({ execute: h.execute }) },
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: h.info, error: h.error },
  default: { info: h.info, error: h.error },
}));
vi.mock("../store", () => ({
  deleteExpiredConversationsBatch: vi.fn(),
  listOrgsWithConversations: h.purge,
}));
vi.mock("../retention-settings", () => ({ getHistoryRetention: h.retention }));

import { deleteExpiredConversationsBatch } from "../store";
import { isConversationsPurgeDisabled, purgeExpiredConversations, runConversationsPurgeJob } from "../purge";

describe("purge des conversations (sans base)", () => {
  const saved = process.env.AI_CONVERSATIONS_PURGE;
  beforeEach(() => {
    h.purge.mockReset();
    h.info.mockReset();
    h.error.mockReset();
    h.retention.mockReset();
    h.execute.mockReset();
    vi.mocked(deleteExpiredConversationsBatch).mockReset();
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.AI_CONVERSATIONS_PURGE;
    else process.env.AI_CONVERSATIONS_PURGE = saved;
  });

  it("n'est désactivée que par la valeur off", () => {
    delete process.env.AI_CONVERSATIONS_PURGE;
    expect(isConversationsPurgeDisabled()).toBe(false);
    for (const v of ["", "OFF", "0", "false", "on"]) {
      process.env.AI_CONVERSATIONS_PURGE = v;
      expect(isConversationsPurgeDisabled()).toBe(false);
    }
    process.env.AI_CONVERSATIONS_PURGE = "off";
    expect(isConversationsPurgeDisabled()).toBe(true);
  });

  it("le job n'élève jamais, même si la purge lève", async () => {
    h.purge.mockRejectedValue(new Error("boom"));
    await expect(runConversationsPurgeJob()).resolves.toBeUndefined();
    expect(h.error).toHaveBeenCalledTimes(1);
  });

  it("le job journalise exactement l'objet de comptes", async () => {
    h.purge.mockResolvedValue(["org-a"]);
    h.retention.mockResolvedValue({ retentionDays: 30 });
    h.execute.mockResolvedValue({ rows: [{ locked: true }] });
    vi.mocked(deleteExpiredConversationsBatch).mockResolvedValueOnce(3);
    await runConversationsPurgeJob();
    expect(h.info).toHaveBeenCalledWith(
      { conversations: 3, organizations: 1, failedOrganizations: 0 },
      expect.any(String),
    );
    expect(h.error).not.toHaveBeenCalled();
  });

  it("un échec par organisation journalise errName et code, jamais l'erreur brute", async () => {
    h.purge.mockResolvedValue(["org-a"]);
    const err = Object.assign(new Error("select ... params: 11111111-2222"), { code: "57014" });
    h.retention.mockRejectedValue(err);
    const res = await purgeExpiredConversations();
    expect(res.failedOrganizations).toBe(1);
    expect(h.error).toHaveBeenCalledTimes(1);
    const [obj] = h.error.mock.calls[0];
    expect(obj).toEqual({ errName: "Error", code: "57014" });
    expect(JSON.stringify(h.error.mock.calls)).not.toContain("params");
  });

  it("le job qui lève journalise errName et code seulement", async () => {
    h.purge.mockRejectedValue(Object.assign(new TypeError("SQL secret"), { code: "XX000" }));
    await runConversationsPurgeJob();
    expect(h.error.mock.calls[0][0]).toEqual({ errName: "TypeError", code: "XX000" });
    expect(JSON.stringify(h.error.mock.calls)).not.toContain("secret");
  });

  it("verrou tenu ailleurs : log info avec skipped et les comptes", async () => {
    h.purge.mockResolvedValue(["org-a"]);
    h.retention.mockResolvedValue({ retentionDays: 30 });
    h.execute.mockResolvedValue({ rows: [{ locked: false }] });
    const res = await purgeExpiredConversations();
    expect(res).toEqual({ conversations: 0, organizations: 0, failedOrganizations: 0 });
    expect(h.info).toHaveBeenCalledWith(
      { skipped: true, conversations: 0, organizations: 0 },
      expect.stringContaining("verrou"),
    );
  });
});
