import { describe, it, expect } from "vitest";
import { validateNewPassword, MAX_PASSWORD_LENGTH } from "./password-policy";
import { COMMON_PASSWORDS } from "./common-passwords";

describe("validateNewPassword", () => {
  it("refuse les mots de passe de la liste locale de fuites, quelle que soit la casse", () => {
    expect(COMMON_PASSWORDS.length).toBeGreaterThan(1000);
    expect(validateNewPassword("Password1234").ok).toBe(false);
    expect(validateNewPassword("administrateur").ok).toBe(false);
  });
  it("refuse trop court, vide, non-chaîne et trop long", () => {
    expect(validateNewPassword("abc").ok).toBe(false);
    expect(validateNewPassword("").ok).toBe(false);
    expect(validateNewPassword(undefined).ok).toBe(false);
    expect(validateNewPassword("a".repeat(MAX_PASSWORD_LENGTH + 1)).ok).toBe(false);
  });
  it("accepte un mot de passe robuste", () => {
    expect(validateNewPassword("xK9#vLq2-mZt8").ok).toBe(true);
    expect(validateNewPassword("a1".repeat(MAX_PASSWORD_LENGTH / 2)).ok).toBe(true);
  });
});

describe("item 37 : longueur et contexte", () => {
  it("refuse 11 caractères, accepte 12", () => {
    expect(validateNewPassword("xK9#vLq2-mZ").ok).toBe(false);
    expect(validateNewPassword("xK9#vLq2-mZt").ok).toBe(true);
  });
  it("refuse un mot de passe contenant la partie locale de l'e-mail", () => {
    const r = validateNewPassword("xxjeanmartin-9!Q", { email: "jeanmartin@exemple.fr" });
    expect(r.ok).toBe(false);
    expect(validateNewPassword("xK9#vLq2-mZt8", { email: "jeanmartin@exemple.fr" }).ok).toBe(true);
  });
  it("refuse le nom d'organisation", () => {
    expect(validateNewPassword("Exemple-2026!xyz", { orgName: "Exemple" }).ok).toBe(false);
  });
  it("jeton de réinitialisation à 15 minutes", async () => {
    const { RESET_TOKEN_EXPIRY_MINUTES } = await import("./password-reset");
    expect(RESET_TOKEN_EXPIRY_MINUTES).toBe(15);
  });
});
