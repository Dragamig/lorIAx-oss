/**
 * V6.3.3 : routes d'enrôlement MFA. Ré-authentification par mot de passe pour
 * ajouter ou retirer un facteur, refus du retrait du dernier facteur d'un admin.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const session = vi.hoisted(() => ({
  current: { user: { id: "u1", sid: "sid-cur", email: "a@b.fr", globalRole: "member" } } as { user: Record<string, unknown> } | null,
}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => session.current),
  clearAuthUserStateCache: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const reauth = vi.hoisted(() => ({ verifyReauth: vi.fn(async () => true) }));
vi.mock("@/lib/auth/mfa/reauth", () => reauth);

const svc = vi.hoisted(() => ({
  beginTotpEnrollment: vi.fn(async () => ({
    factorId: "f1",
    secret: "SECRET",
    otpauthUri: "otpauth://totp/x",
    qrDataUrl: "data:image/png;base64,xx",
  })),
  completeTotpEnrollment: vi.fn(async (): Promise<unknown> => ({ ok: true, backupCodes: ["aaaa-bbbb"] })),
  removeFactor: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  generateBackupCodes: vi.fn(async () => Array.from({ length: 10 }, (_, i) => `code-${i}00`)),
  hasVerifiedFactor: vi.fn(async () => true),
  listFactors: vi.fn(async () => [{ id: "f1", type: "totp", name: "App", createdAt: new Date(), lastUsedAt: null }]),
  countUnusedBackupCodes: vi.fn(async () => 8),
  hasLocalPassword: vi.fn(async () => true),
}));
vi.mock("@/lib/auth/mfa/service", () => svc);
vi.mock("@/lib/auth/mfa/enroll-proof", () => ({
  issueEnrollmentProof: vi.fn(async () => ({ required: false, sent: false })),
}));

const store = vi.hoisted(() => ({ revokeOtherUserAuthSessions: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/session-store", () => store);

import { POST as enroll } from "@/app/api/auth/mfa/totp/enroll/route";
import { POST as verify } from "@/app/api/auth/mfa/totp/verify/route";
import { DELETE as removeRoute } from "@/app/api/auth/mfa/factors/[id]/route";
import { GET as listRoute } from "@/app/api/auth/mfa/factors/route";
import { POST as regen } from "@/app/api/auth/mfa/backup-codes/route";

const json = (body: unknown, method = "POST") =>
  new Request("http://x/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  session.current = { user: { id: "u1", sid: "sid-cur", email: "a@b.fr", globalRole: "member" } };
  store.revokeOtherUserAuthSessions.mockClear();
  reauth.verifyReauth.mockReset();
  reauth.verifyReauth.mockResolvedValue(true);
  for (const f of Object.values(svc)) (f as ReturnType<typeof vi.fn>).mockClear();
  svc.removeFactor.mockResolvedValue({ ok: true });
  svc.completeTotpEnrollment.mockResolvedValue({ ok: true, backupCodes: ["aaaa-bbbb"] });
});

describe("enrôlement TOTP", () => {
  it("401 sans session", async () => {
    session.current = null;
    expect((await enroll(json({ password: "x" }))).status).toBe(401);
  });

  it("refuse sans ré-authentification valide", async () => {
    reauth.verifyReauth.mockResolvedValue(false);
    const res = await enroll(json({ password: "mauvais" }));
    expect(res.status).toBe(403);
    expect(svc.beginTotpEnrollment).not.toHaveBeenCalled();
  });

  it("renvoie secret, URI et QR après ré-authentification", async () => {
    const res = await enroll(json({ password: "ok" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ factorId: "f1", secret: "SECRET", otpauthUri: "otpauth://totp/x" });
  });

  it("reste accessible à un admin dont l'enrôlement est obligatoire", async () => {
    session.current = { user: { id: "u1", email: "a@b.fr", globalRole: "admin", mfaEnrollRequired: true } };
    expect((await enroll(json({ password: "ok" }))).status).toBe(200);
  });
});

describe("vérification du code d'enrôlement", () => {
  it("refuse un code faux", async () => {
    svc.completeTotpEnrollment.mockResolvedValue({ ok: false, reason: "invalid" });
    const res = await verify(json({ factorId: "f1", code: "000000" }));
    expect(res.status).toBe(400);
    expect((await res.json()).backupCodes).toBeUndefined();
  });

  it("renvoie les codes de secours une seule fois à l'activation", async () => {
    const res = await verify(json({ factorId: "f1", code: "123456" }));
    expect(res.status).toBe(200);
    expect((await res.json()).backupCodes).toEqual(["aaaa-bbbb"]);
  });

  it("400 si le corps est incomplet", async () => {
    expect((await verify(json({ code: "123456" }))).status).toBe(400);
  });
});

describe("retrait d'un facteur", () => {
  it("exige la ré-authentification", async () => {
    reauth.verifyReauth.mockResolvedValue(false);
    const res = await removeRoute(json({ password: "x" }, "DELETE"), ctx("f1"));
    expect(res.status).toBe(403);
    expect(svc.removeFactor).not.toHaveBeenCalled();
  });

  it("refuse le retrait du dernier facteur d'un admin (409)", async () => {
    session.current = { user: { id: "u1", email: "a@b.fr", globalRole: "admin" } };
    svc.removeFactor.mockResolvedValue({ ok: false, reason: "last_factor" });
    const res = await removeRoute(json({ password: "ok" }, "DELETE"), ctx("f1"));
    expect(res.status).toBe(409);
    expect(svc.removeFactor).toHaveBeenCalledWith("u1", "f1", { requireFactor: true });
  });

  it("un membre retire son facteur sans contrainte", async () => {
    const res = await removeRoute(json({ password: "ok" }, "DELETE"), ctx("f1"));
    expect(res.status).toBe(200);
    expect(svc.removeFactor).toHaveBeenCalledWith("u1", "f1", { requireFactor: false });
  });

  it("404 sur un facteur inconnu", async () => {
    svc.removeFactor.mockResolvedValue({ ok: false, reason: "not_found" });
    expect((await removeRoute(json({ password: "ok" }, "DELETE"), ctx("zz"))).status).toBe(404);
  });
});

describe("codes de secours et liste", () => {
  it("régénère 10 codes après ré-authentification", async () => {
    const res = await regen(json({ password: "ok" }));
    expect(res.status).toBe(200);
    expect((await res.json()).backupCodes).toHaveLength(10);
  });

  it("refuse la régénération sans mot de passe valide", async () => {
    reauth.verifyReauth.mockResolvedValue(false);
    expect((await regen(json({ password: "x" }))).status).toBe(403);
    expect(svc.generateBackupCodes).not.toHaveBeenCalled();
  });

  it("refuse la régénération sans facteur actif", async () => {
    svc.hasVerifiedFactor.mockResolvedValueOnce(false);
    expect((await regen(json({ password: "ok" }))).status).toBe(409);
  });

  it("indique si le compte a un mot de passe local", async () => {
    svc.hasLocalPassword.mockResolvedValueOnce(false);
    expect((await (await listRoute()).json()).hasLocalPassword).toBe(false);
    svc.hasLocalPassword.mockResolvedValueOnce(true);
    expect((await (await listRoute()).json()).hasLocalPassword).toBe(true);
  });

  it("liste les facteurs sans jamais exposer de secret", async () => {
    const res = await listRoute();
    const body = await res.json();
    expect(body.factors[0]).not.toHaveProperty("secretEncrypted");
    expect(body.backupCodesRemaining).toBe(8);
  });
});

describe("révocation des autres sessions après un changement de facteur", () => {
  it("activation d'un facteur : les autres sessions sont coupées, la courante gardée", async () => {
    await verify(json({ factorId: "f1", code: "123456" }));
    expect(store.revokeOtherUserAuthSessions).toHaveBeenCalledWith("u1", "sid-cur");
  });
  it("code faux : aucune révocation", async () => {
    svc.completeTotpEnrollment.mockResolvedValue({ ok: false, reason: "invalid" });
    await verify(json({ factorId: "f1", code: "000000" }));
    expect(store.revokeOtherUserAuthSessions).not.toHaveBeenCalled();
  });
  it("retrait d'un facteur", async () => {
    await removeRoute(json({ password: "x" }, "DELETE"), ctx("f1"));
    expect(store.revokeOtherUserAuthSessions).toHaveBeenCalledWith("u1", "sid-cur");
  });
  it("régénération des codes de secours", async () => {
    await regen(json({ password: "x" }));
    expect(store.revokeOtherUserAuthSessions).toHaveBeenCalledWith("u1", "sid-cur");
  });
  it("transmet l'instant de connexion et répond reauth_required sans mot de passe", async () => {
    reauth.verifyReauth.mockResolvedValue(false);
    const res = await regen(json({}));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("reauth_required");
  });
});
