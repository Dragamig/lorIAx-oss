import { describe, it, expect } from "vitest";
import bcrypt from "bcryptjs";
import { hashPassword, verifyPassword, needsRehash, PASSWORD_HASH_PREFIX, PASSWORD_HASH_COST } from "./password-hash";

describe("password-hash", () => {
  it("produit un haché préfixé au coût courant, vérifiable", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h.startsWith(PASSWORD_HASH_PREFIX + `$2b$${PASSWORD_HASH_COST}$`)).toBe(true);
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("autre mot de passe", h)).toBe(false);
    expect(needsRehash(h)).toBe(false);
  });

  it("refuse un mot de passe long dont les 72 premiers octets sont identiques", async () => {
    const base = "a".repeat(72);
    const h = await hashPassword(base + "X");
    expect(await verifyPassword(base + "X", h)).toBe(true);
    expect(await verifyPassword(base + "Y", h)).toBe(false);
    expect(await verifyPassword(base, h)).toBe(false);
  });

  it("gère les caractères multi-octets au-delà de 72 octets", async () => {
    const base = "é".repeat(40);
    const h = await hashPassword(base + "1");
    expect(await verifyPassword(base + "2", h)).toBe(false);
  });

  it("vérifie un ancien haché bcrypt pur et le signale à ré-hacher", async () => {
    const legacy = await bcrypt.hash("ancien-secret-1", 10);
    expect(await verifyPassword("ancien-secret-1", legacy)).toBe(true);
    expect(await verifyPassword("faux", legacy)).toBe(false);
    expect(needsRehash(legacy)).toBe(true);
  });

  it("signale un coût inférieur au coût courant", () => {
    expect(needsRehash(PASSWORD_HASH_PREFIX + "$2b$10$" + "a".repeat(53))).toBe(true);
    expect(needsRehash(PASSWORD_HASH_PREFIX + `$2b$${PASSWORD_HASH_COST}$` + "a".repeat(53))).toBe(false);
  });

  it("renvoie faux sans lever sur un haché invalide", async () => {
    expect(await verifyPassword("x", "n'importe quoi")).toBe(false);
    expect(await verifyPassword("x", "")).toBe(false);
  });
});
