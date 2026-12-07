import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ active: true, tokenInvalidatedAt: null as Date | null, active_calls: [] as unknown[][], selects: 0 }));

vi.mock("@/lib/auth/session-store", () => ({
  isAuthSessionActive: vi.fn(async (...a: unknown[]) => {
    state.active_calls.push(a);
    return state.active;
  }),
}));
vi.mock("@/lib/auth/account-state", () => ({
  loadAccountState: vi.fn(async () => ({})),
  checkAccountUsable: vi.fn(() => null),
}));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => {
      state.selects++;
      return Promise.resolve([{ tokenInvalidatedAt: state.tokenInvalidatedAt }]);
    }),
  };
  return { db: self };
});
vi.mock("@/lib/logger", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { createPassCache, revalidateIdentity } from "./ws-revalidate";

beforeEach(() => {
  state.active = true;
  state.tokenInvalidatedAt = null;
  state.active_calls = [];
  state.selects = 0;
});

describe("ws-revalidate (I1, I2)", () => {
  it("lit la session sans cache (noCache)", async () => {
    await revalidateIdentity({ userId: "u", sid: "s", connectedAt: 1 });
    expect(state.active_calls[0]).toEqual(["s", true, true]);
  });
  it("renvoie session_revoked quand la session est révoquée", async () => {
    state.active = false;
    expect(await revalidateIdentity({ userId: "u", sid: "s", connectedAt: 1 })).toBe("session_revoked");
  });
  it("la mémoïsation est par (userId, sid) : plusieurs connectedAt, une seule lecture", async () => {
    const identity = createPassCache();
    await Promise.all([1, 2, 3, 4].map((t) => identity({ userId: "u", sid: "s", connectedAt: t })));
    expect(state.active_calls).toHaveLength(1);
    expect(state.selects).toBe(1);
  });
  it("connectedAt reste jugé par connexion contre tokenInvalidatedAt", async () => {
    state.tokenInvalidatedAt = new Date(1000);
    const identity = createPassCache();
    expect(await identity({ userId: "u", sid: "s", connectedAt: 500 })).toBe("credentials_changed");
    expect(await identity({ userId: "u", sid: "s", connectedAt: 2000 })).toBeNull();
    expect(state.active_calls).toHaveLength(1);
  });
  it("deux sessions distinctes ne partagent pas le verdict", async () => {
    const identity = createPassCache();
    await identity({ userId: "u", sid: "s1", connectedAt: 1 });
    await identity({ userId: "u", sid: "s2", connectedAt: 1 });
    expect(state.active_calls).toHaveLength(2);
  });
});
