/** ASVS V6.8.1 : pas de rattachement LDAP automatique d'un compte local doté d'un mot de passe. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const dbState = vi.hoisted(() => ({ queue: [] as unknown[][], updates: 0 }));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve(dbState.queue.shift() ?? [])),
    update: vi.fn(() => { dbState.updates++; return self; }),
    set: vi.fn(() => self),
    insert: vi.fn(() => self),
    values: vi.fn(() => self),
    onConflictDoNothing: vi.fn(async () => undefined),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(self),
    returning: vi.fn(async () => [{ id: "new", email: "n@x.t", name: "N", globalRole: "user", avatarUrl: null }]),
  };
  return { db: self };
});
vi.mock("@/lib/org/add-member", async () => {
  const { organizationMembers } = await import("@/lib/db/schema-org");
  class OrgFullError extends Error {}
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const addMemberInTx = async (tx: any, a: { orgId: string; userId: string; role: string }) => {
    await tx.insert(organizationMembers).values({ organizationId: a.orgId, userId: a.userId, role: a.role }).onConflictDoNothing();
    return { ok: true as const };
  };
  return { OrgFullError, addMemberInTx, resolvePlanCap: async () => null, addMemberWithinCap: async () => ({ ok: true as const }) };
});
vi.mock("@/lib/git/repository", () => ({ initRepository: vi.fn() }));
vi.mock("@/lib/calendar/auto-provision", () => ({ ensurePersonalCalendar: vi.fn(async () => {}) }));
vi.mock("@/lib/org/get-org-id", () => ({ getDefaultOrgId: vi.fn(async () => "org") }));

import { syncLdapUser } from "@/lib/auth/ldap-sync";

const ldapUser = { dn: "uid=a,dc=x", email: "A@x.t", name: "A" };
const local = (extra: Record<string, unknown>) => ({
  id: "u1", email: "a@x.t", name: "A", passwordHash: null, ldapDn: null, globalRole: "user", avatarUrl: null, ...extra,
});

beforeEach(() => { dbState.queue = []; dbState.updates = 0; });

describe("syncLdapUser", () => {
  it("compte local avec passwordHash trouvé par e-mail : refus, rien n'est écrit", async () => {
    dbState.queue.push([], [local({ passwordHash: "$2a$x" })]);
    await expect(syncLdapUser(ldapUser)).rejects.toThrow();
    expect(dbState.updates).toBe(0);
  });
  it("compte déjà lié à un autre DN trouvé par e-mail : refus", async () => {
    dbState.queue.push([], [local({ ldapDn: "uid=autre,dc=x" })]);
    await expect(syncLdapUser(ldapUser)).rejects.toThrow();
  });
  it("compte trouvé par ldapDn, même avec passwordHash : accepté", async () => {
    dbState.queue.push([local({ passwordHash: "$2a$x", ldapDn: ldapUser.dn })]);
    await expect(syncLdapUser(ldapUser)).resolves.toMatchObject({ id: "u1" });
  });
  it("compte sans mot de passe ni DN trouvé par e-mail : rattaché", async () => {
    dbState.queue.push([], [local({})]);
    await expect(syncLdapUser(ldapUser)).resolves.toMatchObject({ id: "u1" });
    expect(dbState.updates).toBe(1);
  });
});
