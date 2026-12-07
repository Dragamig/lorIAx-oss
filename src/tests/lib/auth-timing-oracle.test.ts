/** ASVS V6.3.8 / L2-5 : une vérification de mot de passe a lieu quel que soit l'état du compte (pas d'oracle temporel). */
import { describe, it, expect, vi, beforeEach } from "vitest";

const dbState = vi.hoisted(() => ({ queue: [] as unknown[][] }));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    innerJoin: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve(dbState.queue.shift() ?? [])),
  };
  return { db: self };
});
const bc = vi.hoisted(() => ({ compare: vi.fn(async () => false), hash: vi.fn(async () => "h") }));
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
const store = vi.hoisted(() => ({
  createAuthSession: vi.fn(async () => "sid-new"),
  isAuthSessionActive: vi.fn(async () => true),
  revokeAuthSession: vi.fn(),
}));
vi.mock("@/lib/auth/session-store", () => store);
vi.mock("@/lib/audit/log", () => ({ auditLog: vi.fn() }));

import { authorizeCredentials } from "@/lib/auth";

beforeEach(() => {
  dbState.queue = [];
  bc.compare.mockClear();
  process.env.AUTH_SESSION_CACHE_TTL_MS = "0";
});

const row = (over: Record<string, unknown> = {}) => ({
  id: "u1", email: "a@example.test", name: "U", passwordHash: "$2a$12$h", avatarUrl: null,
  emailVerifiedAt: new Date(), ...over,
});

describe("oracle temporel d'existence de compte (L2-5)", () => {
  it("compte inexistant : une vérification bcrypt exactement", async () => {
    dbState.queue.push([]);
    expect(await authorizeCredentials({ email: "x@example.test", password: "pw" })).toBeNull();
    expect(bc.compare).toHaveBeenCalledTimes(1);
  });
  it("compte sans mot de passe local : une vérification bcrypt exactement", async () => {
    dbState.queue.push([row({ passwordHash: null })]);
    expect(await authorizeCredentials({ email: "a@example.test", password: "pw" })).toBeNull();
    expect(bc.compare).toHaveBeenCalledTimes(1);
  });
  it("compte suspendu : une vérification bcrypt exactement", async () => {
    dbState.queue.push([row()], [{ suspendedAt: new Date() }]);
    expect(await authorizeCredentials({ email: "a@example.test", password: "pw" })).toBeNull();
    expect(bc.compare).toHaveBeenCalledTimes(1);
  });
  it("compte non vérifié, mauvais mot de passe : une vérification, état non révélé", async () => {
    dbState.queue.push([row({ emailVerifiedAt: null })]);
    expect(await authorizeCredentials({ email: "a@example.test", password: "pw" })).toBeNull();
    expect(bc.compare).toHaveBeenCalledTimes(1);
  });
});
