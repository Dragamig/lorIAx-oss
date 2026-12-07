import { COMMON_PASSWORDS } from "./common-passwords";

export type PasswordCheck = { ok: true } | { ok: false; error: string };

// Set construit une seule fois au chargement du module.
export const MAX_PASSWORD_LENGTH = 128;

const common = new Set(COMMON_PASSWORDS);

export function validateNewPassword(password: unknown): PasswordCheck {
  if (typeof password !== "string" || password.length === 0) {
    return { ok: false, error: "Mot de passe requis" };
  }
  if (password.length < 8) {
    return { ok: false, error: "Le mot de passe doit contenir au moins 8 caractères" };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: `Le mot de passe ne doit pas dépasser ${MAX_PASSWORD_LENGTH} caractères` };
  }
  if (common.has(password.toLowerCase())) {
    return { ok: false, error: "Ce mot de passe est trop courant, choisissez-en un autre" };
  }
  return { ok: true };
}
