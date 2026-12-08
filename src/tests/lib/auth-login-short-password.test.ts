/** Item 37 : la connexion d'un compte existant n'applique pas le minimum de 12 caractères (nouveaux mots de passe seulement). */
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

describe("connexion avec un mot de passe existant de 8 caractères (item 37)", () => {
  it("se connecte toujours : le minimum de 12 ne vaut que pour les nouveaux mots de passe", async () => {
    dbState.queue.push([
      { id: "u8", email: "court@example.test", name: "U", passwordHash: "$2a$12$hache", avatarUrl: null, emailVerifiedAt: new Date() },
    ]);
    const user = await authorizeCredentials({ email: "court@example.test", password: "12345678" });
    expect(user).not.toBeNull();
    expect(bc.compare).toHaveBeenCalledWith("12345678", "$2a$12$hache");
  });
});
