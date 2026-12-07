/** ASVS V7.4.5 : un compte suspendu ne se connecte pas et ne garde pas de session. */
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
vi.mock("bcryptjs", () => ({ default: { compare: vi.fn(async () => true), hash: vi.fn(async () => "h") } }));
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

import { authorizeCredentials, jwtCallback } from "@/lib/auth";

beforeEach(() => {
  dbState.queue = [];
  store.createAuthSession.mockClear();
  process.env.AUTH_SESSION_CACHE_TTL_MS = "0";
});

const row = (email: string) => ({
  id: "u1", email, name: "U", passwordHash: "$2a$12$h", avatarUrl: null, emailVerifiedAt: new Date(),
});

describe("compte suspendu", () => {
  it("bon mot de passe mais compte suspendu : connexion refusée", async () => {
    const email = `susp-${Date.now()}@example.test`;
    dbState.queue.push([row(email)], [{ suspendedAt: new Date() }]);
    expect(await authorizeCredentials({ email, password: "ok" })).toBeNull();
  });
  it("compte actif : connexion acceptée", async () => {
    const email = `act-${Date.now()}@example.test`;
    dbState.queue.push([row(email)], [{ suspendedAt: null }]);
    expect(await authorizeCredentials({ email, password: "ok" })).toMatchObject({ id: "u1" });
  });
  it("émission du jeton : aucune session créée pour un compte suspendu", async () => {
    dbState.queue.push([{ id: "u1", globalRole: "editor", suspendedAt: new Date() }]);
    expect(await jwtCallback({ token: {}, user: { id: "u1" } })).toBeNull();
    expect(store.createAuthSession).not.toHaveBeenCalled();
  });
  it("session existante : refusée au rafraîchissement dès la suspension", async () => {
    dbState.queue.push([{
      globalRole: "editor", capabilities: [], avatarUrl: null, mustResetPassword: false,
      tokenInvalidatedAt: null, suspendedAt: new Date(),
    }]);
    const res = await jwtCallback({ token: { id: "u1", sid: "s", authTime: Date.now(), iat: 1 } });
    expect(res).toBeNull();
  });
});
