/**
 * Valide une URL de retour issue de la requête (callbackUrl) contre la
 * redirection ouverte (ASVS V3.7.2). Seul un chemin relatif commençant par un
 * unique `/` est accepté ; tout le reste retombe sur `/`.
 */
export function safeCallbackUrl(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "/";
  if (raw[0] !== "/" || raw[1] === "/" || raw[1] === "\\") return "/";
  // Caractères de contrôle, espaces, antislash : rejetés
  if (/[\u0000- \\\u007f]/.test(raw)) return "/";
  // Double encodage de séparateur au début du chemin (/%2F, /%5C)
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return "/";
  }
  if (decoded[1] === "/" || decoded[1] === "\\" || /[\u0000- \\\u007f]/.test(decoded)) {
    return "/";
  }
  return raw;
}
