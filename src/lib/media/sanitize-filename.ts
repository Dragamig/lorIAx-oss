/** Pur, sans dépendance serveur : partagé avec le client. */
/** SEC-06 : empêche le path traversal et les caractères problématiques. */
export function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/\.\.\//g, "")
      .replace(/\.\.\\/g, "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/^[\s\S]{256,}$/, keepExtension)
      .replace(/^\.+/, "") || "fichier"
  );
}

/** Au-delà de 255 caractères, tronque le radical et garde l'extension. */
function keepExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 32 ? name.slice(dot) : "";
  return name.slice(0, 255 - ext.length) + ext;
}
