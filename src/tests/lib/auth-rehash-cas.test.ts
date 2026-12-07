/** Relecture I4 : le ré-hachage à la connexion est un compare-and-swap sur l'ancien haché. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const dbState = vi.hoisted(() => ({
  queue: [] as unknown[][],
  wheres: [] as unknown[],
}));
vi.mock("drizzle-orm", async (orig) => ({
  ...(await orig<typeof import("drizzle-orm")>()),
  eq: (column: unknown, value: unknown) => ({ op: "eq", column, value }),
  and: (...conds: unknown[]) => ({ op: "and", conds }),
}));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    innerJoin: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve(dbState.queue.shift() ?? [])),
    update: vi.fn(() => self),
    set: vi.fn(() => self),
  };
  const updateWhere = vi.fn((cond: unknown) => {
    dbState.wheres.push(cond);
    return Promise.resolve([]);
  });
  self.update = vi.fn(() => ({ set: vi.fn(() => ({ where: updateWhere })) }));
  return { db: self };
});
const bc = vi.hoisted(() => ({ compare: vi.fn(async () => true), hash: vi.fn(async () => "nouveau") }));
vi.mock("bcryptjs", () => ({ default: bc }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/modules/registry.generated", () => ({ INCLUDED_MODULE_IDS: [] as string[] }));
vi.mock("next-auth", () => ({
  default: vi.fn(() => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: vi.fn() })),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: vi.fn((c: unknown) => c) }));
vi.mock("@/lib/auth/mfa/service", () => ({
  hasVerifiedFactor: vi.fn(async () => false),
  verifySecondFactor: vi.fn(),
}));
vi.mock("@/lib/auth/session-store", () => ({
  createAuthSession: vi.fn(async () => "sid-new"),
  isAuthSessionActive: vi.fn(async () => true),
  revokeAuthSession: vi.fn(),
}));
vi.mock("@/lib/audit/log", () => ({ auditLog: vi.fn() }));

import { authorizeCredentials } from "@/lib/auth";

beforeEach(() => {
  dbState.queue = [];
  dbState.wheres = [];
  process.env.AUTH_SESSION_CACHE_TTL_MS = "0";
});

describe("ré-hachage à la connexion (I4)", () => {
  it("la clause WHERE de l'UPDATE porte sur l'id ET sur l'ancien haché", async () => {
    const OLD = "$2a$12$ancienhache";
    dbState.queue.push([
      { id: "u1", email: "a@example.test", name: "U", passwordHash: OLD, avatarUrl: null, emailVerifiedAt: new Date() },
    ]);
    await authorizeCredentials({ email: "a@example.test", password: "pw" });
    expect(dbState.wheres).toHaveLength(1);
    const cond = dbState.wheres[0] as { op: string; conds: { op: string; value: unknown }[] };
    expect(cond.op).toBe("and");
    const values = cond.conds.map((c) => c.value);
    expect(values).toContain("u1");
    expect(values).toContain(OLD);
  });
});
