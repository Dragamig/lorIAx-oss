import { describe, it, expect, vi, beforeEach } from "vitest";

const store = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/settings/system-settings", () => ({
  getSetting: (...a: unknown[]) => store.get(...a),
  setSetting: (...a: unknown[]) => store.set(...a),
}));

import {
  HISTORY_RETENTION_DEFAULT,
  HISTORY_RETENTION_MAX,
  HISTORY_RETENTION_MIN,
  historyRetentionKey,
  isValidRetentionDays,
  isValidRetentionInput,
  normalizeHistoryRetention,
} from "../retention-settings-shared";
import { getHistoryRetention, saveHistoryRetention } from "../retention-settings";

beforeEach(() => {
  store.get.mockReset();
  store.set.mockReset();
});

describe("retention-settings-shared", () => {
  it("constantes", () => {
    expect([HISTORY_RETENTION_MIN, HISTORY_RETENTION_MAX, HISTORY_RETENTION_DEFAULT]).toEqual([7, 365, 30]);
  });

  it("clé par organisation", () => {
    expect(historyRetentionKey("o1")).toBe("ai_history:o1");
  });

  it.each([
    null,
    undefined,
    {},
    { retentionDays: 0 },
    { retentionDays: -5 },
    { retentionDays: 3 },
    { retentionDays: 6 },
    { retentionDays: 366 },
    { retentionDays: 30.5 },
    { retentionDays: "30" },
    { retentionDays: NaN },
    { retentionDays: Infinity },
    { retentionDays: null },
    [],
    "x",
    30,
  ])("valeur invalide %j vaut 30", (raw) => {
    expect(normalizeHistoryRetention(raw)).toEqual({ retentionDays: 30 });
  });

  it.each([7, 30, 365])("valeur valide %i conservée", (n) => {
    expect(normalizeHistoryRetention({ retentionDays: n })).toEqual({ retentionDays: n });
  });

  it("isValidRetentionDays", () => {
    expect(isValidRetentionDays(7)).toBe(true);
    expect(isValidRetentionDays(365)).toBe(true);
    expect(isValidRetentionDays(6)).toBe(false);
    expect(isValidRetentionDays("30")).toBe(false);
  });

  it.each(["7", "365", "30"])("champ %j accepté", (t) => {
    expect(isValidRetentionInput(t)).toBe(true);
  });

  it.each(["", "6", "366", "30.5", "-7", "1e2", " 30", "abc", "+30", "030x"])("champ %j refusé", (t) => {
    expect(isValidRetentionInput(t)).toBe(false);
  });
});

describe("retention-settings (serveur)", () => {
  it("lit la clé de l'organisation demandée seulement", async () => {
    store.get.mockResolvedValue({ retentionDays: 90 });
    await expect(getHistoryRetention("o1")).resolves.toEqual({ retentionDays: 90 });
    expect(store.get).toHaveBeenCalledTimes(1);
    expect(store.get).toHaveBeenCalledWith("ai_history:o1");
  });

  it("absent vaut 30", async () => {
    store.get.mockResolvedValue(null);
    await expect(getHistoryRetention("o1")).resolves.toEqual({ retentionDays: 30 });
  });

  it("propage l'erreur de lecture", async () => {
    store.get.mockRejectedValue(new Error("db down"));
    await expect(getHistoryRetention("o1")).rejects.toThrow("db down");
  });

  it("écrit la valeur normalisée", async () => {
    await saveHistoryRetention("o1", { retentionDays: 3 });
    expect(store.set).toHaveBeenCalledWith("ai_history:o1", { retentionDays: 30 });
    await saveHistoryRetention("o1", { retentionDays: 90 });
    expect(store.set).toHaveBeenLastCalledWith("ai_history:o1", { retentionDays: 90 });
  });
});
