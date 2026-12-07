/** Aides client pour les WebSocket de messagerie (sans dépendance serveur). */

/** Fermetures définitives : session révoquée (4401) ou jeton refusé (4003). */
const FINAL_CLOSE_CODES = new Set([4401, 4003]);

/** Intervalle minimal entre deux `typing` d'un même canal (ms). */
export const TYPING_THROTTLE_MS = 2500;

export function isFinalWsClose(code: number): boolean {
  return FINAL_CLOSE_CODES.has(code);
}

/**
 * Refus d'authentification (4003) avant tout `auth_ok` : le jeton était peut-être
 * invalide ou périmé. Un nouveau jeton est tenté UNE seule fois avant de conclure.
 */
export function shouldRetryAuthClose(code: number, authed: boolean, alreadyRetried: boolean): boolean {
  return code === 4003 && !authed && !alreadyRetried;
}

/** Délai de reconnexion exponentiel plafonné (1 s, 2 s, 4 s ... 30 s). */
export function reconnectDelayMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
}

/** Retourne vrai si un `typing` peut partir pour ce canal, et mémorise l'envoi. */
export function createTypingThrottle(now: () => number = Date.now, intervalMs = TYPING_THROTTLE_MS) {
  const last = new Map<string, number>();
  return function shouldSend(channelId: string): boolean {
    const t = now();
    const prev = last.get(channelId);
    if (prev !== undefined && t - prev < intervalMs) return false;
    last.set(channelId, t);
    return true;
  };
}
