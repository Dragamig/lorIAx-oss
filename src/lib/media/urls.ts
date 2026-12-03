type VersionedMedia = { id: string; currentVersion: number }

/** Vignette d'un média ; `?v=` force le rafraîchissement dès qu'une nouvelle version devient courante. */
export function mediaThumbnailUrl(m: VersionedMedia): string {
  return `/api/media/${m.id}/thumbnail?v=${m.currentVersion}`
}

/** Contenu de la version courante, avec la même clé de rafraîchissement. */
export function mediaContentUrl(m: VersionedMedia): string {
  return `/api/media/${m.id}?v=${m.currentVersion}`
}

/** Contenu d'une version précise de l'historique. */
export function mediaVersionContentUrl(mediaId: string, version: number): string {
  return `/api/media/${mediaId}/versions/${version}/content`
}

/**
 * Source d'aperçu d'un média : la miniature, sinon le contenu lui-même pour un
 * SVG sans miniature (médias importés avant la rastérisation). Le contenu SVG
 * est servi en CSP sandbox et un `<img>` n'exécute aucun script.
 */
export function mediaPreviewSrc(
  m: VersionedMedia & { thumbnailUrl: string | null; mimeType: string },
): string | null {
  if (m.thumbnailUrl) return m.thumbnailUrl
  return m.mimeType.toLowerCase() === "image/svg+xml" ? mediaContentUrl(m) : null
}
