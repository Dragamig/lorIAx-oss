import { describe, it, expect, vi } from "vitest";
import { generateEnrollCode } from "./mfa-enroll-code";

const exp = new Date("2030-01-01T00:00:00Z");
const mk = (user: { id: string } | null) => ({
  findUserByEmail: vi.fn(async () => user),
  issue: vi.fn(async () => ({ code: "123456", expiresAt: exp })),
  audit: vi.fn(),
});

describe("mfa-enroll-code (CLI)", () => {
  it("génère et journalise un code pour un e-mail connu", async () => {
    const d = mk({ id: "u1" });
    const r = await generateEnrollCode(" Admin@Ex.fr ", d);
    expect(r).toEqual({ ok: true, code: "123456", expiresAt: exp });
    expect(d.findUserByEmail).toHaveBeenCalledWith("admin@ex.fr");
    expect(d.issue).toHaveBeenCalledWith("u1");
    expect(d.audit).toHaveBeenCalledWith("u1");
  });
  it("refuse un e-mail absent ou mal formé sans rien générer", async () => {
    const d = mk({ id: "u1" });
    expect((await generateEnrollCode(undefined, d)).ok).toBe(false);
    expect((await generateEnrollCode("pas-un-mail", d)).ok).toBe(false);
    expect(d.issue).not.toHaveBeenCalled();
  });
  it("signale un compte inconnu", async () => {
    const d = mk(null);
    const r = await generateEnrollCode("x@y.fr", d);
    expect(r.ok).toBe(false);
    expect(d.issue).not.toHaveBeenCalled();
  });
});
