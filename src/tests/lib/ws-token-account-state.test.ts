/** ASVS V6.3.4 : le jeton WebSocket applique les contrôles d'état de compte. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({ account: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", email: "a@b.c", name: "A", globalRole: "editor", sid: "s1" })),
}));
vi.mock("@/lib/auth/account-state", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/account-state")>()),
  loadAccountState: vi.fn(async () => state.account),
}));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => "org1") }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { GET } from "@/app/api/auth/ws-token/route";

beforeEach(() => {
  process.env.NEXTAUTH_SECRET = "x".repeat(32);
});

describe("ws-token", () => {
  it("compte sain : jeton émis", async () => {
    state.account = { emailVerifiedAt: new Date(), mustResetPassword: false, suspendedAt: null };
    expect((await GET(new Request("http://x/api/auth/ws-token"))).status).toBe(200);
  });
  it.each([
    [{ mustResetPassword: true }],
    [{ emailVerifiedAt: null }],
    [{ suspendedAt: new Date() }],
  ])("compte inutilisable %j : 403", async (acc) => {
    state.account = acc;
    expect((await GET(new Request("http://x/api/auth/ws-token"))).status).toBe(403);
  });
});
