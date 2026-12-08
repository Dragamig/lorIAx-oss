/**
 * Contre-relecture lot 3, N-B2 : la connexion LDAP ne doit jamais rétrograder
 * le rôle d'une adhésion existante. add-member n'est PAS simulé : seul le
 * stockage des adhésions l'est, et le test vérifie le rôle final.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const store = vi.hoisted(() => ({ members: new Map<string, string>() }));

vi.mock("@/lib/db", () => {
  const makeTx = () => {
    let kind = "org";
    let pending: { userId?: string; role?: string } = {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tx: any = {
      execute: async () => undefined,
      select: (sel: Record<string, unknown>) => {
        kind = "n" in sel ? "count" : "maxUsers" in sel ? "org" : "member";
        return tx;
      },
      from: () => tx,
      where: () => (kind === "count" ? Promise.resolve([{ n: store.members.size }]) : tx),
      for: async () => [{ maxUsers: null }],
      limit: async () => (store.members.has("u1") ? [{ userId: "u1" }] : []),
      insert: () => tx,
      values: (v: { userId: string; role: string }) => {
        pending = v;
        return tx;
      },
      onConflictDoNothing: async () => {
        if (!store.members.has(pending.userId!)) store.members.set(pending.userId!, pending.role!);
      },
      onConflictDoUpdate: async () => {
        store.members.set(pending.userId!, pending.role!);
      },
    };
    return tx;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: () => self,
    from: () => self,
    where: () => self,
    limit: async () => [{ id: "u1", email: "a@x.t", name: "A", passwordHash: null, ldapDn: "uid=a,dc=x", globalRole: "user", avatarUrl: null }],
    update: () => self,
    set: () => self,
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(makeTx()),
  };
  return { db: self };
});
vi.mock("@/lib/modules/hooks", () => ({ getHooks: () => ({ usage: { checkUsersLimit: async () => ({ max: null }) } }) }));
vi.mock("@/lib/git/repository", () => ({ initRepository: vi.fn() }));
vi.mock("@/lib/calendar/auto-provision", () => ({ ensurePersonalCalendar: vi.fn(async () => {}) }));
vi.mock("@/lib/org/get-org-id", () => ({ getDefaultOrgId: vi.fn(async () => "org") }));

import { syncLdapUser } from "@/lib/auth/ldap-sync";

const ldapUser = { dn: "uid=a,dc=x", email: "a@x.t", name: "A" };

beforeEach(() => store.members.clear());

describe("syncLdapUser : rôle d'une adhésion existante", () => {
  it("un propriétaire reconnecté reste owner", async () => {
    store.members.set("u1", "owner");
    await syncLdapUser(ldapUser);
    expect(store.members.get("u1")).toBe("owner");
  });
  it("un admin reconnecté reste admin", async () => {
    store.members.set("u1", "admin");
    await syncLdapUser(ldapUser);
    expect(store.members.get("u1")).toBe("admin");
  });
  it("une adhésion absente est créée en member", async () => {
    await syncLdapUser(ldapUser);
    expect(store.members.get("u1")).toBe("member");
  });
});
