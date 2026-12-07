import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as unknown[], selects: 0 }));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    from: () => self,
    innerJoin: () => self,
    where: () => self,
    limit: () => Promise.resolve(h.rows),
  };
  return { db: { select: () => { h.selects += 1; return self; } } };
});

import { isExternalContext } from "../external-provenance";

describe("provenance des données externes (item 49, A1)", () => {
  beforeEach(() => {
    h.rows = [];
    h.selects = 0;
  });

  it("un webhook entrant est externe, sans requête", async () => {
    expect(await isExternalContext({ event: "webhook_inbound" })).toBe(true);
    expect(h.selects).toBe(0);
  });

  it("sans ligne ni base, le contexte n'est pas externe (aucune requête)", async () => {
    expect(await isExternalContext({ event: "manual" })).toBe(false);
    expect(h.selects).toBe(0);
  });

  it("une ligne écrite par un automatisme webhook reste externe, quel que soit le déclencheur", async () => {
    h.rows = [{ id: "c1" }];
    expect(await isExternalContext({ event: "row_created", databaseId: "d", rowId: "r" })).toBe(true);
    expect(await isExternalContext({ event: "date_reached", databaseId: "d", rowId: "r" })).toBe(true);
  });

  it("une ligne sans historique webhook n'est pas externe", async () => {
    h.rows = [];
    expect(await isExternalContext({ event: "row_created", databaseId: "d", rowId: "r" })).toBe(false);
  });
});
