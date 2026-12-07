import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ batches: [] as string[][], limits: [] as number[], deleted: [] as string[][] }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async (n: number) => (h.limits.push(n), (h.batches.shift() ?? []).map((id) => ({ id }))),
        }),
      }),
    }),
    delete: () => ({ where: async (c: { ids: string[] }) => void h.deleted.push(c.ids) }),
  },
}));
vi.mock("@/lib/db/schema-auth-sessions", () => ({
  authSessions: { id: "id", revokedAt: "revokedAt", lastSeenAt: "lastSeenAt" },
}));
vi.mock("drizzle-orm", () => ({
  and: () => 0,
  or: () => 0,
  lt: () => 0,
  isNotNull: () => 0,
  inArray: (_c: unknown, ids: string[]) => ({ ids }),
}));

import { AUTH_SESSION_PURGE_BATCH, purgeAuthSessions } from "../purge-sessions";

beforeEach(() => {
  h.batches = [];
  h.limits = [];
  h.deleted = [];
});

describe("purgeAuthSessions", () => {
  it("ne supprime rien quand aucune ligne n'est éligible", async () => {
    expect(await purgeAuthSessions()).toBe(0);
    expect(h.deleted).toEqual([]);
  });

  it("supprime uniquement les identifiants éligibles retournés par la sélection bornée", async () => {
    h.batches = [["a", "b"]];
    expect(await purgeAuthSessions()).toBe(2);
    expect(h.deleted).toEqual([["a", "b"]]);
    expect(h.limits).toEqual([AUTH_SESSION_PURGE_BATCH]);
  });

  it("enchaîne les lots tant qu'un lot est plein", async () => {
    const full = Array.from({ length: AUTH_SESSION_PURGE_BATCH }, (_, i) => `x${i}`);
    h.batches = [full, ["z"]];
    expect(await purgeAuthSessions()).toBe(AUTH_SESSION_PURGE_BATCH + 1);
    expect(h.deleted).toHaveLength(2);
  });
});
