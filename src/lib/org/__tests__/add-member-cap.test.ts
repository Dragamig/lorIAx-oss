/**
 * Item 40 : le plafond max_users est contrôlé sous verrou de ligne. La base est
 * simulée : `for("update")` prend un verrou qui n'est rendu qu'en fin de transaction.
 */
import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({
  maxUsers: 1 as number | null,
  planMax: null as number | null,
  members: new Set<string>(),
  tail: Promise.resolve(),
  activeTx: 0,
  strictHook: false,
  conflictMode: null as string | null,
  existing: false,
}));

vi.mock("@/lib/db/schema-org", () => ({
  organizations: { maxUsers: "max", id: "id" },
  organizationMembers: { organizationId: "o", userId: "u" },
}));
vi.mock("@/lib/modules/hooks", () => ({
  getHooks: () => ({
    usage: {
      checkUsersLimit: async () => {
        // Le crochet lit le pool global : interdit pendant qu'une transaction tient le verrou.
        if (h.strictHook && h.activeTx > 0) throw new Error("lecture hors tx pendant le verrou");
        return { max: h.planMax };
      },
    },
  }),
}));
vi.mock("drizzle-orm", () => ({ and: vi.fn(), eq: vi.fn(), count: vi.fn(), sql: vi.fn() }));
vi.mock("@/lib/db", () => {
  const makeTx = (state: { release?: () => void; target?: string }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tx: any = {
      select: (sel: Record<string, unknown>) => {
        state.target = "n" in sel ? "count" : "maxUsers" in sel ? "org" : "member";
        return tx;
      },
      from: () => tx,
      where: () => tx,
      limit: async () => (state.target === "member" ? (h.existing ? [{ userId: "x" }] : []) : [{ maxUsers: h.maxUsers }]),
      for: async () => {
        const prev = h.tail;
        let release!: () => void;
        h.tail = new Promise<void>((r) => (release = r));
        state.release = release;
        await prev;
        return [{ maxUsers: h.maxUsers }];
      },
      execute: async () => undefined,
      insert: () => tx,
      values: (v: { userId: string }) => {
        h.members.add(v.userId);
        return tx;
      },
      onConflictDoUpdate: async () => {
        h.conflictMode = "update";
      },
      onConflictDoNothing: async () => {
        h.conflictMode = "nothing";
      },
      then: undefined,
    };
    // `count()` : lecture du nombre de membres, après un yield pour exposer une course.
    const origWhere = tx.where;
    tx.where = () => {
      const r = origWhere();
      if (state.target === "count") {
        return Promise.resolve().then(() => new Promise((res) => setTimeout(res, 5))).then(() => [{ n: h.members.size }]);
      }
      if (state.target === "member") return { limit: async () => (h.existing ? [{ userId: "x" }] : []) };
      return r;
    };
    return tx;
  };
  return {
    db: {
      transaction: async (cb: (t: unknown) => Promise<unknown>) => {
        const state: { release?: () => void } = {};
        h.activeTx++;
        try {
          return await cb(makeTx(state));
        } finally {
          h.activeTx--;
          state.release?.();
        }
      },
    },
  };
});

import { addMemberInTx, addMemberWithinCap } from "../add-member";

import { beforeEach } from "vitest";
beforeEach(() => {
  h.planMax = null;
  h.strictHook = false;
  h.conflictMode = null;
  h.existing = false;
});

describe("addMemberWithinCap", () => {
  it("deux ajouts simultanés ne dépassent pas max_users", async () => {
    h.maxUsers = 1;
    h.members.clear();
    const [a, b] = await Promise.all([
      addMemberWithinCap({ orgId: "o", userId: "u1", role: "member" }),
      addMemberWithinCap({ orgId: "o", userId: "u2", role: "member" }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(h.members.size).toBe(1);
    const refused = [a, b].find((r) => !r.ok);
    expect(refused).toEqual({ ok: false, reason: "org-full" });
  });

  it("sans plafond (null), les deux ajouts passent", async () => {
    h.maxUsers = null;
    h.members.clear();
    const res = await Promise.all([
      addMemberWithinCap({ orgId: "o", userId: "u1", role: "member" }),
      addMemberWithinCap({ orgId: "o", userId: "u2", role: "member" }),
    ]);
    expect(res.every((r) => r.ok)).toBe(true);
  });

  it("le plafond du plan s'applique aussi, le plus strict l'emporte", async () => {
    h.maxUsers = null;
    h.planMax = 1;
    h.members.clear();
    const [a, b] = await Promise.all([
      addMemberWithinCap({ orgId: "o", userId: "u1", role: "member" }),
      addMemberWithinCap({ orgId: "o", userId: "u2", role: "member" }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(h.members.size).toBe(1);
  });

  it("le plafond du plan est lu hors transaction, jamais pendant le verrou", async () => {
    h.maxUsers = null;
    h.planMax = 5;
    h.members.clear();
    h.strictHook = true;
    const res = await addMemberWithinCap({ orgId: "o", userId: "u1", role: "member" });
    expect(res.ok).toBe(true);
  });

  it("addMemberInTx n'appelle jamais le crochet d'usage (plafond passé en paramètre)", async () => {
    h.maxUsers = null;
    h.members.clear();
    h.strictHook = true;
    const { db } = await import("@/lib/db");
    const res = await db.transaction((tx) =>
      addMemberInTx(tx as never, { orgId: "o", userId: "u1", role: "member", planCap: 5 }),
    );
    expect(res.ok).toBe(true);
  });

  it("keepExistingRole : ne modifie pas une adhésion existante", async () => {
    h.maxUsers = null;
    h.existing = true;
    await addMemberWithinCap({ orgId: "o", userId: "u1", role: "member", keepExistingRole: true });
    expect(h.conflictMode).toBe("nothing");
  });

  it("sans keepExistingRole, le rôle est mis à jour", async () => {
    h.maxUsers = null;
    h.existing = true;
    await addMemberWithinCap({ orgId: "o", userId: "u1", role: "admin" });
    expect(h.conflictMode).toBe("update");
  });
});
