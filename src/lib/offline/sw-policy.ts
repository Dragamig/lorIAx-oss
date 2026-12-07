/**
 * Politique de cache du service worker (ASVS V14.3.2 / V14.3.3) : aucune réponse d'API
 * authentifiée n'est jamais mise en cache, ni aucune page HTML authentifiée. Le module est
 * sans dépendance pour pouvoir être importé par `sw.ts` et testé en Node.
 */

/** Chemins servant des données de session ou temps réel : réseau seul, sans copie locale. */
export function isNeverCachedPath(pathname: string): boolean {
  return pathname.startsWith("/api/") || pathname === "/api" || pathname.startsWith("/ws/");
}

/** Caches d'exécution autorisés. Tout autre cache est supprimé à l'activation du worker. */
export const ALLOWED_RUNTIME_CACHES: ReadonlySet<string> = new Set(["google-fonts", "s3-images"]);
