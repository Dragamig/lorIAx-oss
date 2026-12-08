/**
 * ASVS L2 item 27 : l'inscription est atomique. Si la création de l'espace
 * échoue, la transaction est annulée : aucun utilisateur orphelin n'est
 * conservé, et aucun effet externe (git, e-mail) n'est déclenché.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  committed: [] as string[],
  failOn: null as string | null,
  slugs: [] as string[],
}));

vi.mock("@/lib/db", () => {
  const tableName = (t: unknown) => String((t as { __name?: string }).__name ?? "?");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const select: any = {
    from: () => select,
    where: () => select,
    limit: () => Promise.resolve([]),
  };
  const makeTx = (pending: string[]) => ({
    insert: (t: unknown) => {
      const name = tableName(t);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = {
        values: (v: { slug?: string }) => {
          if (v?.slug) state.slugs.push(v.slug);
          return chain;
        },
        returning: async () => {
          if (state.failOn === name) throw new Error("boom " + name);
          pending.push(name);
          return [{ id: "user-1" }];
        },
        onConflictDoNothing: async () => {
          if (state.failOn === name) throw new Error("boom " + name);
          pending.push(name);
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        then: (ok: any, ko: any) =>
          (state.failOn === name
            ? Promise.reject(new Error("boom " + name))
            : Promise.resolve(pending.push(name) && undefined)
          ).then(ok, ko),
      };
      return chain;
    },
  });
  const db = {
    select: () => select,
    // Sémantique transactionnelle : rien n'est validé si le callback lève.
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const pending: string[] = [];
      const result = await fn(makeTx(pending));
      state.committed.push(...pending);
      return result;
    },
    // Hors transaction : toute écriture serait validée immédiatement.
    insert: (t: unknown) => {
      state.committed.push(tableName(t));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = {
        values: () => chain,
        returning: async () => [{ id: "user-1" }],
        onConflictDoNothing: async () => undefined,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        then: (ok: any, ko: any) => Promise.resolve(undefined).then(ok, ko),
      };
      return chain;
    },
  };
  return { db };
});

vi.mock("@/lib/db/schema", () => ({
  users: { __name: "users", id: "id", email: "email", name: "name", emailVerifiedAt: "e" },
  spaces: { __name: "spaces" },
}));
vi.mock("@/lib/db/schema-org", () => ({ organizationMembers: { __name: "members" } }));

const initRepository = vi.hoisted(() => vi.fn(async () => {}));
const capState = vi.hoisted(() => ({ full: false }));
vi.mock("@/lib/org/add-member", async () => {
  const { organizationMembers } = await import("@/lib/db/schema-org");
  class OrgFullError extends Error {}
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const addMemberInTx = async (tx: any, a: { orgId: string; userId: string; role: string }) => {
    if (capState.full) return { ok: false as const, reason: "org-full" as const };
    await tx.insert(organizationMembers).values({ organizationId: a.orgId, userId: a.userId, role: a.role }).onConflictDoNothing();
    return { ok: true as const };
  };
  return { OrgFullError, resolvePlanCap: async () => null, addMemberInTx, addMemberWithinCap: async () => ({ ok: true as const }) };
});
vi.mock("@/lib/git/repository", () => ({ initRepository }));
const ensurePersonalCalendar = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/calendar/auto-provision", () => ({ ensurePersonalCalendar }));
vi.mock("@/lib/org/get-org-id", () => ({ getDefaultOrgId: async () => "org-1" }));
vi.mock("@/lib/auth/registration-policy", () => ({ getRegistrationRefusal: async () => null }));
vi.mock("@/lib/auth/registration-setting", () => ({ isRegistrationOpen: async () => true }));
const sendVerificationEmail = vi.hoisted(() => vi.fn(async () => ({ sent: true })));
vi.mock("@/lib/auth/email-verification", () => ({ sendVerificationEmail }));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn(async () => {}) }));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "hash") } }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST } from "@/app/api/auth/register/route";
import { registerHooks, resetHooksForTests } from "@/lib/modules/hooks";

beforeEach(() => {
  state.committed = [];
  state.failOn = null;
  state.slugs = [];
  initRepository.mockClear();
  sendVerificationEmail.mockClear();
  delete process.env.REDIS_URL;
  resetHooksForTests();
  registerHooks({
    usage: {
      checkUsersLimit: async () => ({ exceeded: false, current: 1, max: 10, percentage: 10 }),
      checkSpacesLimit: async () => {
        throw new Error("unused");
      },
      getOrgStorageLimitBytes: async () => null,
    },
  });
});

let seq = 0;
const req = (name = "Utilisateur") =>
  new Request("http://localhost/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `203.0.113.${40 + seq}` },
    body: JSON.stringify({
      name,
      email: `atomique-${Date.now()}-${seq++}@example.test`,
      password: "vK9#mQ2$xL7!pR4z",
    }),
  });

describe("/api/auth/register : atomicité", () => {
  it("un échec de création d'espace n'écrit rien (pas d'utilisateur orphelin)", async () => {
    state.failOn = "spaces";
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(state.committed).toEqual([]);
    expect(initRepository).not.toHaveBeenCalled();
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("le succès valide utilisateur, appartenance et espace ensemble, puis déclenche les effets externes", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(state.committed).toEqual(["users", "members", "spaces"]);
    expect(initRepository).toHaveBeenCalledTimes(1);
  });

  it.each([["Marie Martin"], ["田中太郎"], ["王小明"]])(
    "slug d'espace unique et non vide pour %s",
    async (name) => {
      const res = await POST(req(name));
      expect(res.status).toBe(200);
      expect(state.slugs).toHaveLength(1);
      expect(state.slugs[0]).toMatch(/^personal-([a-z0-9-]+-)?user1$/);
      expect(state.slugs[0]).toContain("user-1".replace(/-/g, ""));
    },
  );

  it("plafond d'utilisateurs atteint sous verrou : 403, rien n'est validé, aucun effet externe", async () => {
    capState.full = true;
    try {
      const res = await POST(req());
      expect(res.status).toBe(403);
      expect(state.committed).toEqual([]);
      expect(initRepository).not.toHaveBeenCalled();
      expect(sendVerificationEmail).not.toHaveBeenCalled();
    } finally {
      capState.full = false;
    }
  });
});
