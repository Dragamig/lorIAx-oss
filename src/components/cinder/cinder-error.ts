/** Erreur HTTP du chat : seul le statut est conservé, jamais le texte du serveur. */
export class CinderHttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "CinderHttpError";
    this.status = status;
  }
}

export type CinderErrorKey = "errors.quota" | "errors.notConfigured" | "errors.session" | "errors.generic";

/** Clé de message traduit, décidée sur le statut HTTP uniquement (coupure réseau et autres : générique). */
export function errorKeyOf(error: Error): CinderErrorKey {
  if (!(error instanceof CinderHttpError)) return "errors.generic";
  if (error.status === 429) return "errors.quota";
  if (error.status === 503) return "errors.notConfigured";
  if (error.status === 401) return "errors.session";
  return "errors.generic";
}
