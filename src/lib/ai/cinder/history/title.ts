import { TITLE_MAX_CHARS } from "./limits";

/** Titre d'une conversation : espaces normalisés, coupé à 60 points de code (jamais au milieu d'un surrogate). */
export function deriveTitle(text: string): string {
  const clean = text
    .replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  const chars = Array.from(clean);
  return chars.length <= TITLE_MAX_CHARS ? clean : chars.slice(0, TITLE_MAX_CHARS).join("").trimEnd();
}

const CONTROL_AND_BIDI = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const ZERO_WIDTH = /[\u200B\u2060\uFEFF]/g;

/**
 * Titre saisi par l'utilisateur : contrôles, bidi et largeur nulle retirés (ZWJ et ZWNJ conservés pour les emoji),
 * espaces normalisés. Ne coupe pas : l'appelant valide la longueur en points de code.
 */
export function normalizeTitle(text: string): string {
  return text.replace(CONTROL_AND_BIDI, "").replace(ZERO_WIDTH, "").replace(/\s+/g, " ").trim();
}
