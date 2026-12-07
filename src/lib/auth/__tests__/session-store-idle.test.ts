import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  row: undefined as undefined | { revokedAt: Date | null; lastSeenAt: Date },
  list: [] as { id: string; lastSeenAt: Date }[],
  updated: [] as unknown[],
  returning: [] as { id: string }[],
}));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: () => self,
    from: () => self,
    where: () => self,
    orderBy: async () => h.list,
    limit: async () => (h.row ? [h.row] : []),
    update: () => self,
    set: (v: unknown) => (h.updated.push(v), self),
    returning: async () => h.returning,
  };
  return { db: self };
});
vi.mock("@/lib/db/schema", () => ({ authSessions: {} }));
vi.mock("@/lib/logger", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("drizzle-orm", () => ({ and: () => 0, desc: () => 0, eq: () => 0, isNull: () => 0, ne: () => 0 }));

import { isAuthSessionActive, idleTimeoutMs, listUserAuthSessions, revokeOwnAuthSession, truncateIp } from "../session-store";

beforeEach(() => {
  process.env.AUTH_SESSION_STORE_CACHE_TTL_MS = "0";
  delete process.env.AUTH_SESSION_IDLE_TIMEOUT_MS;
  h.row = undefined;
  h.list = [];
  h.updated = [];
  h.returning = [];
});
afterEach(() => vi.useRealTimers());

const ago = (ms: number) => new Date(Date.now() - ms);

describe("requêtes de fond (I1)", () => {
  it("requête normale : last_seen_at rafraîchi", async () => {
    h.row = { revokedAt: null, lastSeenAt: ago(10 * 60_000) };
    expect(await isAuthSessionActive("s", false)).toBe(true);
    expect(h.updated).toHaveLength(1);
  });
  it("requête de fond : session servie, last_seen_at intact", async () => {
    h.row = { revokedAt: null, lastSeenAt: ago(10 * 60_000) };
    expect(await isAuthSessionActive("s", true)).toBe(true);
    expect(h.updated).toHaveLength(0);
  });
  it("requête de fond au-delà du délai : refusée", async () => {
    h.row = { revokedAt: null, lastSeenAt: ago(9 * 3600_000) };
    expect(await isAuthSessionActive("s", true)).toBe(false);
  });
});

describe("délai d'inactivité", () => {
  it("défaut 8 h", () => expect(idleTimeoutMs()).toBe(8 * 3600_000));
  it("variable invalide : défaut", () => {
    process.env.AUTH_SESSION_IDLE_TIMEOUT_MS = "abc";
    expect(idleTimeoutMs()).toBe(8 * 3600_000);
  });
  it("session récente : active", async () => {
    h.row = { revokedAt: null, lastSeenAt: ago(60_000) };
    expect(await isAuthSessionActive("s")).toBe(true);
  });
  it("session inactive au-delà du délai : refusée", async () => {
    h.row = { revokedAt: null, lastSeenAt: ago(9 * 3600_000) };
    expect(await isAuthSessionActive("s")).toBe(false);
  });
  it("délai configurable", async () => {
    process.env.AUTH_SESSION_IDLE_TIMEOUT_MS = "60000";
    h.row = { revokedAt: null, lastSeenAt: ago(120_000) };
    expect(await isAuthSessionActive("s")).toBe(false);
  });
  it("0 désactive le délai", async () => {
    process.env.AUTH_SESSION_IDLE_TIMEOUT_MS = "0";
    h.row = { revokedAt: null, lastSeenAt: ago(100 * 3600_000) };
    expect(await isAuthSessionActive("s")).toBe(true);
  });
  it("session révoquée : refusée", async () => {
    h.row = { revokedAt: new Date(), lastSeenAt: ago(1000) };
    expect(await isAuthSessionActive("s")).toBe(false);
  });
});

describe("liste et révocation des sessions", () => {
  it("la liste exclut les sessions inactives", async () => {
    h.list = [
      { id: "a", lastSeenAt: ago(1000) },
      { id: "b", lastSeenAt: ago(20 * 3600_000) },
    ];
    expect((await listUserAuthSessions("u")).map((s) => s.id)).toEqual(["a"]);
  });
  it("révoquer une session d'un autre compte : faux (aucune ligne touchée)", async () => {
    h.returning = [];
    expect(await revokeOwnAuthSession("u", "autre")).toBe(false);
  });
  it("révoquer sa propre session : vrai", async () => {
    h.returning = [{ id: "mine" }];
    expect(await revokeOwnAuthSession("u", "mine")).toBe(true);
    expect(h.updated).toHaveLength(1);
  });
});

describe("truncateIp", () => {
  it("IPv4 en /24", () => expect(truncateIp("203.0.113.45")).toBe("203.0.113.x"));
  it("IPv6 en /48", () => expect(truncateIp("2001:db8:abcd:1::1")).toBe("2001:db8:abcd::"));
  it("absente", () => expect(truncateIp(null)).toBeNull());
});
