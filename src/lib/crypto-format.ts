/**
 * Reconnaissance du format des secrets chiffrés (pur, sans accès à l'environnement).
 *
 * - v1 : `v1:<iv 12 octets hex>:<étiquette GCM 16 octets hex>:<chiffré hex>`
 * - hérité : `<iv 16 octets hex>:<étiquette 16 octets hex>:<chiffré hex>` (lecture seule)
 */
export const V1_PREFIX = "v1:";

const V1_PATTERN = /^v1:[0-9a-f]{24}:[0-9a-f]{32}:.*$/;
const LEGACY_PATTERN = /^[0-9a-f]{32}:[0-9a-f]{32}:.*$/;

export function isEncryptedV1(value: unknown): boolean {
  return typeof value === "string" && V1_PATTERN.test(value);
}

export function isLegacyEncrypted(value: unknown): boolean {
  return typeof value === "string" && LEGACY_PATTERN.test(value);
}

/** Vrai si la valeur est un secret chiffré par `encrypt()` (format v1 ou hérité). */
export function isEncrypted(value: unknown): boolean {
  return isEncryptedV1(value) || isLegacyEncrypted(value);
}

/**
 * Contexte (AAD) d'un secret : `table.colonne`, suivi de `:identifiant de ligne`
 * quand il est connu. Pour `system_settings`, `system_settings.<clé>.<champ>`.
 * Le même contexte doit être fourni à l'écriture et à la lecture.
 */
export function secretContext(table: string, column: string, rowId?: string | null): string {
  return rowId ? `${table}.${column}:${rowId}` : `${table}.${column}`;
}

/** Contexte d'un champ secret de `system_settings` : `system_settings.<clé>.<champ>`. */
export function settingSecretContext(key: string, field: string): string {
  return `system_settings.${key}.${field}`;
}
