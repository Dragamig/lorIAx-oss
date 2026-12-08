import { describe, it, expect, vi } from "vitest";

const executed: unknown[] = [];
vi.mock("@/lib/db", () => ({
  db: {
    transaction: async (fn: (t: unknown) => unknown) =>
      fn({ execute: async (q: unknown) => void executed.push(q) }),
  },
}));

vi.mock("./relation-sync", () => ({
  lockRelationPairs: async () => void executed.push("relpair"),
}));

import { decodeCursor, encodeCursor, paginate, parseSort, sortRows, withDatabaseLock } from "./api-rows";

const cols = [
  { id: "c1", name: "Statut", type: "select", config: null },
  { id: "c2", name: "Note", type: "number", config: null },
  { id: "c3", name: "Pièces", type: "attachment", config: null },
];

describe("parseSort", () => {
  it("résout par nom ou id, asc par défaut", () => {
    expect(parseSort("Statut:desc", cols)).toEqual({ ok: true, sort: { columnId: "c1", direction: "desc" } });
    expect(parseSort("c2", cols)).toEqual({ ok: true, sort: { columnId: "c2", direction: "asc" } });
  });
  it("refuse colonne inconnue, non triable, direction invalide", () => {
    expect(parseSort("Nope:asc", cols).ok).toBe(false);
    expect(parseSort("Pièces:asc", cols).ok).toBe(false);
    expect(parseSort("Statut:up", cols).ok).toBe(false);
  });
});

describe("sortRows et paginate", () => {
  const rows = [
    { id: "a", cells: { c2: 3 } },
    { id: "b", cells: { c2: 1 } },
    { id: "c", cells: { c2: 1 } },
  ];
  it("tri stable", () => {
    const out = sortRows(rows, { columnId: "c2", direction: "asc" }, cols);
    expect(out.map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
  it("curseur opaque : pages successives sans doublon", () => {
    const p1 = paginate(rows, 2, null)!;
    expect(p1.page.map((r) => r.id)).toEqual(["a", "b"]);
    const p2 = paginate(rows, 2, p1.nextCursor)!;
    expect(p2.page.map((r) => r.id)).toEqual(["c"]);
    expect(p2.nextCursor).toBeNull();
  });
  it("curseur invalide ou inconnu : null", () => {
    expect(paginate(rows, 2, "zzz")).toBeNull();
    expect(paginate(rows, 2, encodeCursor("inconnu"))).toBeNull();
    expect(decodeCursor(encodeCursor("a"))).toBe("a");
  });
});

describe("withDatabaseLock", () => {
  it("prend relpair AVANT le verrou de la base (ordre de row-writes)", async () => {
    executed.length = 0;
    await withDatabaseLock("db1", async () => {});
    expect(executed[0]).toBe("relpair");
    expect(JSON.stringify(executed[1])).toContain("pg_advisory_xact_lock");
  });

  it("prend le verrou advisory de la base avant le callback", async () => {
    executed.length = 0;
    let lockedBefore = false;
    await withDatabaseLock("db1", async () => {
      lockedBefore = executed.length === 2;
    });
    expect(lockedBefore).toBe(true);
    expect(JSON.stringify(executed[1])).toContain("pg_advisory_xact_lock");
    expect(JSON.stringify(executed[1])).toContain("hashtextextended");
  });
});
