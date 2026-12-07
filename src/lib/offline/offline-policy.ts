/**
 * Politique du stockage hors ligne (ASVS V14.3.3) : un contenu classé `confidential` ou
 * `secret` ne persiste jamais dans le navigateur (IndexedDB, Yjs, file d'attente). Une
 * classification inconnue ou absente est traitée comme sensible (refus par défaut), sauf
 * `null` explicite d'un document sans niveau, assimilé à « internal » comme côté serveur.
 */
const OFFLINE_ALLOWED = new Set(["public", "internal"]);

export function isOfflineCacheable(classification: string | null | undefined): boolean {
  if (classification === null || classification === undefined || classification === "") return true;
  return OFFLINE_ALLOWED.has(classification);
}
