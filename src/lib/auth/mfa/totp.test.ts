/**
 * V6.3.3 : TOTP RFC 6238, fenêtre ±1 pas, secret chiffré au repos.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { generateSync } from "otplib";
import {
  generateTotpSecret,
  buildOtpauthUri,
  checkTotp,
  encryptTotpSecret,
  decryptTotpSecret,
} from "./totp";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

const NOW = 1_800_000_000_000;
const codeAt = (secret: string, ms: number) => generateSync({ secret, epoch: ms / 1000 });

describe("TOTP", () => {
  it("accepte le code du pas courant et renvoie son pas", () => {
    const secret = generateTotpSecret();
    const r = checkTotp(secret, codeAt(secret, NOW), NOW);
    expect(r.valid).toBe(true);
    if (r.valid) expect(r.timeStep).toBe(Math.floor(NOW / 1000 / 30));
  });

  it("accepte le pas précédent et le suivant (±1)", () => {
    const secret = generateTotpSecret();
    expect(checkTotp(secret, codeAt(secret, NOW - 30_000), NOW).valid).toBe(true);
    expect(checkTotp(secret, codeAt(secret, NOW + 30_000), NOW).valid).toBe(true);
  });

  it("refuse deux pas d'écart et un code faux", () => {
    const secret = generateTotpSecret();
    expect(checkTotp(secret, codeAt(secret, NOW - 90_000), NOW).valid).toBe(false);
    expect(checkTotp(secret, codeAt(secret, NOW + 90_000), NOW).valid).toBe(false);
    expect(checkTotp(secret, "000000", NOW).valid).toBe(false);
    expect(checkTotp(secret, "abc", NOW).valid).toBe(false);
    expect(checkTotp(secret, "", NOW).valid).toBe(false);
  });

  it("produit un URI otpauth avec émetteur et compte", () => {
    const uri = buildOtpauthUri({ secret: "ABCDEF", email: "a@b.fr" });
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain("issuer=LorIAx");
    expect(uri).toContain("secret=ABCDEF");
    expect(uri).toContain("a%40b.fr");
  });

  it("chiffre le secret au repos et le restitue", () => {
    const secret = generateTotpSecret();
    const enc = encryptTotpSecret(secret, "f1");
    expect(enc).not.toContain(secret);
    expect(decryptTotpSecret(enc, "f1")).toBe(secret);
  });
});
