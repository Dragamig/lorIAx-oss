/**
 * Referrer-Policy `no-referrer` sur les pages et routes dont l'URL porte un jeton
 * (ASVS V14.3, item 42) : l'URL complète ne part dans aucun en-tête Referer vers un site tiers.
 * Partagé par `next.config.ts` (en-têtes) et les tests. Chemins sans préfixe locale, avec ou sans.
 */
import { LOCALES } from "../../i18n/config";

/** Préfixes d'URL à jeton (page ou route). `:path*` couvre le jeton et ses sous-ressources. */
export const TOKEN_PATH_SOURCES: readonly string[] = [
  "/reset-password", // ?token= de réinitialisation
  "/verify-email", // ?token= de vérification d'e-mail
  "/invite/:path*", // invitation (réservé, aucune page aujourd'hui)
  "/share/:path*", // partage (réservé, aucune page aujourd'hui)
  "/public/:path*", // partage public /public/[token] et salles publiques
  "/f/:path*", // formulaire public /f/[token]
  "/api/public/:path*", // API de partage public (jeton dans le chemin)
  "/api/automations/hook/:path*", // webhook entrant (jeton dans le chemin)
  "/api/attachments/signed", // ?token= de téléchargement signé
  "/api/media/:id/signed", // ?token= de téléchargement signé
];

export const NO_REFERRER = "no-referrer";

type Rule = { source: string; headers: { key: string; value: string }[] };

/** Règles à placer APRÈS la règle générale `/(.*)` : la valeur la plus spécifique l'emporte. */
export function tokenReferrerRules(): Rule[] {
  const localePrefix = `/:locale(${LOCALES.join("|")})`;
  const sources = TOKEN_PATH_SOURCES.flatMap((s) => (s.startsWith("/api/") ? [s] : [s, `${localePrefix}${s}`]));
  return sources.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: NO_REFERRER }] }));
}
