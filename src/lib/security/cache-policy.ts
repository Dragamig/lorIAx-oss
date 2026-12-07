/**
 * Politique `Cache-Control` centrale (ASVS V14.3.2). Toute réponse d'API et toute page
 * authentifiée reçoit `no-store`, sauf les ressources dont le cache navigateur est voulu et
 * qui portent déjà leur propre en-tête (médias servis par `lib/media/serve.ts`, avatar,
 * proxy d'images, runtime de présentation, téléversements d'installation).
 *
 * Module sans dépendance de Next : importable par le proxy (Edge) comme par les tests.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * Routes d'API qui posent elles-mêmes leur politique de cache : le proxy n'y touche pas.
 * Chaque entrée est un motif exact : une nouvelle route d'API reçoit `no-store` par défaut.
 */
export const SELF_CACHING_API_PATTERNS: readonly RegExp[] = [
  new RegExp(`^/api/media/${UUID}(/thumbnail)?$`, "i"), // lecture d'un média : serve.ts (private, revalidation selon la classification)
  new RegExp(`^/api/media/${UUID}/versions/[^/]+/content$`, "i"), // contenu d'une version : serve.ts (private)
  new RegExp(`^/api/v1/media/${UUID}/content$`, "i"), // lecture par clé d'API : serve.ts (private)
  new RegExp(`^/api/public/[^/]+/media/${UUID}$`, "i"), // média d'un partage public : serve.ts (public, ETag, Range)
  /^\/api\/attachments\//, // alias permanent des médias
  /^\/api\/user\/avatar$/,
  /^\/api\/images\/proxy$/,
  /^\/api\/presentations\/runtime\//,
  /^\/api\/setup\/upload$/,
  /^\/api\/meeting-rooms\/[^/]+\/upload$/, // pièce téléversée d'une salle (private, max-age=300)
];

export function selfCachesApiPath(pathname: string): boolean {
  return SELF_CACHING_API_PATTERNS.some((re) => re.test(pathname));
}

export const NO_STORE = "no-store";

/**
 * Pose `Cache-Control: no-store` sur une réponse d'API, sauf pour les chemins qui gèrent
 * leur propre cache. N'écrase jamais un en-tête déjà posé par la réponse.
 */
export function applyApiNoStore<T extends { headers: Headers }>(res: T, pathname: string): T {
  if (selfCachesApiPath(pathname)) return res;
  if (!res.headers.has("Cache-Control")) res.headers.set("Cache-Control", NO_STORE);
  return res;
}

/** Page authentifiée (hors redirection) : jamais conservée par un cache partagé ni le navigateur. */
export function applyPageNoStore<T extends { headers: Headers }>(res: T): T {
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
