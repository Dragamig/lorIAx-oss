/**
 * V16.3.1 / V16.3.2 : les événements d'authentification sont journalisés
 * (type, résultat, identité hachée, adresse), sans jamais écrire de secret.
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
  hasVerifiedFactor: vi.fn(async () => false),
  verifySecondFactor: vi.fn(async (): Promise<{ ok: boolean; method?: string }> => ({ ok: false })),
}));
vi.mock("@/lib/auth/mfa/service", () => mfa);
vi.mock("@/lib/auth/session-store", () => ({
  createAuthSession: vi.fn(async () => "sid"),
  isAuthSessionActive: vi.fn(async () => true),
  revokeAuthSession: vi.fn(),
}));
const audit = vi.hoisted(() => ({ auditLog: vi.fn() }));
vi.mock("@/lib/audit/log", () => audit);

import { authorizeCredentials } from "@/lib/auth";

let seq = 0;
const freshEmail = () => `audit-${Date.now()}-${seq++}@example.test`;
const userRow = (email: string) => [
  { id: "user-1", email, name: "U", passwordHash: "$2a$12$h", avatarUrl: null, emailVerifiedAt: new Date() },
];
const ipReq = (ip: string) =>
  new Request("http://localhost/x", { headers: { "x-forwarded-for": ip, "user-agent": "vitest-agent" } });
const actions = () => audit.auditLog.mock.calls.map((c) => c[0]);

beforeEach(() => {
  dbState.queue = [];
  audit.auditLog.mockClear();
  bcryptCompare.mockResolvedValue(true as never);
  mfa.hasVerifiedFactor.mockReset();
  mfa.hasVerifiedFactor.mockResolvedValue(false);
  mfa.verifySecondFactor.mockReset();
  process.env.AUTH_SESSION_CACHE_TTL_MS = "0";
});

describe("journalisation de la connexion", () => {
  it("mot de passe faux : login_failed, sans l'adresse en clair ni le mot de passe", async () => {
    bcryptCompare.mockResolvedValue(false as never);
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    const res = await authorizeCredentials({ email, password: "secret-pw" }, ipReq("198.51.100.20"));
    expect(res).toBeNull();
    const call = audit.auditLog.mock.calls.find((c) => c[0] === "login_failed");
    expect(call).toBeDefined();
    const [, userId, details, ip] = call!;
    expect(userId).toBeNull();
    expect(details).toMatchObject({ result: "failure", userAgent: "vitest-agent" });
    expect(ip).toBe("198.51.100.20");
    const dump = JSON.stringify(call);
    expect(dump).not.toContain("secret-pw");
    expect(dump).not.toContain(email);
  });

  it("utilisateur inconnu : même événement login_failed", async () => {
    dbState.queue.push([]);
    await authorizeCredentials({ email: freshEmail(), password: "x" }, ipReq("198.51.100.21"));
    expect(actions()).toContain("login_failed");
  });

  it("succès : login_success avec l'id utilisateur", async () => {
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    await authorizeCredentials({ email, password: "ok" }, ipReq("198.51.100.22"));
    const call = audit.auditLog.mock.calls.find((c) => c[0] === "login_success");
    expect(call?.[1]).toBe("user-1");
    expect(call?.[2]).toMatchObject({ result: "success" });
  });

  it("quota dépassé : login_rate_limited", async () => {
    const email = freshEmail();
    bcryptCompare.mockResolvedValue(false as never);
    for (let i = 0; i < 12; i++) {
      dbState.queue.push(userRow(email));
      await authorizeCredentials({ email, password: "x" }, ipReq("198.51.100.23"));
    }
    expect(actions()).toContain("login_rate_limited");
  });

  it("second facteur : mfa_failed puis mfa_success", async () => {
    mfa.hasVerifiedFactor.mockResolvedValue(true);
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    mfa.verifySecondFactor.mockResolvedValue({ ok: false });
    await expect(
      authorizeCredentials({ email, password: "ok", totp: "000000" }, ipReq("198.51.100.24")),
    ).rejects.toMatchObject({ code: "mfa_invalid" });
    expect(actions()).toContain("mfa_failed");

    dbState.queue.push(userRow(email));
    mfa.verifySecondFactor.mockResolvedValue({ ok: true, method: "totp" });
    await authorizeCredentials({ email, password: "ok", totp: "123456" }, ipReq("198.51.100.24"));
    expect(actions()).toContain("mfa_success");
  });

  it("une écriture d'audit qui lève ne fait pas échouer la connexion", async () => {
    audit.auditLog.mockImplementationOnce(() => {
      throw new Error("db down");
    });
    const email = freshEmail();
    dbState.queue.push(userRow(email));
    await expect(
      authorizeCredentials({ email, password: "ok" }, ipReq("198.51.100.25")),
    ).resolves.toMatchObject({ id: "user-1" });
  });
});
