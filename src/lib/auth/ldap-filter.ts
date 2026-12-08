/**
 * Échappe une valeur de filtre LDAP (RFC 4515) : \ * ( ) NUL → barre oblique inverse + code hexadécimal.
 */
export function escapeLdapFilter(value: string): string {
  return value.replace(/[\\*()\x00]/g, (c) => "\\" + c.charCodeAt(0).toString(16).padStart(2, "0"));
}

/**
 * Construit le filtre de recherche. Le remplacement passe par une fonction :
 * avec une chaîne, `$&`, `` $` `` ou `$'` présents dans l'e-mail seraient
 * interprétés comme motifs de substitution. Renvoie `null` si le modèle ne
 * contient pas `{{email}}` (filtre inutilisable : refus plutôt que recherche large).
 */
export function buildLdapFilter(template: string, email: string): string | null {
  if (!template.includes("{{email}}")) return null;
  const escaped = escapeLdapFilter(email);
  return template.replaceAll("{{email}}", () => escaped);
}
