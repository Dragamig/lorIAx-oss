/** ASVS V7.4 : délai de révocation borné du cache de session par instance. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const dbState = vi.hoisted(() => ({ row: { revokedAt: null as Date | null, lastSeenAt: new Date() }, selects: 0 }));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => {
      dbState.selects++;
      return Promise.resolve([{ ...dbState.row }]);
    }),
    update: vi.fn(() => self),
    set: vi.fn(() => self),
  };
  return { db: self };
});
vi.mock("@/lib/logger", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { isAuthSessionActive, revokeAuthSession } from "@/lib/auth/session-store";

beforeEach(() => {
  vi.useFakeTimers();
  delete process.env.AUTH_SESSION_STORE_CACHE_TTL_MS;
  dbState.row = { revokedAt: null, lastSeenAt: new Date() };
  dbState.selects = 0;
});
afterEach(() => vi.useRealTimers());

describe("session-store cache", () => {
  it("révocation locale vue immédiatement", async () => {
    expect(await isAuthSessionActive("a")).toBe(true);
    await revokeAuthSession("a");
    dbState.row.revokedAt = new Date();
    expect(await isAuthSessionActive("a")).toBe(false);
  });

  it("révocation distante vue au plus tard après 5 s", async () => {
    expect(await isAuthSessionActive("b")).toBe(true);
    dbState.row.revokedAt = new Date(); // révoquée par une autre réplique
    vi.advanceTimersByTime(4_900);
    expect(await isAuthSessionActive("b")).toBe(true);
    vi.advanceTimersByTime(200);
    expect(await isAuthSessionActive("b")).toBe(false);
  });

  it("noCache (canal WebSocket) voit une révocation distante sans attendre le TTL et n'alimente pas le cache", async () => {
    expect(await isAuthSessionActive("c")).toBe(true); // alimente le cache
    dbState.row.revokedAt = new Date();
    expect(await isAuthSessionActive("c", true, true)).toBe(false);
    dbState.row.revokedAt = null;
    const before = dbState.selects;
    expect(await isAuthSessionActive("d", true, true)).toBe(true);
    expect(await isAuthSessionActive("d", true, true)).toBe(true);
    expect(dbState.selects - before).toBe(2);
  });
});
