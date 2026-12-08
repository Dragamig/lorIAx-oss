import { describe, it, expect, afterEach } from "vitest";
import { logFingerprint, legacyFingerprint, fingerprintCandidates } from "@/lib/log/fingerprint";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("empreinte à clé des journaux (R22)", () => {
  it("n'est pas réversible par un dictionnaire non salé", () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const fp = logFingerprint("a@b.fr");
    expect(fp).toMatch(/^h1:[0-9a-f]{32}$/);
    expect(fp).not.toContain(legacyFingerprint("a@b.fr"));
  });

  it("dépend de la clé : deux clés donnent deux empreintes", () => {
    process.env.LOG_FINGERPRINT_KEY = "cle-un";
    const a = logFingerprint("a@b.fr");
    process.env.LOG_FINGERPRINT_KEY = "cle-deux";
    expect(logFingerprint("a@b.fr")).not.toBe(a);
  });

  it("est stable pour une même clé et distingue les valeurs", () => {
    process.env.LOG_FINGERPRINT_KEY = "k";
    expect(logFingerprint("x")).toBe(logFingerprint("x"));
    expect(logFingerprint("x")).not.toBe(logFingerprint("y"));
  });

  it("la clé dédiée prime sur la clé dérivée", () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64");
    const derived = logFingerprint("x");
    process.env.LOG_FINGERPRINT_KEY = "dediee";
    expect(logFingerprint("x")).not.toBe(derived);
  });

  it("sans aucune clé : ne lève pas, forme marquée non salée", () => {
    delete process.env.LOG_FINGERPRINT_KEY;
    delete process.env.ENCRYPTION_KEY;
    expect(logFingerprint("x")).toBe(`u1:${legacyFingerprint("x")}`);
  });

  it("compatibilité : les candidats incluent l'ancienne empreinte", () => {
    process.env.LOG_FINGERPRINT_KEY = "k";
    const c = fingerprintCandidates("x");
    expect(c).toHaveLength(2);
    expect(c[1]).toBe(legacyFingerprint("x"));
  });
});
