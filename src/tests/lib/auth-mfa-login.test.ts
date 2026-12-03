/**
 * V6.3.3 : étape MFA de la connexion.
 *
 * Choix : pas de session « pending ». Tant que le second facteur n'est pas
 * fourni, `authorize` lève `mfa_required` : aucun jeton n'est émis, aucune ligne
 * auth_sessions n'est créée, donc aucune route protégée n'est atteignable.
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

const bcryptCompare = vi.hoisted(() => vi.fn(async () => true));
vi.mock("bcryptjs", () => ({ default: { compare: bcryptCompare, hash: vi.fn(async () => "hash") } }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/modules/registry.generated", () => ({ INCLUDED_MODULE_IDS: [] as string[] }));
vi.mock("next-auth", () => ({
  default: vi.fn(() => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: vi.fn() })),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: vi.fn((c: unknown) => c) }));

const mfa = vi.hoisted(() => ({
  hasVerifiedFactor: vi.fn(async () => true),
  verifySecondFactor: vi.fn(async (): Promise<{ ok: boolean; method?: string }> => ({ ok: false })),
}));
vi.mock("@/lib/auth/mfa/service", () => mfa);

const store = vi.hoisted(() => ({
  createAuthSession: vi.fn(async () => "sid-new"),
  isAuthSessionActive: vi.fn(async () => true),
  revokeAuthSession: vi.fn(),
}));
vi.mock("@/lib/auth/session-store", () => store);

import { authorizeCredentials, jwtCallback } from "@/lib/auth";

let seq = 0;
const freshEmail = () => `mfa-${Date.now()}-${seq++}@example.test`;
const userRow = (email: string) => [
  { id: "user-1", email, name: "U", passwordHash: "$2a$12$h", avatarUrl: null, emailVerifiedAt: new Date() },
];
const ipReq = (ip: string) =>
  new Request("http://localhost/x", { headers: { "x-forwarded-for": ip } });

beforeEach(() => {
  dbState.queue = [];
  bcryptCompare.mockResolvedValue(true as never);
  mfa.hasVerifiedFactor.mockReset();
  mfa.hasVerifiedFactor.mockResolvedValue(true);
  mfa.verifySecondFactor.mockReset();
  mfa.verifySecondFactor.mockResolvedValue({ ok: false });
  store.createAuthSession.mockClear();
  process.env.AUTH_SESSION_CACHE_TTL_MS = "0";
});

describe("connexion avec second facteur", () => {
  it("sans facteur : connexion directe", async () => {
    mfa.hasVerifiedFactor.mockResolvedValue(false);
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    const u = await authorizeCredentials({ email, password: "ok" }, ipReq("198.51.100.1"));
    expect(u).toMatchObject({ id: "user-1" });
  });

  it("avec facteur et sans code : mfa_required, aucun utilisateur renvoyé, aucune session", async () => {
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    await expect(
      authorizeCredentials({ email, password: "ok" }, ipReq("198.51.100.2")),
    ).rejects.toMatchObject({ code: "mfa_required" });
    expect(mfa.verifySecondFactor).not.toHaveBeenCalled();
    expect(store.createAuthSession).not.toHaveBeenCalled();
  });

  it("mot de passe faux : refus générique, le second facteur n'est jamais consulté", async () => {
    bcryptCompare.mockResolvedValue(false as never);
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    const u = await authorizeCredentials({ email, password: "non", totp: "123456" }, ipReq("198.51.100.3"));
    expect(u).toBeNull();
    expect(mfa.hasVerifiedFactor).not.toHaveBeenCalled();
    expect(mfa.verifySecondFactor).not.toHaveBeenCalled();
  });

  it("code TOTP faux : mfa_invalid", async () => {
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    await expect(
      authorizeCredentials({ email, password: "ok", totp: "000000" }, ipReq("198.51.100.4")),
    ).rejects.toMatchObject({ code: "mfa_invalid" });
  });

  it("code TOTP valide : connexion", async () => {
    mfa.verifySecondFactor.mockResolvedValue({ ok: true, method: "totp" });
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    const u = await authorizeCredentials({ email, password: "ok", totp: "123456" }, ipReq("198.51.100.5"));
    expect(u).toMatchObject({ id: "user-1" });
    expect(mfa.verifySecondFactor).toHaveBeenCalledWith("user-1", { totp: "123456" });
  });

  it("code de secours valide : connexion", async () => {
    mfa.verifySecondFactor.mockResolvedValue({ ok: true, method: "backup" });
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    const u = await authorizeCredentials({ email, password: "ok", backupCode: "abcd-efgh" }, ipReq("198.51.100.6"));
    expect(u).toMatchObject({ id: "user-1" });
    expect(mfa.verifySecondFactor).toHaveBeenCalledWith("user-1", { backupCode: "abcd-efgh" });
  });

  it("verrouille après 5 codes faux, même si le suivant est bon", async () => {
    const email = freshEmail();
    const ip = ipReq("198.51.100.7");
    for (let i = 0; i < 5; i++) {
      dbState.queue.push(userRow(email));
      await expect(
        authorizeCredentials({ email, password: "ok", totp: "000000" }, ip),
      ).rejects.toMatchObject({ code: "mfa_invalid" });
    }
    mfa.verifySecondFactor.mockClear();
    mfa.verifySecondFactor.mockResolvedValue({ ok: true, method: "totp" });
    dbState.queue.push(userRow(email));
    const res = await authorizeCredentials({ email, password: "ok", totp: "123456" }, ip).catch((e) => e);
    // Verrouillage : soit refus générique, soit mfa_locked ; jamais une connexion.
    expect(res && "id" in (res as object) && (res as { id?: string }).id === "user-1").toBe(false);
    expect(mfa.verifySecondFactor).not.toHaveBeenCalled();
  });
});

describe("obligation MFA des admins dans le jeton", () => {
  const dbRow = (globalRole: string) => [
    { id: "user-1", globalRole, capabilities: [], avatarUrl: null, mustResetPassword: false, tokenInvalidatedAt: null },
  ];

  it("admin sans facteur : mfaEnrollRequired à la connexion", async () => {
    mfa.hasVerifiedFactor.mockResolvedValue(false);
    dbState.queue.push(dbRow("admin"), []);
    const t = await jwtCallback({ token: {}, user: { id: "user-1" } });
    expect(t?.mfaEnrollRequired).toBe(true);
  });

  it("admin sans facteur : mfaEnrollRequired au rafraîchissement", async () => {
    mfa.hasVerifiedFactor.mockResolvedValue(false);
    dbState.queue.push(dbRow("super_admin"));
    const t = await jwtCallback({ token: { id: "user-1", sid: "s", authTime: Date.now(), iat: 1 } });
    expect(t?.mfaEnrollRequired).toBe(true);
  });

  it("admin avec facteur : pas d'obligation", async () => {
    mfa.hasVerifiedFactor.mockResolvedValue(true);
    dbState.queue.push(dbRow("admin"));
    const t = await jwtCallback({ token: { id: "user-1", sid: "s", authTime: Date.now(), iat: 1 } });
    expect(t?.mfaEnrollRequired).toBe(false);
  });

  it("membre sans facteur : pas d'obligation, pas de requête MFA", async () => {
    mfa.hasVerifiedFactor.mockResolvedValue(false);
    dbState.queue.push(dbRow("member"));
    const t = await jwtCallback({ token: { id: "user-1", sid: "s", authTime: Date.now(), iat: 1 } });
    expect(t?.mfaEnrollRequired).toBe(false);
    expect(mfa.hasVerifiedFactor).not.toHaveBeenCalled();
  });
});
