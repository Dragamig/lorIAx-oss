/**
 * V6.3.3 : routes des clés d'accès. Mot de passe requis pour l'enrôlement,
 * options de connexion seulement après un mot de passe correct.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const session = vi.hoisted(() => ({
  current: { user: { id: "u1", sid: "sid-cur", email: "a@b.fr", globalRole: "member" } } as { user: Record<string, unknown> } | null,
}));
const authMod = vi.hoisted(() => ({
  auth: vi.fn(async () => session.current),
  clearAuthUserStateCache: vi.fn(),
  passkeyLoginOptions: vi.fn(async (): Promise<unknown> => ({ challenge: "c" })),
}));
vi.mock("@/lib/auth", () => authMod);
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const reauth = vi.hoisted(() => ({ verifyReauth: vi.fn(async () => true) }));
vi.mock("@/lib/auth/mfa/reauth", () => reauth);

const passkey = vi.hoisted(() => ({
  beginPasskeyRegistration: vi.fn(async () => ({ challenge: "reg" })),
}));
vi.mock("@/lib/auth/mfa/passkey", () => passkey);
const svc = vi.hoisted(() => ({
  completePasskeyEnrollment: vi.fn(async (): Promise<unknown> => ({ ok: true, backupCodes: ["aaaa-bbbb"] })),
}));
vi.mock("@/lib/auth/mfa/service", () => svc);
vi.mock("@/lib/auth/mfa/enroll-proof", () => ({
  issueEnrollmentProof: vi.fn(async () => ({ required: false, sent: false })),
}));

const store = vi.hoisted(() => ({ revokeOtherUserAuthSessions: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/session-store", () => store);

import { POST as regOptions } from "@/app/api/auth/mfa/passkey/register/options/route";
import { POST as regVerify } from "@/app/api/auth/mfa/passkey/register/verify/route";
import { POST as loginOptions } from "@/app/api/auth/mfa/passkey/login/options/route";

const json = (body: unknown) =>
  new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  session.current = { user: { id: "u1", sid: "sid-cur", email: "a@b.fr", globalRole: "member" } };
  reauth.verifyReauth.mockReset();
  reauth.verifyReauth.mockResolvedValue(true);
  passkey.beginPasskeyRegistration.mockClear();
  svc.completePasskeyEnrollment.mockClear();
  svc.completePasskeyEnrollment.mockResolvedValue({ ok: true, backupCodes: ["aaaa-bbbb"] });
  authMod.passkeyLoginOptions.mockReset();
  authMod.passkeyLoginOptions.mockResolvedValue({ challenge: "c" });
});

describe("enrôlement : options", () => {
  it("401 sans session", async () => {
    session.current = null;
    expect((await regOptions(json({ password: "x" }))).status).toBe(401);
  });

  it("refuse sans mot de passe valide", async () => {
    reauth.verifyReauth.mockResolvedValue(false);
    const res = await regOptions(json({}));
    expect(res.status).toBe(403);
    expect(passkey.beginPasskeyRegistration).not.toHaveBeenCalled();
  });

  it("renvoie les options après ré-authentification", async () => {
    const res = await regOptions(json({ password: "ok" }));
    expect(res.status).toBe(200);
    expect((await res.json()).challenge).toBe("reg");
  });
});

describe("enrôlement : vérification", () => {
  it("400 sans réponse WebAuthn", async () => {
    expect((await regVerify(json({}))).status).toBe(400);
  });

  it("400 quand la vérification échoue", async () => {
    svc.completePasskeyEnrollment.mockResolvedValue({ ok: false, reason: "invalid" });
    expect((await regVerify(json({ response: { id: "x" } }))).status).toBe(400);
  });

  it("active la clé, nomme le facteur et livre les codes de secours", async () => {
    const res = await regVerify(json({ response: { id: "x" }, name: "Ma clé" }));
    expect(res.status).toBe(200);
    expect(svc.completePasskeyEnrollment).toHaveBeenCalledWith("u1", { id: "x" }, "Ma clé", undefined);
    expect((await res.json()).backupCodes).toEqual(["aaaa-bbbb"]);
    expect(authMod.clearAuthUserStateCache).toHaveBeenCalledWith("u1");
  });
});

describe("connexion : options", () => {
  it("renvoie les options quand le mot de passe est correct", async () => {
    const res = await loginOptions(json({ email: "a@b.fr", password: "ok" }));
    expect(res.status).toBe(200);
    expect((await res.json()).challenge).toBe("c");
  });

  it("refuse (401 générique) quand le mot de passe est faux ou sans clé", async () => {
    authMod.passkeyLoginOptions.mockResolvedValue(null);
    expect((await loginOptions(json({ email: "a@b.fr", password: "non" }))).status).toBe(401);
  });

  it("400 sans identifiants", async () => {
    expect((await loginOptions(json({}))).status).toBe(400);
  });
});

describe("révocation des autres sessions à l'enrôlement d'une clé d'accès", () => {
  it("coupe les autres sessions et garde la courante", async () => {
    store.revokeOtherUserAuthSessions.mockClear();
    await regVerify(json({ response: { id: "x" } }));
    expect(store.revokeOtherUserAuthSessions).toHaveBeenCalledWith("u1", "sid-cur");
  });
});
