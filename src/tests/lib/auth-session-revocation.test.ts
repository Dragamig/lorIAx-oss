/**
 * ASVS V7.4.1 / V7.2.4 / V7.3.2 : un identifiant de session (sid) est
 * enregistré côté serveur à la connexion ; le rappel `jwt` refuse une session
 * révoquée ou dont la durée absolue depuis la connexion est dépassée.
 */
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

const store = vi.hoisted(() => ({
  createAuthSession: vi.fn(async () => "sid-new"),
  isAuthSessionActive: vi.fn(async () => true),
  revokeAuthSession: vi.fn(async () => undefined),
}));
vi.mock("@/lib/auth/session-store", () => store);

vi.mock("bcryptjs", () => ({ default: { compare: vi.fn(), hash: vi.fn() } }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/modules/registry.generated", () => ({ INCLUDED_MODULE_IDS: [] as string[] }));
vi.mock("next-auth", () => ({
  default: vi.fn(() => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: vi.fn() })),
}));
vi.mock("next-auth/providers/credentials", () => ({
  default: vi.fn((config: unknown) => config),
}));

import { LEGACY_TOKEN_GRACE_MS, jwtCallback, AUTH_SESSION_ABSOLUTE_MAX_MS } from "@/lib/auth";

const dbUserState = [
  {
    globalRole: "member",
    capabilities: [],
    avatarUrl: null,
    mustResetPassword: false,
    tokenInvalidatedAt: null,
  },
];

beforeEach(() => {
  dbState.queue = [];
  process.env.AUTH_SESSION_CACHE_TTL_MS = "0";
  store.createAuthSession.mockClear();
  store.isAuthSessionActive.mockReset();
  store.isAuthSessionActive.mockResolvedValue(true);
});

describe("session révocable côté serveur", () => {
  it("enregistre une session à la connexion et pose sid + authTime dans le jeton", async () => {
    dbState.queue.push([{ id: "user-1", globalRole: "member", capabilities: [] }], []);
    const result = await jwtCallback({ token: {}, user: { id: "user-1" } });
    expect(store.createAuthSession).toHaveBeenCalledWith("user-1", undefined);
    expect(result).toMatchObject({ id: "user-1", sid: "sid-new" });
    expect(typeof result?.authTime).toBe("number");
  });

  it("refuse une session révoquée", async () => {
    dbState.queue.push(dbUserState);
    store.isAuthSessionActive.mockResolvedValue(false);
    const result = await jwtCallback({
      token: { id: "user-1", sid: "sid-1", authTime: Date.now(), iat: 1 },
    });
    expect(store.isAuthSessionActive).toHaveBeenCalledWith("sid-1");
    expect(result).toBeNull();
  });

  it("refuse une session dont la durée absolue est dépassée", async () => {
    dbState.queue.push(dbUserState);
    const result = await jwtCallback({
      token: {
        id: "user-1",
        sid: "sid-1",
        authTime: Date.now() - AUTH_SESSION_ABSOLUTE_MAX_MS - 1000,
        iat: 1,
      },
    });
    expect(result).toBeNull();
  });

  it("accepte une session active dans sa durée absolue", async () => {
    dbState.queue.push(dbUserState);
    const result = await jwtCallback({
      token: { id: "user-1", sid: "sid-1", authTime: Date.now() - 1000, iat: 1 },
    });
    expect(result).toMatchObject({ id: "user-1", sid: "sid-1" });
  });

  it("jeton sans sid : accepté au premier passage, refusé au-delà de 24 h", async () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.parse("2027-03-01T10:00:00Z");
      vi.setSystemTime(t0);
      dbState.queue.push(dbUserState);
      const first = await jwtCallback({ token: { id: "user-1", iat: 1 } });
      expect(first).toMatchObject({ id: "user-1", legacySeenAt: t0 });
      vi.setSystemTime(t0 + LEGACY_TOKEN_GRACE_MS - 1000);
      dbState.queue.push(dbUserState);
      expect(await jwtCallback({ token: { ...first } })).toMatchObject({ legacySeenAt: t0 });
      vi.setSystemTime(t0 + 25 * 60 * 60 * 1000);
      dbState.queue.push(dbUserState);
      expect(await jwtCallback({ token: { ...first } })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("jeton avec sid : non concerné par la règle legacySeenAt", async () => {
    dbState.queue.push(dbUserState);
    const result = await jwtCallback({
      token: { id: "user-1", sid: "sid-1", authTime: Date.now() - 1000, iat: 1 },
    });
    expect(result).not.toHaveProperty("legacySeenAt");
  });
});
