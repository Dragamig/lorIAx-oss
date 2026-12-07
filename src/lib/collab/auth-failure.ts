/**
 * Décision du client face à un refus d'authentification Hocuspocus.
 *
 * - "Accès refusé" : refus propre à CE document (jeton valide), jamais renouvelé.
 * - "permission-denied" (motif par défaut de Hocuspocus), "Non autorisé" et
 *   "Session expirée" : jeton invalide ou périmé. Un nouveau jeton est demandé
 *   UNE fois avant de conclure.
 */
export type AuthFailureAction = "access-denied" | "renew" | "denied-after-renew" | "expired-after-renew" | "other";

export function decideAuthFailure(reason: string | undefined, alreadyRenewed: boolean): AuthFailureAction {
  if (reason === "Accès refusé") return "access-denied";
  if (reason === "permission-denied" || reason === "Session expirée" || reason === "Non autorisé") {
    if (!alreadyRenewed) return "renew";
    return reason === "permission-denied" ? "denied-after-renew" : "expired-after-renew";
  }
  return "other";
}
