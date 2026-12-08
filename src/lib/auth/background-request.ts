/**
 * Requêtes de fond (sondages, battements de présence) : elles restent
 * authentifiées mais n'entretiennent pas la session (ASVS V7.3.1). Le serveur
 * ne rafraîchit pas `last_seen_at` pour elles. L'en-tête ne peut que réduire
 * l'entretien de la session, jamais l'étendre : le client n'a aucun intérêt
 * à le falsifier.
 */
export const BACKGROUND_REQUEST_HEADER = "x-background-request";

/** Options `fetch` à passer aux appels automatiques sans action de l'utilisateur. */
export const backgroundFetchInit: RequestInit = {
  headers: { [BACKGROUND_REQUEST_HEADER]: "1" },
};
