import { describe, it, expect } from "vitest";
import { validateNewPassword, MAX_PASSWORD_LENGTH } from "./password-policy";
import { COMMON_PASSWORDS } from "./common-passwords";

describe("validateNewPassword", () => {
  it("refuse les mots de passe de la liste locale de fuites, quelle que soit la casse", () => {
    expect(COMMON_PASSWORDS.length).toBeGreaterThan(1000);
    expect(validateNewPassword("Password123").ok).toBe(false);
    expect(validateNewPassword("12345678").ok).toBe(false);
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
