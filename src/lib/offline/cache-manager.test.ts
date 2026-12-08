import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  cacheSpace: vi.fn(async () => undefined),
  cacheDocumentTree: vi.fn(async () => undefined),
  cacheDocument: vi.fn(async () => undefined),
}));
vi.mock("./db", () => h);
vi.mock("idb", () => ({ openDB: vi.fn() }));
vi.mock("../logger", () => ({ logger: { error: vi.fn() } }));

import { openDB } from "idb";
import {
  populateDocTreeCache,
  populateDocumentCache,
  populateSpacesCache,
  purgeConfidentialOfflineCopies,
  evictStaleDocDatabases,
  touchDocDatabase,
  OFFLINE_PURGE_KEY,
} from "./cache-manager";

const doc = (classification: string | null) => ({
  markdown: "x",
  title: "t",
  icon: null,
  classification,
  spaceSlug: "s",
  updatedAt: "2026-12-07",
});

describe("cache hors ligne : filtre de classification (ASVS V14.3.3)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("ne stocke ni espace confidentiel ni espace secret", async () => {
    await populateSpacesCache([
      { slug: "a", classification: "internal" },
      { slug: "b", classification: "confidential" },
      { slug: "c", classification: "secret" },
      { slug: "d" },
    ]);
    expect(h.cacheSpace.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["a", "d"]);
  });

  it("ne stocke pas l'arborescence d'un espace classé", async () => {
    await populateDocTreeCache("s", [], "secret");
    await populateDocTreeCache("s", [], "confidential");
    expect(h.cacheDocumentTree).not.toHaveBeenCalled();
    await populateDocTreeCache("s", [], "internal");
    expect(h.cacheDocumentTree).toHaveBeenCalledTimes(1);
  });

  it("ne stocke pas le contenu d'un document confidentiel ou secret", async () => {
    await populateDocumentCache("1", doc("confidential"));
    await populateDocumentCache("2", doc("secret"));
    expect(h.cacheDocument).not.toHaveBeenCalled();
    await populateDocumentCache("3", doc("public"));
    expect(h.cacheDocument).toHaveBeenCalledTimes(1);
  });
});

function fakeDb(data: Record<string, Record<string, unknown>[]>) {
  const deleted: Record<string, unknown[]> = {};
  return {
    deleted,
    db: {
      transaction: (store: string) => {
        const rows = [...(data[store] ?? [])];
        deleted[store] = [];
        let i = 0;
        const next = (): unknown =>
          i < rows.length
            ? { value: rows[i], delete: async () => void deleted[store].push(rows[i]), continue: async () => (i++, next()) }
            : null;
        return { objectStore: () => ({ openCursor: async () => next() }), done: Promise.resolve() };
      },
    },
  };
}

function stubStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  return store;
}

describe("purge rétroactive des copies hors ligne confidentielles (relecture 6, I4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("supprime espaces, arborescences et documents confidentiels ou secrets, une seule fois", async () => {
    const store = stubStorage();
    const f = fakeDb({
      spaces: [
        { slug: "ok", classification: "internal" },
        { slug: "conf", classification: "confidential" },
      ],
      "document-tree": [{ spaceSlug: "ok" }, { spaceSlug: "conf" }],
      "document-content": [
        { documentId: "1", classification: "public", spaceSlug: "ok" },
        { documentId: "2", classification: "secret", spaceSlug: "ok" },
        { documentId: "3", classification: "internal", spaceSlug: "conf" },
      ],
    });
    vi.mocked(openDB).mockResolvedValue(f.db as never);
    await purgeConfidentialOfflineCopies();
    expect(f.deleted.spaces).toEqual([{ slug: "conf", classification: "confidential" }]);
    expect(f.deleted["document-tree"]).toEqual([{ spaceSlug: "conf" }]);
    expect(f.deleted["document-content"].map((d) => (d as { documentId: string }).documentId)).toEqual(["2", "3"]);
    expect(store.get(OFFLINE_PURGE_KEY)).toBe("1");
    vi.mocked(openDB).mockClear();
    await purgeConfidentialOfflineCopies();
    expect(openDB).not.toHaveBeenCalled();
  });

  it("supprime les bases loriax-doc-* plus vieilles que la limite et date celles sans date", async () => {
    const store = stubStorage();
    const DAY = 86_400_000;
    store.set("loriax-doc-lastwrite:loriax-doc-old", String(Date.now() - 8 * DAY));
    store.set("loriax-doc-lastwrite:loriax-doc-new", String(Date.now() - 1 * DAY));
    const deleteDatabase = vi.fn(() => {
      const req: { onsuccess?: () => void } = {};
      queueMicrotask(() => req.onsuccess?.());
      return req;
    });
    vi.stubGlobal("indexedDB", {
      databases: async () => [{ name: "loriax-doc-old" }, { name: "loriax-doc-new" }, { name: "loriax-doc-legacy" }, { name: "autre" }],
      deleteDatabase,
    });
    await evictStaleDocDatabases(7);
    expect(deleteDatabase).toHaveBeenCalledTimes(1);
    expect(deleteDatabase).toHaveBeenCalledWith("loriax-doc-old");
    expect(store.has("loriax-doc-lastwrite:loriax-doc-old")).toBe(false);
    expect(store.has("loriax-doc-lastwrite:loriax-doc-legacy")).toBe(true);
    touchDocDatabase("loriax-doc-new");
    expect(Number(store.get("loriax-doc-lastwrite:loriax-doc-new"))).toBeGreaterThan(Date.now() - 1000);
  });
});
