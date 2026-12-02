import { COMMON_PASSWORDS } from "./common-passwords";

export type PasswordCheck = { ok: true } | { ok: false; error: string };

// Set construit une seule fois au chargement du module.
const common = new Set(COMMON_PASSWORDS);

export function validateNewPassword(password: unknown): PasswordCheck {
  if (typeof password !== "string" || password.length === 0) {
    return { ok: false, error: "Mot de passe requis" };
  }
  if (password.length < 8) {
    return { ok: false, error: "Le mot de passe doit contenir au moins 8 caractères" };
  }
  if (common.has(password.toLowerCase())) {
    return { ok: false, error: "Ce mot de passe est trop courant, choisissez-en un autre" };
  }
  return { ok: true };
}
