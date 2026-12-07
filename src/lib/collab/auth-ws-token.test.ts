import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";

const state = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  sessionActive: true,
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => (state.user ? [state.user] : []) }) }) }),
  },
}));
vi.mock("@/lib/db/schema", () => ({
  users: { id: "id", email: "e", name: "n", globalRole: "g", avatarUrl: "a", tokenInvalidatedAt: "t", emailVerifiedAt: "v", mustResetPassword: "m", suspendedAt: "s" },
  spacePermissions: {},
  documents: {},
  spaces: {},
}));
vi.mock("@/lib/auth/rbac", () => ({ canViewByClassification: vi.fn() }));
vi.mock("@/lib/auth/classification", () => ({}));
vi.mock("@/lib/auth/session-store", () => ({ isAuthSessionActive: vi.fn(async () => state.sessionActive) }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { verifyWsToken } from "./auth-ws";

const SECRET = "test-secret-test-secret-test-secret";
async function token(claims: Record<string, unknown>) {
  return new SignJWT({ id: "u1", orgId: "o1", ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(new TextEncoder().encode(SECRET));
}

describe("verifyWsToken : lien à la session (R17)", () => {
  beforeEach(() => {
    process.env.NEXTAUTH_SECRET = SECRET;
    state.sessionActive = true;
    state.user = { id: "u1", email: "a@b.c", name: "A", globalRole: "editor", avatarUrl: null, tokenInvalidatedAt: null, emailVerifiedAt: new Date(), mustResetPassword: false, suspendedAt: null };
  });

  it("accepte un jeton avec sid de session active et le restitue", async () => {
    const u = await verifyWsToken(await token({ sid: "s1" }));
    expect(u?.sid).toBe("s1");
  });
  it("refuse un jeton sans sid", async () => {
    expect(await verifyWsToken(await token({}))).toBeNull();
  });
  it("refuse un jeton dont la session est révoquée", async () => {
    state.sessionActive = false;
    expect(await verifyWsToken(await token({ sid: "s1" }))).toBeNull();
  });
  it("refuse un compte suspendu ou non vérifié", async () => {
    state.user!.suspendedAt = new Date();
    expect(await verifyWsToken(await token({ sid: "s1" }))).toBeNull();
    state.user!.suspendedAt = null;
    state.user!.emailVerifiedAt = null;
    expect(await verifyWsToken(await token({ sid: "s1" }))).toBeNull();
  });
});
