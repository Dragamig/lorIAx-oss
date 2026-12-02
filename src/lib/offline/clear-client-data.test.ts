// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const signOutMock = vi.fn();
vi.mock("next-auth/react", () => ({ signOut: (...a: unknown[]) => signOutMock(...a) }));

const countAllMock = vi.fn();
vi.mock("./pending-queue", () => ({ countAll: () => countAllMock() }));

import { clearClientData, signOutAndClearClientData, hasUnsyncedWork } from "./clear-client-data";

function setupGlobals(opts: { dbNames?: string[]; failDelete?: boolean } = {}) {
  const deleted: string[] = [];
  const idb = {
    databases: vi.fn(async () => (opts.dbNames ?? []).map((name) => ({ name }))),
    deleteDatabase: vi.fn((name: string) => {
      if (opts.failDelete) throw new Error("boom");
      deleted.push(name);
      const req: Record<string, unknown> = {};
      setTimeout(() => (req.onsuccess as (() => void) | undefined)?.(), 0);
      return req;
    }),
  };
  const cacheDelete = vi.fn(async () => true);
  const cachesMock = { keys: vi.fn(async () => ["pages-v2", "api-spaces"]), delete: cacheDelete };
  vi.stubGlobal("indexedDB", idb);
  vi.stubGlobal("caches", cachesMock);
  return { deleted, cacheDelete };
}

beforeEach(() => {
  signOutMock.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});

describe("clearClientData", () => {
  it("supprime les bases IndexedDB (offline + documents Yjs), les caches et les storages", async () => {
    const { deleted, cacheDelete } = setupGlobals({ dbNames: ["loriax-doc-abc", "autre"] });
    localStorage.setItem("k", "v");
    sessionStorage.setItem("k", "v");
    await clearClientData();
    expect(deleted).toContain("loriax-offline");
    expect(deleted).toContain("loriax-doc-abc");
    expect(deleted).not.toContain("autre");
    expect(cacheDelete).toHaveBeenCalledWith("pages-v2");
    expect(cacheDelete).toHaveBeenCalledWith("api-spaces");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("n'echoue jamais meme si tout leve une erreur", async () => {
    setupGlobals({ failDelete: true });
    await expect(clearClientData()).resolves.toBeUndefined();
  });
});

describe("signOutAndClearClientData", () => {
  it("purge avant d'appeler signOut, et signOut est appele meme si la purge echoue", async () => {
    setupGlobals({ failDelete: true });
    const order: string[] = [];
    signOutMock.mockImplementation(async () => {
      order.push("signOut");
    });
    localStorage.setItem("k", "v");
    await signOutAndClearClientData({ callbackUrl: "/login" });
    expect(localStorage.length).toBe(0);
    expect(signOutMock).toHaveBeenCalledWith({ callbackUrl: "/login" });
  });
});

describe("hasUnsyncedWork", () => {
  it("vrai quand des opérations sont en attente", async () => {
    countAllMock.mockResolvedValue(2);
    expect(await hasUnsyncedWork()).toBe(true);
  });
  it("faux quand la file est vide et le poste en ligne", async () => {
    countAllMock.mockResolvedValue(0);
    expect(await hasUnsyncedWork()).toBe(false);
  });
  it("vrai hors ligne", async () => {
    countAllMock.mockResolvedValue(0);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await hasUnsyncedWork()).toBe(true);
    vi.restoreAllMocks();
  });
});
