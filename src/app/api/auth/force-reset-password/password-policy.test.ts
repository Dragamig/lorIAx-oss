import { describe, it, expect } from "vitest";
import { validateNewPassword } from "@/lib/auth/password-policy";
import { COMMON_PASSWORDS } from "@/lib/auth/common-passwords";

describe("validateNewPassword", () => {
  it("accepte un mot de passe d'au moins 8 caractères", () => {
    expect(validateNewPassword("motdepasse1234").ok).toBe(true);
  });
  it("refuse un mot de passe trop court", () => {
    const r = validateNewPassword("court");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/12/);
  });
  it("refuse une valeur vide ou non-string", () => {
    expect(validateNewPassword("").ok).toBe(false);
    expect(validateNewPassword(undefined as unknown as string).ok).toBe(false);
  });
});

describe("mots de passe courants (V6.2.4)", () => {
  it("refuse password123 et azerty123, insensible à la casse", () => {
    expect(validateNewPassword("password123").ok).toBe(false);
    expect(validateNewPassword("Azerty123").ok).toBe(false);
  });
  it("la liste compte au moins 3000 entrées conformes à la longueur minimale", () => {
    expect(COMMON_PASSWORDS.filter((p) => p.length >= 8).length).toBeGreaterThanOrEqual(3000);
  });
  it("accepte un mot de passe robuste", () => {
    expect(validateNewPassword("vK9#mQ2$xL7!pR4z").ok).toBe(true);
  });
});
