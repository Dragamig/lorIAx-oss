import { COMMON_PASSWORDS } from "./common-passwords";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./password-constants";

// Nouveaux mots de passe seulement : la connexion des comptes existants n'est pas concernée.
export { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH };

export type PasswordCheck = { ok: true } | { ok: false; error: string };

// Contexte de l'utilisateur : un mot de passe qui contient la partie locale de
// l'e-mail, le nom ou le nom d'organisation est refusé (ASVS V6.2.x).
export type PasswordContext = { email?: string | null; name?: string | null; orgName?: string | null };

// Set construit une seule fois au chargement du module.

const common = new Set(COMMON_PASSWORDS);

const MIN_CONTEXT_TOKEN = 4;

function contextTokens(ctx: PasswordContext): string[] {
  const out: string[] = [];
  const local = ctx.email?.split("@")[0]?.toLowerCase().trim();
  if (local) out.push(local);
  for (const raw of [ctx.name, ctx.orgName]) {
    const v = raw?.toLowerCase().trim();
    if (!v) continue;
    out.push(v.replace(/\s+/g, ""));
    for (const part of v.split(/[\s\-_.]+/)) out.push(part);
  }
  return out.filter((t) => t.length >= MIN_CONTEXT_TOKEN);
}

export function validateNewPassword(password: unknown, context?: PasswordContext): PasswordCheck {
  if (typeof password !== "string" || password.length === 0) {
    return { ok: false, error: "Mot de passe requis" };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      error: `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`,
    };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: `Le mot de passe ne doit pas dépasser ${MAX_PASSWORD_LENGTH} caractères` };
  }
  const lower = password.toLowerCase();
  if (common.has(lower)) {
    return { ok: false, error: "Ce mot de passe est trop courant, choisissez-en un autre" };
  }
  if (context && contextTokens(context).some((t) => lower.includes(t))) {
    return {
      ok: false,
      error: "Le mot de passe ne doit pas contenir votre e-mail, votre nom ou celui de votre organisation",
    };
  }
  return { ok: true };
}
