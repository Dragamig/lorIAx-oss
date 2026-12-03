/** Liste fermée des extensions acceptées à l'envoi : source unique client et serveur. */
export const ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set([
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp",
  "txt", "csv", "json", "xml", "yaml", "yml", "md",
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico",
  "mp4", "webm", "mp3", "wav", "ogg",
  "zip", "tar", "gz",
]);

/** Extension en minuscules (sans point) du dernier segment d'un nom de fichier, "" si aucune. */
export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 || (dot === 0 && base.length > 1) ? base.slice(dot + 1).toLowerCase() : "";
}

export function isAllowedExtension(name: string): boolean {
  return ALLOWED_EXTENSIONS.has(extensionOf(name));
}
