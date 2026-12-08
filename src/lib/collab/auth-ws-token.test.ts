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
  documentPermissions: {},
  documents: {},
  spaces: {},
}));
vi.mock("@/lib/auth/rbac", () => ({ canViewByClassification: vi.fn() }));
vi.mock("@/lib/auth/classification", () => ({}));
vi.mock("@/lib/auth/session-store", () => ({ isAuthSessionActive: vi.fn(async () => state.sessionActive) }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { verifyWsToken } from "./auth-ws";
import { wsTokenKey } from "./ws-token-keys";

const SECRET = "test-secret-test-secret-test-secret";
async function token(claims: Record<string, unknown>, aud: "collab" | "chat" = "collab") {
  return new SignJWT({ id: "u1", orgId: "o1", ...claims })
    .setProtectedHeader({ alg: "HS256", typ: "ws+jwt" })
    .setAudience(aud)
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(wsTokenKey(SECRET, aud));
}

describe("verifyWsToken : lien à la session (R17)", () => {
  beforeEach(() => {
    process.env.NEXTAUTH_SECRET = SECRET;
    state.sessionActive = true;
    state.user = { id: "u1", email: "a@b.c", name: "A", globalRole: "editor", avatarUrl: null, tokenInvalidatedAt: null, emailVerifiedAt: new Date(), mustResetPassword: false, suspendedAt: null };
  });

  it("accepte un jeton avec sid de session active et le restitue", async () => {
    const u = await verifyWsToken(await token({ sid: "s1" }), "collab");
    expect(u?.sid).toBe("s1");
  });
  it("refuse un jeton sans sid", async () => {
    expect(await verifyWsToken(await token({}), "collab")).toBeNull();
  });
  it("refuse un jeton dont la session est révoquée", async () => {
    state.sessionActive = false;
    expect(await verifyWsToken(await token({ sid: "s1" }), "collab")).toBeNull();
  });
  it("refuse un compte suspendu ou non vérifié", async () => {
    state.user!.suspendedAt = new Date();
    expect(await verifyWsToken(await token({ sid: "s1" }), "collab")).toBeNull();
    state.user!.suspendedAt = null;
    state.user!.emailVerifiedAt = null;
    expect(await verifyWsToken(await token({ sid: "s1" }), "collab")).toBeNull();
  });
});

describe("verifyWsToken : algorithme, audience, typ (item 38)", () => {
  beforeEach(() => {
    process.env.NEXTAUTH_SECRET = SECRET;
    state.sessionActive = true;
    state.user = { id: "u1", email: "a@b.c", name: "A", globalRole: "editor", avatarUrl: null, tokenInvalidatedAt: null, emailVerifiedAt: new Date(), mustResetPassword: false, suspendedAt: null };
  });
  it("aller-retour par usage", async () => {
    expect((await verifyWsToken(await token({ sid: "s1" }, "chat"), "chat"))?.sid).toBe("s1");
  });
  it("refuse la mauvaise audience (jeton collab sur le canal chat)", async () => {
    expect(await verifyWsToken(await token({ sid: "s1" }, "collab"), "chat")).toBeNull();
  });
  it("refuse HS384", async () => {
    const t = await new SignJWT({ id: "u1", orgId: "o1", sid: "s1" })
      .setProtectedHeader({ alg: "HS384", typ: "ws+jwt" })
      .setAudience("collab")
      .setIssuedAt()
      .setExpirationTime("60s")
      .sign(wsTokenKey(SECRET, "collab"));
    expect(await verifyWsToken(t, "collab")).toBeNull();
  });
  it("refuse un jeton sans typ ni aud émis après le démarrage", async () => {
    const t = await new SignJWT({ id: "u1", orgId: "o1", sid: "s1" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(Math.floor(Date.now() / 1000) + 60)
      .setExpirationTime("2m")
      .sign(new TextEncoder().encode(SECRET));
    expect(await verifyWsToken(t, "collab")).toBeNull();
  });
  it("accepte transitoirement un jeton ancien sans typ ni aud (émis avant le démarrage)", async () => {
    const t = await new SignJWT({ id: "u1", orgId: "o1", sid: "s1" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(SECRET));
    expect((await verifyWsToken(t, "collab"))?.sid).toBe("s1");
  });
  it("refuse un jeton signé avec la clé de l'autre usage", async () => {
    const t = await new SignJWT({ id: "u1", orgId: "o1", sid: "s1" })
      .setProtectedHeader({ alg: "HS256", typ: "ws+jwt" })
      .setAudience("collab")
      .setIssuedAt()
      .setExpirationTime("60s")
      .sign(wsTokenKey(SECRET, "chat"));
    expect(await verifyWsToken(t, "collab")).toBeNull();
  });
});
